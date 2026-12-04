// What `chernabog doctor` checks of a repo's GitHub Apps (#477, #795), as the
// person running it: each role's Environment, which a CI job reads the App's
// id and key from; the reviewer App's check required on the default branch;
// and the rulesets that let the reviewer App write progress records and
// nothing else. Whether an App is installed only the App can say, so doctor
// asks as each App this machine holds the key of, and warns of the rest.

import { GitHubError } from "@chernabog/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { GitHubApi, githubRequest, type GithubResponse } from "../../../../platform/github-api.ts";
import { appJwt } from "../../../../platform/github-token-source.ts";
import { THREADS, THREADS_PATTERN } from "./progress.ts";
import { WRITE_RULES } from "./threads-setup.ts";

// One App as doctor checks it, from the repo's apps: (repo-config's AppSetup).
export type CheckedApp = {
  readonly role: string;
  readonly id: number;
  readonly login: string;
  readonly environment: string;
  readonly idVariable: string;
  readonly keySecret: string;
  readonly defaultBranchOnly: boolean;
  // What the role's App may do, by GitHub's permission names.
  readonly permissions: Readonly<Record<string, string>>;
};

// GitHub asked as one App, which only this machine's key for it can do: as
// the App itself, signed with its key, and as an installation of it, with a
// token the App made.
export type AppRequests = {
  readonly asApp: (
    method: "GET" | "POST",
    path: string,
  ) => Effect.Effect<GithubResponse, GitHubError, GitHubApi>;
  readonly asInstallation: (
    token: string,
    path: string,
  ) => Effect.Effect<GithubResponse, GitHubError, GitHubApi>;
};

// Asks through the GitHubApi in context with the App's own credentials in
// place of the person's: a JWT signed with its key, or a token it made.
export const appRequests = (app: { readonly id: string; readonly privateKey: string }) =>
  ({
    asApp: (method, path) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;

        const jwt = yield* Effect.try({
          try: () => appJwt(app.id, app.privateKey, Math.floor(DateTime.toEpochMillis(now) / 1000)),
          catch: (error) =>
            new GitHubError({ message: `signing as App ${app.id}: ${String(error)}` }),
        });

        return yield* (yield* GitHubApi).request(method, path, Option.none(), {
          authorization: `Bearer ${jwt}`,
        });
      }),
    asInstallation: (token, path) =>
      Effect.flatMap(GitHubApi.use(Effect.succeed), (api) =>
        api.request("GET", path, Option.none(), { authorization: `Bearer ${token}` }),
      ),
  }) satisfies AppRequests;

// What doctor knows besides the repo: its Apps, whether reviewers: names
// app:reviewer (whose check then gates a merge), the repos this machine
// enrolls, and how to ask GitHub as each App whose key it holds.
export type AppsToCheck = {
  readonly apps: ReadonlyArray<CheckedApp>;
  readonly reviewerInPool: boolean;
  readonly enrolled: ReadonlyArray<string>;
  readonly requestsFor: (app: CheckedApp) => Option.Option<AppRequests>;
};

// What one check found: passed, failed with its fix, or couldn't tell, with why.
export type AppFinding =
  | { readonly kind: "pass"; readonly label: string }
  | { readonly kind: "fail"; readonly label: string; readonly fix: string }
  | { readonly kind: "warn"; readonly label: string; readonly fix: string };

// The check the reviewer App reports its review as (the SDK's Ci.REVIEW_CHECK).
export const REVIEW_CHECK = "chernabog review";

const APPS_DOCS = "https://dataquail.github.io/chernabog/operate/github-actions/#github-apps";

const decode =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (body: Option.Option<unknown>) =>
    Option.flatMap(body, Schema.decodeUnknownOption(schema));

const Repository = Schema.Struct({ default_branch: Schema.String });

const Environment = Schema.Struct({
  deployment_branch_policy: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ custom_branch_policies: Schema.Boolean })),
  ),
});

const Variable = Schema.Struct({ value: Schema.String });

const BranchPolicies = Schema.Struct({
  branch_policies: Schema.Array(Schema.Struct({ name: Schema.String })),
});

const AppliedRule = Schema.Struct({
  type: Schema.String,
  ruleset_id: Schema.Finite,
  parameters: Schema.optionalKey(
    Schema.Struct({
      required_status_checks: Schema.optionalKey(
        Schema.Array(Schema.Struct({ context: Schema.String })),
      ),
    }),
  ),
});

