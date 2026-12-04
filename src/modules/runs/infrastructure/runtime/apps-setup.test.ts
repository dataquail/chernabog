import { type Json } from "@chernabog/core";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { effect } from "../../../../../test/effect-test.ts";
import { githubTestLayer } from "../../../../platform/github-api.ts";
import {
  type AppFinding,
  type AppRequests,
  checkAppsSetup,
  type CheckedApp,
} from "./apps-setup.ts";

const SLUG = "acme/app";
const REPO = `/repos/${SLUG}`;

const AUTHOR: CheckedApp = {
  role: "author",
  id: 11,
  login: "acme-author[bot]",
  environment: "chernabog-author",
  idVariable: "CHERNABOG_APP_ID",
  keySecret: "CHERNABOG_APP_KEY",
  defaultBranchOnly: false,
  permissions: { contents: "write", checks: "read" },
};

const REVIEWER: CheckedApp = {
  ...AUTHOR,
  role: "reviewer",
  id: 22,
  login: "acme-review[bot]",
  environment: "chernabog-review",
  defaultBranchOnly: true,
  permissions: { contents: "write", checks: "write" },
};

const bypassing = (id: number) => ({ actor_type: "Integration", actor_id: id });

// A repo whose Apps are set up as #477 says: GET paths and their bodies,
// which a test overrides or takes away (a 404).
const WELL_SET_UP = new Map<string, Json>(
  Object.entries<Json>({
    [REPO]: { default_branch: "main" },
    [`${REPO}/environments/chernabog-author`]: {},
    [`${REPO}/environments/chernabog-author/variables/CHERNABOG_APP_ID`]: { value: "11" },
    [`${REPO}/environments/chernabog-author/secrets/CHERNABOG_APP_KEY`]: {
      name: "CHERNABOG_APP_KEY",
    },
    [`${REPO}/environments/chernabog-review`]: {
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    },
    [`${REPO}/environments/chernabog-review/variables/CHERNABOG_APP_ID`]: { value: "22" },
    [`${REPO}/environments/chernabog-review/secrets/CHERNABOG_APP_KEY`]: {
      name: "CHERNABOG_APP_KEY",
    },
    [`${REPO}/environments/chernabog-review/deployment-branch-policies`]: {
      branch_policies: [{ name: "main" }],
    },
    [`${REPO}/rules/branches/main`]: [
      {
        type: "required_status_checks",
        ruleset_id: 1,
        parameters: { required_status_checks: [{ context: "chernabog review" }] },
      },
    ],
    [`${REPO}/rules/branches/chernabog/threads/doctor-probe`]: [
      { type: "creation", ruleset_id: 2 },
      { type: "update", ruleset_id: 2 },
    ],
    [`${REPO}/rules/branches/chernabog-doctor-probe`]: [
      { type: "creation", ruleset_id: 3 },
      { type: "update", ruleset_id: 3 },
    ],
    [`${REPO}/rulesets/2`]: { bypass_actors: [bypassing(11), bypassing(22)] },
    [`${REPO}/rulesets/3`]: { bypass_actors: [bypassing(11)] },
  }),
);

// GitHub as each App sees it, by `<method> <path>`: itself, its
// installation on the repo, a token it makes, and the repos that covers.
const asApp = (app: CheckedApp, installation: number) =>
  new Map<string, Json>(
    Object.entries<Json>({
      "GET /app": {
        id: app.id,
        slug: app.login.replace("[bot]", ""),
        permissions: { ...app.permissions, metadata: "read" },
      },
      [`GET ${REPO}/installation`]: { id: installation },
      [`POST /app/installations/${installation}/access_tokens`]: { token: `token-${installation}` },
      "GET /installation/repositories?per_page=100": {
        total_count: 1,
        repositories: [{ full_name: SLUG }],
      },
    }),
  );

const statusFor = (method: string) => {
  if (method === "POST") {
    return 201;
  }

  return 200;
};

const respond = (routes: ReadonlyMap<string, Json>, method: string, path: string) =>
  Option.match(Option.fromUndefinedOr(routes.get(path)), {
    onNone: () => ({ status: 404, body: { message: "Not Found" } }),
    onSome: (body) => ({ status: statusFor(method), body }),
  });

// The same answer as the App's own requests get it.
const answer = (routes: ReadonlyMap<string, Json>, method: string, path: string) => {
  const { body, status } = respond(routes, method, path);

  return Effect.succeed({ status, body: Option.some(body), nextUrl: Option.none(), headers: {} });
};

const withChanges = (
  routes: ReadonlyMap<string, Json>,
  changes: { readonly [path: string]: Json },
  missing: ReadonlyArray<string>,
) => {
  const changed = new Map<string, Json>([...routes, ...Object.entries(changes)]);

  for (const path of missing) {
    changed.delete(path);
  }

  return changed;
};

