// Check runs through the binary's GitHub adapter and the acceptance fake
// GitHub (#790): an App makes one on a commit, moves it on and completes it,
// and reads it back, with the App that made it, as only that App may change it.

import { GitHub } from "@chernabog/core";
import { expect } from "bun:test";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { IMPLICIT } from "../src/kernel/persona.value-object.ts";
import { GitHubLive } from "../src/modules/runs/infrastructure/runtime/sdk-live.ts";
import { Exec, execOk } from "../src/platform/exec.ts";
import { GitHubApi } from "../src/platform/github-api.ts";
import { GitHubTokens } from "../src/platform/github-auth.ts";
import { startFakeGitHub } from "./acceptance/fake-github.ts";
import { effectAtHomeWith } from "./effect-test.ts";
import { settings } from "./sdk-fakes.ts";

const SLUG = "dataquail/demo";

// git runs for real.
const atHome = effectAtHomeWith(Exec.layer);

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execOk("git", ["-C", cwd, ...args]).pipe(Effect.map((said) => said.trim()));

// A bare origin with main at one commit and a pull request's branch one on,
// and the fake GitHub over it, with its one pull request and its head.
const fakeGitHub = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "checks-" }));
  const origin = `${root}/origin.git`;
  const clone = `${root}/clone`;

  yield* execOk("git", ["init", "--quiet", "--bare", "--initial-branch", "main", origin]);
  yield* execOk("git", ["clone", "--quiet", origin, clone]);
  yield* git(clone, "config", "user.email", "test@example.com");
  yield* git(clone, "config", "user.name", "Test");
  yield* git(clone, "checkout", "--quiet", "-b", "main");
  yield* git(clone, "commit", "--quiet", "--allow-empty", "-m", "base");
  yield* git(clone, "push", "--quiet", "origin", "main");
  yield* git(clone, "checkout", "--quiet", "-b", "feature");
  yield* git(clone, "commit", "--quiet", "--allow-empty", "-m", "change");
  yield* git(clone, "push", "--quiet", "origin", "feature");

  const github = yield* Effect.acquireRelease(
    Effect.sync(() => startFakeGitHub({ slug: SLUG, bare: origin, checks: "green" })),
    (started) => Effect.promise(() => started.stop()),
  );

  const pull = github.addPull("A change", "feature", "chernabog-author[bot]", []);

  return { github, pull, head: yield* git(clone, "rev-parse", "HEAD") };
});

// GitHub as the login a token-<login> token stands for in the fake.
const as = <A, E>(
  url: string,
  login: string,
  use: (github: GitHub["Service"]) => Effect.Effect<A, E>,
) => {
  const api = GitHubApi.layerFor(IMPLICIT).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ CHERNABOG_GITHUB_API: url }))),
    Layer.provide(GitHubTokens.fixed(`token-${login}`)),
  );

  return GitHub.use(use).pipe(
    Effect.provide(GitHubLive({ ...settings, slug: SLUG }).pipe(Layer.provide(api))),
  );
};

const REVIEWER = "chernabog-review[bot]";

atHome(
  "an App makes a check run on a commit, moves it on and completes it, and reads it back as its own",
  () =>
    Effect.gen(function* () {
      const { github, head } = yield* fakeGitHub;

      const made = yield* as(github.url, REVIEWER, (service) =>
        service.createCheckRun({
          name: "chernabog review",
          headSha: head,
          status: "queued",
          detailsUrl: "https://github.com/dataquail/demo/actions/runs/7",
        }),
      );

      expect(made).toMatchObject({
        name: "chernabog review",
        headSha: head,
        status: "queued",
        conclusion: Option.none(),
        app: Option.some("chernabog-review"),
        detailsUrl: Option.some("https://github.com/dataquail/demo/actions/runs/7"),
      });

      yield* as(github.url, REVIEWER, (service) =>
        service.updateCheckRun(made.id, { status: "in_progress" }),
      );

      const done = yield* as(github.url, REVIEWER, (service) =>
        service.updateCheckRun(made.id, { status: "completed", conclusion: "action_required" }),
      );

      expect(done).toMatchObject({
        status: "completed",
        conclusion: Option.some("action_required"),
      });

      const read = yield* as(github.url, REVIEWER, (service) =>
        service.checkRuns(head, { name: "chernabog review" }),
      );

      expect(read.map((run) => [run.id, run.status, run.conclusion, run.app])).toEqual([
        [made.id, "completed", Option.some("action_required"), Option.some("chernabog-review")],
      ]);
    }),
);

atHome("a commit's check runs read newest first, and a name narrows them to that check", () =>
  Effect.gen(function* () {
    const { github, head } = yield* fakeGitHub;

    const make = (name: string) =>
      as(github.url, REVIEWER, (service) =>
        service.createCheckRun({ name, headSha: head, status: "in_progress" }),
      );

    const first = yield* make("chernabog review");
    yield* make("other");
    const second = yield* make("chernabog review");

    const named = yield* as(github.url, REVIEWER, (service) =>
      service.checkRuns(head, { name: "chernabog review" }),
    );

    expect(named.map((run) => run.id)).toEqual([second.id, first.id]);

    const all = yield* as(github.url, REVIEWER, (service) => service.checkRuns(head));

    // The commit's own CI check, from Actions, is among them.
    expect(all.map((run) => run.name)).toContain("test");
    expect(all.filter((run) => run.name !== "test")).toHaveLength(3);
  }),
);

atHome("only an App makes a check run, and only the App that made one changes it", () =>
  Effect.gen(function* () {
    const { github, head } = yield* fakeGitHub;

    const person = yield* Effect.flip(
      as(github.url, "alice", (service) =>
        service.createCheckRun({ name: "chernabog review", headSha: head, status: "queued" }),
      ),
    );

    expect(person.message).toMatch(/403/);

    const made = yield* as(github.url, REVIEWER, (service) =>
      service.createCheckRun({ name: "chernabog review", headSha: head, status: "queued" }),
    );

    const author = yield* Effect.flip(
      as(github.url, "chernabog-author[bot]", (service) =>
        service.updateCheckRun(made.id, { status: "completed", conclusion: "success" }),
      ),
    );

    expect(author.message).toMatch(/404/);
  }),
);

atHome("a pull request's checks say which App made each check run", () =>
  Effect.gen(function* () {
    const { github, head, pull } = yield* fakeGitHub;

    yield* as(github.url, REVIEWER, (service) =>
      service.createCheckRun({ name: "chernabog review", headSha: head, status: "in_progress" }),
    );

    const ci = yield* as(github.url, REVIEWER, (service) => service.ciChecks(pull));

    expect(ci.checks.map((check) => [check.name, check.state, check.app])).toEqual([
      ["chernabog review", "pending", "chernabog-review"],
      ["test", "passed", "github-actions"],
    ]);
  }),
);