const AppliedRules = Schema.Array(AppliedRule);

const RequiredChecks = Schema.Struct({ contexts: Schema.Array(Schema.String) });

const Ruleset = Schema.Struct({
  bypass_actors: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ actor_type: Schema.String, actor_id: Schema.NullOr(Schema.Finite) }),
    ),
  ),
});

const listed = (names: ReadonlyArray<string>) => {
  if (names.length === 0) {
    return "no branch";
  }

  return names.join(", ");
};

const pass = (label: string): AppFinding => ({ kind: "pass", label });

const fail = (label: string, fix: string): AppFinding => ({ kind: "fail", label, fix });

const warn = (label: string, fix: string): AppFinding => ({ kind: "warn", label, fix });

// What a person who can't read a setting is told: the reads need an admin.
const unreadable = (what: string, status: number) =>
  warn(
    `${what} couldn't be read (HTTP ${status})`,
    "run chernabog doctor as a repository admin, whose token can read it",
  );

const setUp = (slug: string) =>
  `chernabog ci apps --environments sets it up on ${slug}; ${APPS_DOCS} has the rest`;

// Whether only the default branch may use the Environment, so a job on
// another branch never gets the reviewer App's key.
const checkDefaultBranchOnly = (
  path: string,
  name: string,
  defaultBranch: string,
  environment: Option.Option<unknown>,
  slug: string,
) =>
  Effect.gen(function* () {
    const custom = Option.exists(
      Option.flatMap(decode(Environment)(environment), (found) =>
        Option.fromNullishOr(found.deployment_branch_policy),
      ),
      (policy) => policy.custom_branch_policies,
    );

    const label = `${name} is kept to ${defaultBranch}`;
    const fix = `limit ${name}'s deployment branches to ${defaultBranch}; ${setUp(slug)}`;

    if (!custom) {
      return fail(`${name} isn't kept to ${defaultBranch}: any branch's job may read its key`, fix);
    }

    const policies = yield* githubRequest("GET", `${path}/deployment-branch-policies`);

    if (policies.status !== 200) {
      return unreadable(`${name}'s deployment branches`, policies.status);
    }

    const names = Option.match(decode(BranchPolicies)(policies.body), {
      onNone: () => [],
      onSome: (found) => found.branch_policies.map((policy) => policy.name),
    });

    if (names.length === 1 && names[0] === defaultBranch) {
      return pass(label);
    }

    return fail(`${name} may deploy from ${listed(names)}, not ${defaultBranch} alone`, fix);
  });

// One role's Environment: there, holding the App's id and its key, and, for
// the reviewer, kept to the default branch.
const checkEnvironment = (slug: string, app: CheckedApp, defaultBranch: string) =>
  Effect.gen(function* () {
    const path = `/repos/${slug}/environments/${app.environment}`;
    const name = `the ${app.environment} Environment`;
    const found = yield* githubRequest("GET", path);

    if (found.status === 404) {
      return [fail(`${name} is missing`, setUp(slug))];
    }

    if (found.status !== 200) {
      return [unreadable(name, found.status)];
    }

    const findings: Array<AppFinding> = [];
    const variable = yield* githubRequest("GET", `${path}/variables/${app.idVariable}`);

    const id = Option.map(decode(Variable)(variable.body), (said) => said.value);

    if (variable.status !== 200 && variable.status !== 404) {
      findings.push(unreadable(`${name}'s ${app.idVariable}`, variable.status));
    } else {
      findings.push(
        Option.match(id, {
          onNone: () => fail(`${name} has no ${app.idVariable}`, setUp(slug)),
          onSome: (said) => {
            if (said === String(app.id)) {
              return pass(`${name} holds ${app.login}'s id (${app.id})`);
            }

            return fail(
              `${name}'s ${app.idVariable} is ${said}, but apps: says ${app.login} is App ${app.id}`,
              `set ${app.idVariable} in ${name} to ${app.id}, or correct apps: in .chernabog/config.yaml`,
            );
          },
        }),
      );
    }

    const secret = yield* githubRequest("GET", `${path}/secrets/${app.keySecret}`);

    if (secret.status === 200) {
      findings.push(pass(`${name} holds ${app.login}'s key (${app.keySecret})`));
    } else if (secret.status === 404) {
      findings.push(fail(`${name} has no ${app.keySecret}`, setUp(slug)));
    } else {
      findings.push(unreadable(`${name}'s ${app.keySecret}`, secret.status));
    }

    if (app.defaultBranchOnly) {
      findings.push(yield* checkDefaultBranchOnly(path, name, defaultBranch, found.body, slug));
    }

    return findings;
  });