type Setup = {
  // The repo as the person sees it, by path: changed, and paths gone (404).
  readonly changes?: { readonly [path: string]: Json };
  readonly missing?: ReadonlyArray<string>;
  // The author App's GitHub, by `<method> <path>`: changed, and gone.
  readonly authorChanges?: { readonly [route: string]: Json };
  readonly authorMissing?: ReadonlyArray<string>;
  readonly apps?: ReadonlyArray<CheckedApp>;
  readonly reviewerInPool?: boolean;
  // The Apps this machine holds the key of, by login.
  readonly keys?: ReadonlyArray<string>;
};

// The findings on that repo, set up as WELL_SET_UP but for what `setup` says.
const findingsOn = (setup: Setup = {}) => {
  const routes = withChanges(WELL_SET_UP, setup.changes ?? {}, setup.missing ?? []);

  const appRoutes = new Map([
    [
      AUTHOR.login,
      withChanges(asApp(AUTHOR, 100), setup.authorChanges ?? {}, setup.authorMissing ?? []),
    ],
    [REVIEWER.login, asApp(REVIEWER, 200)],
  ]);

  const keys = setup.keys ?? [AUTHOR.login, REVIEWER.login];

  const requestsFor = (app: CheckedApp) =>
    Option.map(
      Option.filter(Option.fromUndefinedOr(appRoutes.get(app.login)), () =>
        keys.includes(app.login),
      ),
      (seen): AppRequests => ({
        asApp: (method, path) => answer(seen, method, `${method} ${path}`),
        asInstallation: (_token, path) => answer(seen, "GET", `GET ${path}`),
      }),
    );

  return checkAppsSetup(SLUG, {
    apps: setup.apps ?? [AUTHOR, REVIEWER],
    reviewerInPool: setup.reviewerInPool ?? true,
    enrolled: [SLUG],
    requestsFor,
  }).pipe(
    Effect.provide(githubTestLayer((method, path) => Option.some(respond(routes, method, path)))),
  );
};

const findingsWith = (changes: { readonly [path: string]: Json }) => findingsOn({ changes });

const warned = (findings: ReadonlyArray<AppFinding>) =>
  findings.flatMap((finding) => {
    if (finding.kind === "warn") {
      return [finding.label];
    }

    return [];
  });

const failed = (findings: ReadonlyArray<AppFinding>) =>
  findings.flatMap((finding) => {
    if (finding.kind === "fail") {
      return [finding.label];
    }

    return [];
  });

