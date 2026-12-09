import { Git, GitError, GitHub, Repo } from "@chernabog/core";
import { BunServices } from "@effect/platform-bun";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

import { effectAtHomeWith } from "../../../../../test/effect-test.ts";
import { settings } from "../../../../../test/sdk-fakes.ts";
import { Exec, execOk } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import { WorktreesClient } from "../../domain/ports/clients/worktrees.client.ts";
import { WorkFound, WorkUnknown } from "../../domain/worktree/worktree.value-object.ts";
import { parseWorktreeList, WorktreesClientLive } from "./worktrees.client-live.ts";

// What the fake GitHub has: the pull request last opened from each branch,
// each pull request by number, and each issue's state.
type GitHubState = {
  readonly pulls: Record<string, { number: number; state: string; merged: boolean; sha: string }>;
  readonly states: Record<string, "open" | "closed" | "merged">;
  readonly issues: Record<string, "open" | "closed">;
  readonly asked: Array<string>;
};

const pullRequest = (number: number, state: "open" | "closed" | "merged") => ({
  number,
  title: "",
  body: "",
  url: "",
  state,
  headRef: "",
  headSha: "sha",
  baseRef: "main",
  labels: [],
  author: "bob",
  assignees: [],
  requestedReviewers: [],
});

const github = (state: GitHubState) =>
  Layer.mock(GitHub)({
    request: (_method, path) =>
      Effect.sync(() => {
        state.asked.push(path);

        const head = Option.getOrElse(
          Option.fromNullishOr(new URL(`https://api.github.test${path}`).searchParams.get("head")),
          () => "",
        ).replace(/^[^:]*:/, "");

        return Option.match(Record.get(state.pulls, head), {
          onNone: () => [],
          onSome: (pull) => [
            {
              number: pull.number,
              state: pull.state,
              merged_at: Option.getOrNull(
                Option.liftPredicate("2026-12-08T00:00:00Z", () => pull.merged),
              ),
              head: { sha: pull.sha },
            },
          ],
        });
      }),
    pullRequest: (number) =>
      Effect.succeed(
        pullRequest(
          number,
          Option.getOrElse(Record.get(state.states, String(number)), () => "open"),
        ),
      ),
    issue: (number) =>
      Effect.succeed({
        number,
        title: "",
        body: "",
        url: "",
        createdAt: "",
        labels: [],
        assignees: [],
        state: Option.getOrElse(Record.get(state.issues, String(number)), () => "open"),
      }),
  });

const gitLive = Layer.effect(
  Git,
  Effect.map(Effect.context<Exec>(), (context) =>
    Git.of({
      run: (args, cwd) =>
        execOk("git", args, { cwd }).pipe(
          Effect.mapError((error) => new GitError({ message: error.message })),
          Effect.provideContext(context),
        ),
      headSha: () => Effect.die("unused"),
      commitsAhead: () => Effect.die("unused"),
      changedFiles: () => Effect.die("unused"),
      push: () => Effect.die("unused"),
      pull: () => Effect.die("unused"),
    }),
  ),
);

// A clone of a bare origin, with worktrees under the home's root for "demo",
// and the client reading them as bob.
const opened = (state: GitHubState) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* Home;

    const scratch = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-worktrees-" }),
    );

    const git = (cwd: string, ...args: ReadonlyArray<string>) =>
      execOk("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd });

    yield* git(scratch, "init", "--quiet", "--bare", "--initial-branch", "main", "origin.git");
    yield* git(scratch, "clone", "--quiet", `${scratch}/origin.git`, "checkout");

    const checkout = `${scratch}/checkout`;
    yield* git(checkout, "commit", "--quiet", "--allow-empty", "-m", "base");
    yield* git(checkout, "push", "--quiet", "origin", "main");

    const root = homePaths(home.root).worktrees("demo");
    yield* fs.makeDirectory(root, { recursive: true });
    const pathFor = (name: string) => `${root}/${name}`;

    const services = yield* Layer.build(
      Layer.mergeAll(
        Layer.succeed(
          Repo,
          Repo.of({ ...settings, slug: "acme/demo", path: checkout, persona: "bob" }),
        ),
        github(state),
        gitLive,
      ),
    );

    const built = yield* Layer.build(
      WorktreesClientLive(
        (repo) => Option.liftPredicate(Effect.succeed(services), () => repo === "demo"),
        [{ repo: "demo", persona: Option.some("bob") }],
      ),
    );

    return { checkout, client: Context.get(built, WorktreesClient), fs, git, pathFor, scratch };
  });

const freshState = (fields: Partial<GitHubState> = {}): GitHubState => ({
  pulls: {},
  states: {},
  issues: {},
  asked: [],
  ...fields,
});

// git runs for real.
const effect = effectAtHomeWith(Exec.layer.pipe(Layer.provide(BunServices.layer)));

describe("parseWorktreeList", () => {
  effect("reads each worktree's path, head and branch, or none for a detached one", () =>
    Effect.sync(() => {
      const listed = parseWorktreeList(
        [
          "worktree /repo",
          "HEAD aaa",
          "branch refs/heads/main",
          "",
          "worktree /home/worktrees/demo/review-pr-5@bob",
          "HEAD bbb",
          "detached",
          "",
        ].join("\n"),
      );

      expect(listed).toEqual([
        { path: "/repo", head: "aaa", branch: Option.some("main") },
        { path: "/home/worktrees/demo/review-pr-5@bob", head: "bbb", branch: Option.none() },
      ]);
    }),
  );
});

