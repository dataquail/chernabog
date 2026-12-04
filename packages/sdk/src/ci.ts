// The CI gate: green, red or pending from the checks GitHub reports on a pull
// request's head (core's GitHub.ciChecks), by the flow's policy. GitHub only
// reports; which checks gate a merge is decided here, and a recipe sets it
// with `ciGates` and `ciOptionalFailures` (Settings.Ci).

import { type CiChecks, type CiState, GitHub, Repo } from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import * as Settings from "./settings.ts";

export type Policy = {
  // The checks that must pass: the base branch's required ones (every check
  // when it requires none, or GitHub won't say), or every check, required
  // ones that haven't reported included.
  readonly gates: "required" | "every";
  // Whether a failing check that doesn't gate still makes CI red, so a fix
  // can start before the slow checks finish, or is left alone.
  readonly optionalFailures: "hold" | "ignore";
};

export const DEFAULT_POLICY: Policy = { gates: "required", optionalFailures: "hold" };

const sorted = (names: ReadonlyArray<string>) => Arr.sort(Arr.dedupe(names), Order.String);

// The check the reviewer App reports its review as (#477, #792). It is a
// review, not CI: a branch rule may require it to merge, but no CI verdict
// counts it, or the author would wait on a review that waits on its CI, and
// changes asked would read as CI to fix.
export const REVIEW_CHECK = "chernabog review";

const withoutReview = (facts: CiChecks): CiChecks => ({
  ...facts,
  checks: facts.checks.filter((check) => check.name !== REVIEW_CHECK),
  required: facts.required.filter((name) => name !== REVIEW_CHECK),
});

// The checks' verdict: red when a check that counts failed, pending while a
// gating check hasn't passed (or none has reported at all), green otherwise.
// The reviewer App's check is no CI check.
export const verdict = (all: CiChecks, policy: Policy): CiState => {
  const facts = withoutReview(all);
  const reported = facts.checks.map((check) => check.name);
  let gating = facts.required;

  // Every check is at least the required ones, reported yet or not.
  if (policy.gates === "every") {
    gating = Arr.dedupe([...facts.required, ...reported]);
  }

  if (gating.length === 0) {
    gating = reported;
  }

  const counts = (name: string) => policy.optionalFailures === "hold" || gating.includes(name);

  const failedChecks = sorted(
    facts.checks.flatMap((check) => {
      if (check.state === "failed" && counts(check.name)) {
        return [check.name];
      }

      return [];
    }),
  );

  const waitingOn = sorted(
    gating.filter(
      (name) => !facts.checks.some((check) => check.name === name && check.state !== "pending"),
    ),
  );

  let reading: CiState = { state: "green" };

  if (failedChecks.length > 0) {
    reading = { state: "red", failedChecks };
  } else if (waitingOn.length > 0 || gating.length === 0) {
    reading = { state: "pending", waitingOn };
  }

  return Option.match(facts.caveat, {
    onNone: () => reading,
    onSome: (caveat): CiState => ({ ...reading, caveat }),
  });
};

// The pull request's CI, read now and decided by the flow's policy.
export const pullRequestState = (pullRequest: number) =>
  Effect.gen(function* () {
    const policy = yield* Settings.ciGate;
    const facts = yield* GitHub.use((github) => github.ciChecks(pullRequest));

    return verdict(facts, policy);
  });

// GitHub computes mergeability in the background: `mergeable_state` is
// "dirty" for a conflict, and "unknown" until it has looked.
const MergeState = Schema.Struct({ mergeable_state: Schema.String });

// Whether GitHub says the pull request conflicts with its base now. GitHub
// runs no pull_request workflow on a head that conflicts, so CI that is
// pending there won't settle until the conflict is resolved (#603).
export const conflicting = (pullRequest: number) =>
  Effect.gen(function* () {
    const repo = yield* Repo;

    const pull = yield* (yield* GitHub).request(
      "GET",
      `/repos/${repo.slug}/pulls/${pullRequest}`,
      Option.none(),
    );

    return Schema.decodeUnknownOption(MergeState)(pull).pipe(
      Option.exists((state) => state.mergeable_state === "dirty"),
    );
  });

const FollowUp = Schema.fromJsonString(
  Schema.Struct({ sha: Schema.String, pullRequest: Schema.Finite }),
);

const FOLLOW_UP = /<!-- chernabog-post-merge (\{.*?\}) -->/;

// Whether an issue's body is a follow-up the post-merge recipe filed for red
// CI on its base branch: it carries that recipe's marker, naming the merge
// commit. Its fix is what other merges wait on while the base is red.
export const isFollowUp = (body: string) =>
  Option.fromNullishOr(body.match(FOLLOW_UP)).pipe(
    Option.flatMap((match) => Schema.decodeOption(FollowUp)(match[1])),
    Option.isSome,
  );