// The rules GitHub applies to a branch, from every ruleset.
const rulesOn = (slug: string, branch: string) =>
  githubRequest("GET", `/repos/${slug}/rules/branches/${branch}`).pipe(
    Effect.map((found) => ({
      status: found.status,
      rules: Option.getOrElse(decode(AppliedRules)(found.body), () => []),
    })),
  );

// Whether the reviewer App's check gates a merge to the default branch, by a
// ruleset or by branch protection.
const checkRequired = (slug: string, defaultBranch: string) =>
  Effect.gen(function* () {
    const label = `${REVIEW_CHECK} is a required check on ${defaultBranch}`;
    const { rules, status } = yield* rulesOn(slug, defaultBranch);

    if (status !== 200) {
      return unreadable(`the rules on ${defaultBranch}`, status);
    }

    const byRuleset = rules.some((rule) =>
      (rule.parameters?.required_status_checks ?? []).some(
        (check) => check.context === REVIEW_CHECK,
      ),
    );

    const protection = yield* githubRequest(
      "GET",
      `/repos/${slug}/branches/${defaultBranch}/protection/required_status_checks`,
    );

    const byProtection = Option.exists(decode(RequiredChecks)(protection.body), (found) =>
      found.contexts.includes(REVIEW_CHECK),
    );

    if (byRuleset || byProtection) {
      return pass(label);
    }

    return warn(
      `${REVIEW_CHECK} isn't a required check on ${defaultBranch}, so a merge doesn't wait for the reviewer App`,
      `require the ${REVIEW_CHECK} check on ${defaultBranch} in a ruleset or its branch protection; ${APPS_DOCS}`,
    );
  });

// Whether each ruleset's bypass list names the App, as GitHub names an App:
// an Integration by its id. None, with the status GitHub answered, when a
// list can't be read.
const bypassesOf = (slug: string, rulesetIds: ReadonlyArray<number>, app: CheckedApp) =>
  Effect.forEach(rulesetIds, (id) => githubRequest("GET", `/repos/${slug}/rulesets/${id}`)).pipe(
    Effect.map((responses) => {
      const refused = Option.fromUndefinedOr(responses.find((found) => found.status !== 200));

      const read = Option.all(
        responses.map((found) =>
          Option.map(decode(Ruleset)(found.body), (ruleset) =>
            (ruleset.bypass_actors ?? []).some(
              (actor) => actor.actor_type === "Integration" && actor.actor_id === app.id,
            ),
          ),
        ),
      );

      return {
        status: Option.match(refused, {
          onNone: () => 200,
          onSome: (found) => found.status,
        }),
        bypasses: Option.filter(read, () => Option.isNone(refused)),
      };
    }),
  );

const writeRulesetsOf = (rules: ReadonlyArray<typeof AppliedRule.Type>) => [
  ...new Set(
    rules
      .values()
      .filter((rule) => WRITE_RULES.some((write) => write === rule.type))
      .map((rule) => rule.ruleset_id),
  ),
];