describe("WorktreesClientLive", () => {
  effect("reads each worktree under the home with its work, and none outside it", () =>
    Effect.gen(function* () {
      const state = freshState({ issues: { 8: "closed" }, states: { 5: "open" } });
      const { checkout, client, git, pathFor, scratch } = yield* opened(state);

      // Squash-merged: its commit is on no remote, but is the pull request's head.
      yield* git(
        checkout,
        "worktree",
        "add",
        "--quiet",
        "-b",
        "auto/issue-7",
        pathFor("auto-issue-7"),
      );
      yield* git(pathFor("auto-issue-7"), "commit", "--quiet", "--allow-empty", "-m", "work");
      const head = (yield* git(pathFor("auto-issue-7"), "rev-parse", "HEAD")).trim();
      state.pulls["auto/issue-7"] = { number: 12, state: "closed", merged: true, sha: head };

      // An issue closed with no pull request, and a commit nothing keeps.
      yield* git(
        checkout,
        "worktree",
        "add",
        "--quiet",
        "-b",
        "auto/issue-8",
        pathFor("auto-issue-8"),
      );
      yield* git(pathFor("auto-issue-8"), "commit", "--quiet", "--allow-empty", "-m", "half");

      // A branch no pull request came from, and a review's detached checkout.
      yield* git(checkout, "worktree", "add", "--quiet", "-b", "zed/spike", pathFor("zed-spike"));
      yield* git(checkout, "worktree", "add", "--quiet", "--detach", pathFor("review-pr-5@bob"));

      // A person's own worktree, outside the home.
      yield* git(checkout, "worktree", "add", "--quiet", "-b", "mine", `${scratch}/mine`);

      const listing = yield* client.list;
      const byName = new Map(listing.worktrees.map((each) => [each.path.split("/").at(-1), each]));

      expect(listing.failed).toEqual([]);
      expect([...byName.keys()].toSorted()).toEqual([
        "auto-issue-7",
        "auto-issue-8",
        "review-pr-5@bob",
        "zed-spike",
      ]);
      const named = (name: string) => Option.getOrThrow(Option.fromUndefinedOr(byName.get(name)));

      expect(named("auto-issue-7")).toMatchObject({
        branch: Option.some("auto/issue-7"),
        work: WorkFound.make({
          items: ["pr-12", "issue-7"],
          finished: true,
          describe: "pull request #12 (merged)",
        }),
        unsaved: Option.none(),
      });
      expect(named("auto-issue-8")).toMatchObject({
        work: WorkFound.make({ items: ["issue-8"], finished: true, describe: "issue #8 (closed)" }),
        unsaved: Option.some("it has 1 commit not pushed"),
      });
      expect(named("zed-spike").work).toEqual(
        WorkUnknown.make({ reason: "no pull request was opened from zed/spike" }),
      );
      expect(named("review-pr-5@bob").work).toEqual(
        WorkFound.make({ items: ["pr-5"], finished: false, describe: "pull request #5" }),
      );
      expect(state.asked).toContain(
        "/repos/acme/demo/pulls?state=all&per_page=1&head=acme%3Aauto%2Fissue-7",
      );
    }),
  );

  effect("says a worktree with uncommitted changes holds them", () =>
    Effect.gen(function* () {
      const state = freshState({
        pulls: { "auto/issue-9": { number: 3, state: "closed", merged: false, sha: "x" } },
      });

      const { checkout, client, fs, git, pathFor } = yield* opened(state);
      yield* git(
        checkout,
        "worktree",
        "add",
        "--quiet",
        "-b",
        "auto/issue-9",
        pathFor("auto-issue-9"),
      );
      yield* fs.writeFileString(`${pathFor("auto-issue-9")}/notes.txt`, "half done");

      const read = Option.getOrThrow(Arr.head((yield* client.list).worktrees));

      expect(read.work).toMatchObject({ finished: true, describe: "pull request #3 (closed)" });
      expect(read.unsaved).toEqual(Option.some("it has uncommitted changes"));
    }),
  );

  effect("removes a worktree and its local branch, and measures the disk it held", () =>
    Effect.gen(function* () {
      const state = freshState();
      const { checkout, client, fs, git, pathFor } = yield* opened(state);
      yield* git(
        checkout,
        "worktree",
        "add",
        "--quiet",
        "-b",
        "auto/issue-7",
        pathFor("auto-issue-7"),
      );
      yield* fs.writeFileString(`${pathFor("auto-issue-7")}/big.txt`, "x".repeat(64 * 1024));

      const read = Option.getOrThrow(Arr.head((yield* client.list).worktrees));

      expect(yield* client.sizeOf(read)).toBeGreaterThanOrEqual(64 * 1024);

      yield* client.remove(read);

      expect(yield* fs.exists(pathFor("auto-issue-7"))).toBe(false);
      expect(yield* git(checkout, "branch", "--list", "auto/issue-7")).toBe("");
      expect((yield* client.list).worktrees).toEqual([]);
    }),
  );
});