describe("doctor's App checks", () => {
  effect("pass on a repo set up as #477 says", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOn();

      expect(failed(findings)).toEqual([]);
      expect(warned(findings)).toEqual([]);
      expect(findings.filter((finding) => finding.kind === "pass")).toHaveLength(14);
    }),
  );

  effect("fail a missing Environment, and one without the App's id or key", () =>
    Effect.gen(function* () {
      expect(
        failed(yield* findingsOn({ missing: [`${REPO}/environments/chernabog-author`] })),
      ).toEqual(["the chernabog-author Environment is missing"]);

      expect(
        failed(
          yield* findingsOn({
            missing: [
              `${REPO}/environments/chernabog-review/variables/CHERNABOG_APP_ID`,
              `${REPO}/environments/chernabog-review/secrets/CHERNABOG_APP_KEY`,
            ],
          }),
        ),
      ).toEqual([
        "the chernabog-review Environment has no CHERNABOG_APP_ID",
        "the chernabog-review Environment has no CHERNABOG_APP_KEY",
      ]);
    }),
  );

  effect("tell a wrong App id from a missing one", () =>
    Effect.gen(function* () {
      expect(
        failed(
          yield* findingsWith({
            [`${REPO}/environments/chernabog-author/variables/CHERNABOG_APP_ID`]: { value: "99" },
          }),
        ),
      ).toEqual([
        "the chernabog-author Environment's CHERNABOG_APP_ID is 99, but apps: says acme-author[bot] is App 11",
      ]);
    }),
  );

  effect("fail the reviewer's Environment when any branch may read its key", () =>
    Effect.gen(function* () {
      expect(
        failed(
          yield* findingsWith({
            [`${REPO}/environments/chernabog-review`]: {},
          }),
        ),
      ).toEqual([
        "the chernabog-review Environment isn't kept to main: any branch's job may read its key",
      ]);

      expect(
        failed(
          yield* findingsWith({
            [`${REPO}/environments/chernabog-review/deployment-branch-policies`]: {
              branch_policies: [{ name: "main" }, { name: "develop" }],
            },
          }),
        ),
      ).toEqual(["the chernabog-review Environment may deploy from main, develop, not main alone"]);
    }),
  );

  effect("warn when the review check doesn't gate a merge, only with the App in the pool", () =>
    Effect.gen(function* () {
      const unrequired = { [`${REPO}/rules/branches/main`]: [] };

      expect(
        (yield* findingsOn({ changes: unrequired }))
          .values()
          .filter((each) => each.kind === "warn")
          .map((each) => each.label)
          .toArray(),
      ).toContain(
        "chernabog review isn't a required check on main, so a merge doesn't wait for the reviewer App",
      );

      expect(
        (yield* findingsOn({ changes: unrequired, reviewerInPool: false })).map(
          (each) => each.label,
        ),
      ).not.toContain(
        "chernabog review isn't a required check on main, so a merge doesn't wait for the reviewer App",
      );

      // Branch protection's required checks count as a ruleset's do.
      expect(
        failed(
          yield* findingsOn({
            changes: {
              ...unrequired,
              [`${REPO}/branches/main/protection/required_status_checks`]: {
                contexts: ["chernabog review"],
              },
            },
          }),
        ),
      ).toEqual([]);
    }),
  );

  effect(
    "fail a reviewer App that can't write the threads, or that nothing keeps off other branches",
    () =>
      Effect.gen(function* () {
        expect(
          failed(
            yield* findingsWith({ [`${REPO}/rulesets/2`]: { bypass_actors: [bypassing(11)] } }),
          ),
        ).toEqual([
          "acme-review[bot] doesn't bypass the ruleset that holds refs/heads/chernabog/threads/*'s writes, so its progress records are refused",
        ]);

        expect(
          failed(yield* findingsWith({ [`${REPO}/rules/branches/chernabog-doctor-probe`]: [] })),
        ).toEqual([
          "nothing keeps acme-review[bot] off branches other than refs/heads/chernabog/threads/*",
        ]);

        expect(
          failed(
            yield* findingsWith({
              [`${REPO}/rulesets/3`]: { bypass_actors: [bypassing(11), bypassing(22)] },
            }),
          ),
        ).toEqual(["acme-review[bot] bypasses a ruleset that should keep it off other branches"]);

        expect(
          failed(yield* findingsWith({ [`${REPO}/rulesets/3`]: { bypass_actors: [] } })),
        ).toEqual([
          "acme-author[bot] doesn't bypass the ruleset that keeps the reviewer App off other branches, so it can't push its work",
        ]);
      }),
  );

  effect("tell a wrong App id or key from an App not installed, asking as the App", () =>
    Effect.gen(function* () {
      expect(failed(yield* findingsOn({ authorMissing: ["GET /app"] }))).toEqual([
        "GitHub refuses this machine's key for acme-author[bot] (HTTP 404)",
      ]);

      expect(
        failed(
          yield* findingsOn({
            authorChanges: {
              "GET /app": { id: 33, slug: "acme-other", permissions: AUTHOR.permissions },
            },
          }),
        ),
      ).toEqual([
        "this machine's key for acme-author[bot] is App 33 (acme-other[bot]), but apps: says App 11",
      ]);

      expect(failed(yield* findingsOn({ authorMissing: [`GET ${REPO}/installation`] }))).toEqual([
        "acme-author[bot] isn't installed on acme/app",
      ]);
    }),
  );

  effect("fail an App that may not do what its role needs", () =>
    Effect.gen(function* () {
      expect(
        failed(
          yield* findingsOn({
            authorChanges: {
              "GET /app": {
                id: 11,
                slug: "acme-author",
                permissions: { contents: "read", checks: "write" },
              },
            },
          }),
        ),
      ).toEqual(["acme-author[bot] may not do all its author role needs (contents: write)"]);
    }),
  );

  effect("warn of an installation that covers repos this machine doesn't enroll", () =>
    Effect.gen(function* () {
      expect(
        warned(
          yield* findingsOn({
            authorChanges: {
              "GET /installation/repositories?per_page=100": {
                total_count: 2,
                repositories: [{ full_name: "Acme/App" }, { full_name: "acme/secrets" }],
              },
            },
          }),
        ),
      ).toEqual([
        "acme-author[bot]'s installation also covers acme/secrets, which this machine doesn't enroll: its key can write there too",
      ]);
    }),
  );

  effect("warn, for an App this machine holds no key of, that only the App can say", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOn({ keys: [REVIEWER.login] });

      expect(failed(findings)).toEqual([]);
      expect(warned(findings)).toEqual([
        "whether acme-author[bot] is installed on acme/app, and on which other repos, only the App can say, and this machine holds no key for it",
      ]);
    }),
  );

  effect("warn, not fail, when the rules or a ruleset can't be read", () =>
    Effect.gen(function* () {
      const unread = yield* findingsOn({
        missing: [`${REPO}/rules/branches/chernabog-doctor-probe`, `${REPO}/rulesets/2`],
      });

      expect(failed(unread)).toEqual([]);
      expect(warned(unread)).toEqual([
        "the threads' write rulesets' bypass lists couldn't be read (HTTP 404)",
        "the rules on other branches couldn't be read (HTTP 404)",
      ]);
    }),
  );

  effect("check nothing for a repo with no Apps", () =>
    Effect.gen(function* () {
      expect(yield* findingsOn({ apps: [] })).toEqual([]);
    }),
  );
});