// The reviewer App writes progress records and nothing else (#527): it
// bypasses the rulesets that hold the threads' write rules, and a ruleset it
// doesn't bypass, which the author App does, holds every other branch.
const checkReviewerRulesets = (
  slug: string,
  reviewer: CheckedApp,
  author: Option.Option<CheckedApp>,
) =>
  Effect.gen(function* () {
    const findings: Array<AppFinding> = [];
    const threads = yield* rulesOn(slug, `${THREADS}doctor-probe`);
    const threadRulesets = writeRulesetsOf(threads.rules);

    if (threads.status !== 200) {
      findings.push(unreadable(`the rules on ${THREADS_PATTERN}`, threads.status));
    } else if (threadRulesets.length > 0) {
      const bypassing = yield* bypassesOf(slug, threadRulesets, reviewer);

      findings.push(
        Option.match(bypassing.bypasses, {
          onNone: () => unreadable("the threads' write rulesets' bypass lists", bypassing.status),
          onSome: (each) => {
            if (each.every(Boolean)) {
              return pass(`${reviewer.login} may write progress records on ${THREADS_PATTERN}`);
            }

            return fail(
              `${reviewer.login} doesn't bypass the ruleset that holds ${THREADS_PATTERN}'s writes, so its progress records are refused`,
              `add the ${reviewer.role} App (${reviewer.id}) to that ruleset's bypass list; ${APPS_DOCS}`,
            );
          },
        }),
      );
    }

    // Any other branch: what holds the reviewer App to the threads.
    const elsewhere = yield* rulesOn(slug, "chernabog-doctor-probe");
    const holding = writeRulesetsOf(elsewhere.rules);

    if (elsewhere.status !== 200) {
      findings.push(unreadable("the rules on other branches", elsewhere.status));

      return findings;
    }

    const keepOff = `add a branch ruleset on every branch but ${THREADS_PATTERN} with creation and update, which the author App and people bypass and the ${reviewer.role} App doesn't; ${APPS_DOCS}`;

    if (holding.length === 0) {
      findings.push(
        fail(`nothing keeps ${reviewer.login} off branches other than ${THREADS_PATTERN}`, keepOff),
      );

      return findings;
    }

    const reviewerBypasses = yield* bypassesOf(slug, holding, reviewer);

    if (Option.isNone(reviewerBypasses.bypasses)) {
      findings.push(
        unreadable("the bypass lists of the rulesets on other branches", reviewerBypasses.status),
      );

      return findings;
    }

    if (reviewerBypasses.bypasses.value.some(Boolean)) {
      findings.push(
        fail(
          `${reviewer.login} bypasses a ruleset that should keep it off other branches`,
          keepOff,
        ),
      );

      return findings;
    }

    findings.push(
      pass(`a ruleset keeps ${reviewer.login} off branches other than ${THREADS_PATTERN}`),
    );

    for (const app of Option.toArray(author)) {
      const authorBypasses = yield* bypassesOf(slug, holding, app);

      if (Option.isNone(authorBypasses.bypasses)) {
        findings.push(
          unreadable("the bypass lists of the rulesets on other branches", authorBypasses.status),
        );
      } else if (!authorBypasses.bypasses.value.every(Boolean)) {
        findings.push(
          fail(
            `${app.login} doesn't bypass the ruleset that keeps the reviewer App off other branches, so it can't push its work`,
            keepOff,
          ),
        );
      }
    }

    return findings;
  });

const AppJson = Schema.Struct({
  id: Schema.Finite,
  slug: Schema.String,
  permissions: Schema.Record(Schema.String, Schema.String),
});

const InstallationJson = Schema.Struct({ id: Schema.Finite });

const TokenJson = Schema.Struct({ token: Schema.String });

const RepositoriesJson = Schema.Struct({
  total_count: Schema.Finite,
  repositories: Schema.Array(Schema.Struct({ full_name: Schema.String })),
});

// GitHub's permission levels, in order: write includes read.
const LEVELS = new Map([
  ["read", 1],
  ["write", 2],
  ["admin", 3],
]);

const levelOf = (level: string) => LEVELS.get(level) ?? 0;

// The permissions a role's App needs that GitHub doesn't grant it, as `name: level`.
export const lackingPermissions = (
  granted: Readonly<Record<string, string>>,
  wanted: Readonly<Record<string, string>>,
) =>
  Object.entries(wanted).flatMap(([name, level]) => {
    if (levelOf(granted[name] ?? "") >= levelOf(level)) {
      return [];
    }

    return [`${name}: ${level}`];
  });

const slugOf = (login: string) => login.replace(/\[bot\]$/, "");

// The repos an installation covers besides the ones this machine enrolls.
const coveredBeyond = (
  requests: AppRequests,
  installation: number,
  enrolled: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const made = yield* requests.asApp("POST", `/app/installations/${installation}/access_tokens`);

    const token = Option.map(decode(TokenJson)(made.body), (found) => found.token);

    if (Option.isNone(token)) {
      return Option.none<ReadonlyArray<string>>();
    }

    const covered = yield* requests.asInstallation(
      token.value,
      "/installation/repositories?per_page=100",
    );

    const known = new Set(enrolled.map((repo) => repo.toLowerCase()));

    return Option.map(decode(RepositoriesJson)(covered.body), (found) =>
      found.repositories.flatMap((repository) => {
        if (known.has(repository.full_name.toLowerCase())) {
          return [];
        }

        return [repository.full_name];
      }),
    );
  });

