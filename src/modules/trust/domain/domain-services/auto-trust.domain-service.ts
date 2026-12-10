// When chernabog may trust a new tree of a repo's .chernabog/ without a person
// reading it (#924): the tree differs from the trusted one only in packages
// the trusted tree reads from the repo's own tree (`chernabog.fromRepo`), and
// every commit that brought the difference was merged through a pull request
// that a persona on this machine approved and merged. Anything else waits for
// a person, as before. A pure rule: the adapters read git and GitHub and say
// what they found.

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

// Why a tree waits for a person.
export const AutoTrustRefusalKind = Schema.Literals([
  "not-enabled",
  "no-packages",
  "nothing-changed",
  "outside-packages",
  "not-merged-by-pull-request",
  "merged-by-other",
  "not-shipped",
  "not-approved",
]);

export type AutoTrustRefusalKind = typeof AutoTrustRefusalKind.Type;

export class AutoTrustRefused extends Schema.TaggedError<
  AutoTrustRefused,
  { readonly brand: "AutoTrustRefused" }
>()("AutoTrustRefused", {
  kind: AutoTrustRefusalKind,
  message: Schema.String,
}) {}

// A pull request GitHub says contains a commit, as far as the rule reads it.
export type MergedPullRequest = {
  readonly number: number;
  // The commit the merge made on the base branch.
  readonly mergeCommit: string;
  // Who merged it.
  readonly mergedBy: string;
  readonly labels: ReadonlyArray<string>;
  // The logins whose latest decisive review of the head it merged is an approval.
  readonly approvedBy: ReadonlyArray<string>;
};

export type CommitEvidence = {
  readonly commit: string;
  readonly pullRequests: ReadonlyArray<MergedPullRequest>;
};

export type AutoTrustChange = {
  // Whether the repo's entry in machine config opted in.
  readonly enabled: boolean;
  // The logins this machine acts as.
  readonly personas: ReadonlyArray<string>;
  // The label PullRequest.merge needs before it merges.
  readonly shipLabel: string;
  // The paths of the packages the trusted tree reads from the repo.
  readonly packagePaths: ReadonlyArray<string>;
  // Every path that differs between the trusted commit and the new head.
  readonly changedPaths: ReadonlyArray<string>;
  // Each commit between them, oldest first.
  readonly commits: ReadonlyArray<CommitEvidence>;
};

const refuse = (kind: AutoTrustRefusalKind, message: string) =>
  Result.fail(new AutoTrustRefused({ kind, message }));

const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const normalized = (path: string) => path.replace(/^(\.\/)+/, "").replace(/\/+$/, "");

// A package path that could cover .chernabog/ or the whole repo covers nothing.
const coversAnything = (path: string) =>
  path !== "" &&
  path !== "." &&
  !path.startsWith("..") &&
  path !== ".chernabog" &&
  !path.startsWith(".chernabog/");

const within = (path: string, packagePath: string) =>
  path === packagePath || path.startsWith(`${packagePath}/`);

const outsidePackages = (change: AutoTrustChange) => {
  const packages = change.packagePaths.map(normalized).filter(coversAnything);

  return change.changedPaths.filter(
    (path) => !packages.some((packagePath) => within(path, packagePath)),
  );
};

const isPersona = (change: AutoTrustChange, login: string) =>
  change.personas.some((persona) => same(persona, login));

const numberOf = (pulls: ReadonlyArray<MergedPullRequest>) =>
  Option.match(Arr.head(pulls), {
    onNone: () => "?",
    onSome: (pull) => String(pull.number),
  });

type CommitProblem = { readonly kind: AutoTrustRefusalKind; readonly message: string };

const problem = (kind: AutoTrustRefusalKind, message: string): Option.Option<CommitProblem> =>
  Option.some({ kind, message });

// What is wrong with one commit's pull requests, or none when a persona's
// approved and merged pull request made it.
const refusalOfCommit = (
  change: AutoTrustChange,
  evidence: CommitEvidence,
): Option.Option<CommitProblem> => {
  const short = evidence.commit.slice(0, 8);
  const made = evidence.pullRequests.filter((pull) => pull.mergeCommit === evidence.commit);

  if (made.length === 0) {
    return problem("not-merged-by-pull-request", `${short} was not merged through a pull request`);
  }

  const byPersona = made.filter((pull) => isPersona(change, pull.mergedBy));

  if (byPersona.length === 0) {
    return problem(
      "merged-by-other",
      `${short} was merged by someone other than a persona on this machine (#${numberOf(made)})`,
    );
  }

  const shipped = byPersona.filter((pull) => pull.labels.includes(change.shipLabel));

  if (shipped.length === 0) {
    return problem(
      "not-shipped",
      `${short}'s pull request #${numberOf(byPersona)} doesn't carry ${change.shipLabel}`,
    );
  }

  const approved = shipped.filter((pull) =>
    pull.approvedBy.some((login) => isPersona(change, login)),
  );

  if (approved.length === 0) {
    return problem(
      "not-approved",
      `${short}'s pull request #${numberOf(shipped)} wasn't approved by a persona on this machine`,
    );
  }

  return Option.none();
};

// The first few paths, and how many more there are.
const summarized = (paths: ReadonlyArray<string>) =>
  Option.match(
    Option.liftPredicate(paths.length - 3, (more) => more > 0),
    {
      onNone: () => paths.join(", "),
      onSome: (more) => `${paths.slice(0, 3).join(", ")} and ${more} more`,
    },
  );

// What the new tree's difference from the trusted one is made of, checked
// before GitHub is asked about any commit: none when only fromRepo packages
// changed.
const checkPaths = (change: AutoTrustChange) => {
  if (!change.enabled) {
    return refuse("not-enabled", "autoTrust.fromRepo isn't on for this repo");
  }

  if (change.packagePaths.length === 0) {
    return refuse(
      "no-packages",
      "the trusted tree reads no package from the repo's own tree (chernabog.fromRepo)",
    );
  }

  if (change.changedPaths.length === 0) {
    return refuse("nothing-changed", "no file changed since the trusted commit");
  }

  const outside = outsidePackages(change);

  if (outside.length > 0) {
    return refuse(
      "outside-packages",
      `${summarized(outside)} changed outside the fromRepo packages (${change.packagePaths.join(", ")})`,
    );
  }

  return Result.succeed(true);
};

// Whether the tree may be trusted, with the grounds written down for the
// trust record, or why it waits for a person.
const decide = (change: AutoTrustChange) =>
  Result.flatMap(checkPaths(change), () => {
    if (change.commits.length === 0) {
      return refuse("nothing-changed", "no commit since the trusted commit");
    }

    for (const evidence of change.commits) {
      const found = refusalOfCommit(change, evidence);

      if (Option.isSome(found)) {
        return refuse(found.value.kind, found.value.message);
      }
    }

    return Result.succeed(
      `only ${change.packagePaths.join(", ")} changed, in ${change.commits.length} commit(s) each merged by a persona's pull request that a persona approved`,
    );
  });

export const AutoTrust = { decide } as const;