// One App's installation, asked as the App: its key is the id apps: names
// (GitHub answers 404 for a wrong id and an App not installed alike, so
// GET /app tells them apart), it may do what its role needs, it is installed
// on the repo, and on no repo this machine doesn't enroll (a warning).
const checkInstallation = (
  slug: string,
  app: CheckedApp,
  requests: AppRequests,
  enrolled: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const keyFix = `apps: names ${app.login} App ${app.id}: correct the id in .chernabog/config.yaml, or the App and key under github.${app.login} in machine config`;
    const me = yield* requests.asApp("GET", "/app");
    const described = decode(AppJson)(me.body);

    if (me.status !== 200 || Option.isNone(described)) {
      return [
        fail(`GitHub refuses this machine's key for ${app.login} (HTTP ${me.status})`, keyFix),
      ];
    }

    if (described.value.id !== app.id || described.value.slug !== slugOf(app.login)) {
      return [
        fail(
          `this machine's key for ${app.login} is App ${described.value.id} (${described.value.slug}[bot]), but apps: says App ${app.id}`,
          keyFix,
        ),
      ];
    }

    const findings: Array<AppFinding> = [];
    const lacking = lackingPermissions(described.value.permissions, app.permissions);

    if (lacking.length > 0) {
      findings.push(
        fail(
          `${app.login} may not do all its ${app.role} role needs (${lacking.join(", ")})`,
          `grant them on the App's settings page (Permissions & events), then accept them on its installation; ${APPS_DOCS}`,
        ),
      );
    } else {
      findings.push(pass(`${app.login} has the permissions its ${app.role} role needs`));
    }

    const installed = yield* requests.asApp("GET", `/repos/${slug}/installation`);
    const installation = decode(InstallationJson)(installed.body);

    if (installed.status !== 200 || Option.isNone(installation)) {
      findings.push(
        fail(
          `${app.login} isn't installed on ${slug}`,
          `install it from https://github.com/apps/${slugOf(app.login)}/installations/new, choosing only ${slug}`,
        ),
      );

      return findings;
    }

    findings.push(pass(`${app.login} is installed on ${slug}`));

    const beyond = yield* coveredBeyond(requests, installation.value.id, enrolled);

    findings.push(
      Option.match(beyond, {
        onNone: () =>
          warn(
            `which repos ${app.login}'s installation covers couldn't be read`,
            "chernabog doctor again once GitHub answers",
          ),
        onSome: (others) => {
          if (others.length === 0) {
            return pass(`${app.login}'s installation covers only repos this machine enrolls`);
          }

          return warn(
            `${app.login}'s installation also covers ${others.join(", ")}, which this machine doesn't enroll: its key can write there too`,
            `choose Only select repositories on the installation's page, and only the repos you enroll`,
          );
        },
      }),
    );

    return findings;
  });

// Every App check of the repo, as the person's GitHubApi in context sees it,
// and each App's installation as the App sees it, where this machine holds its key.
export const checkAppsSetup = (
  slug: string,
  { apps, enrolled, requestsFor, reviewerInPool }: AppsToCheck,
) =>
  Effect.gen(function* () {
    const repo = yield* githubRequest("GET", `/repos/${slug}`);

    const defaultBranch = Option.match(decode(Repository)(repo.body), {
      onNone: () => "main",
      onSome: (found) => found.default_branch,
    });

    const environments = yield* Effect.forEach(apps, (app) =>
      checkEnvironment(slug, app, defaultBranch),
    );

    const reviewer = Option.fromUndefinedOr(apps.find((app) => app.role === "reviewer"));
    const author = Option.fromUndefinedOr(apps.find((app) => app.role === "author"));

    const required = yield* Effect.forEach(
      Option.toArray(Option.filter(reviewer, () => reviewerInPool)),
      () => checkRequired(slug, defaultBranch),
    );

    const rulesets = yield* Effect.forEach(Option.toArray(reviewer), (app) =>
      checkReviewerRulesets(slug, app, author),
    );

    const installations = yield* Effect.forEach(apps, (app) =>
      Option.match(requestsFor(app), {
        onNone: () =>
          Effect.succeed([
            warn(
              `whether ${app.login} is installed on ${slug}, and on which other repos, only the App can say, and this machine holds no key for it`,
              `check its installation at github.com/settings/installations (or the organization's): the permissions ${APPS_DOCS} lists, on ${slug} and only the repos you enroll`,
            ),
          ]),
        onSome: (requests) => checkInstallation(slug, app, requests, enrolled),
      }),
    );

    const findings: ReadonlyArray<AppFinding> = [
      ...environments.flat(),
      ...required,
      ...rulesets.flat(),
      ...installations.flat(),
    ];

    return findings;
  });
