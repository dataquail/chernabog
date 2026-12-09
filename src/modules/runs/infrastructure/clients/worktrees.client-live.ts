// The worktrees chernabog prepared under its home for each repo this process
// loaded (#926), as git lists them from the repo's checkout, each with the
// work it was for, as GitHub says, read as the persona that runs the repo.
// A worktree on a branch is for the pull request opened from that branch, in
// any state; an implement claim branch with none is for its issue; a
// detached checkout named for a pull request (`review-pr-7@bob`) is for it.

import {
  Claims,
  Git,
  GitHub,
  type GitHubError,
  type NotFound,
  Repo,
  type SetupError,
} from "@chernabog/core";
import * as Arr from "effect/Array";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { type Persona } from "../../../../kernel/persona.value-object.ts";
import { Exec } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import {
  type WorktreeListing,
  WorktreesClient,
} from "../../domain/ports/clients/worktrees.client.ts";
import { CleanupFailed } from "../../domain/run/run.errors.ts";
import {
  WorkFound,
  type WorktreeFacts,
  type WorktreeWork,
  WorkUnknown,
} from "../../domain/worktree/worktree.value-object.ts";

// What reading a repo's worktrees uses of its persona's services.
type WorktreeServices = GitHub | Repo | Git;

// A repo this process loaded, by the name the daemon schedules it under, and
// the persona that runs it.
export type LoadedRepo = { readonly repo: string; readonly persona: Persona };

export type WorktreeServicesFor = (
  repo: string,
  persona: Persona,
) => Option.Option<Effect.Effect<Context.Context<WorktreeServices>, SetupError>>;

// One entry of `git worktree list --porcelain`.
type Listed = {
  readonly path: string;
  readonly head: string;
  readonly branch: Option.Option<string>;
};

// `git worktree list --porcelain`'s entries, a blank line apart.
export const parseWorktreeList = (output: string): ReadonlyArray<Listed> =>
  output
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").filter((line) => line.length > 0))
    .flatMap((lines) => {
      const field = (name: string) =>
        Arr.findFirst(lines, (line) => line.startsWith(`${name} `)).pipe(
          Option.map((line) => line.slice(name.length + 1)),
        );

      return Option.toArray(
        Option.map(field("worktree"), (path) => ({
          path,
          head: Option.getOrElse(field("HEAD"), () => ""),
          branch: Option.map(field("branch"), (ref) => ref.replace(/^refs\/heads\//, "")),
        })),
      );
    });

const PullsListed = Schema.Array(
  Schema.Struct({
    number: Schema.Finite,
    state: Schema.String,
    merged_at: Schema.NullOr(Schema.String),
    head: Schema.Struct({ sha: Schema.String }),
  }),
);

const failed = (error: { readonly message: string }) =>
  new CleanupFailed({ message: error.message });

const ISSUE_BRANCH = /^auto\/issue-(\d+)$/;
const PULL_REQUEST_CHECKOUT = /-pr-(\d+)(?:@[^/]*)?$/;

const pullDescribed = (number: number, state: "open" | "closed" | "merged") => {
  if (state === "open") {
    return `pull request #${number}`;
  }

  return `pull request #${number} (${state})`;
};

const issueOfBranch = (branch: string) =>
  Option.map(Option.fromNullishOr(ISSUE_BRANCH.exec(branch)), (match) => Number(match[1]));

// What `du -sk` printed, in kilobytes; 0 for output that isn't a size.
const kilobytesIn = (output: string) =>
  Option.getOrElse(
    Option.filter(Option.some(Number.parseInt(output.trim(), 10)), Number.isFinite),
    () => 0,
  );

// What `git rev-list --count` printed, as a count.
const counted = (output: string) => Number(output.trim());

const commits = (count: number) => {
  if (count === 1) {
    return "1 commit";
  }

  return `${count} commits`;
};

type PullState = "open" | "closed" | "merged";

const pullState = (state: string, mergedAt: Option.Option<string>): PullState => {
  if (Option.isSome(mergedAt)) {
    return "merged";
  }

  if (state === "open") {
    return "open";
  }

  return "closed";
};

// The pull request last opened from `branch`, in any state, and its last head.
const pullFrom = (branch: string) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const repo = yield* Repo;
    const owner = repo.slug.split("/")[0] ?? "";

    const listed = yield* github.request(
      "GET",
      `/repos/${repo.slug}/pulls?state=all&per_page=1&head=${encodeURIComponent(`${owner}:${branch}`)}`,
      Option.none(),
    );

    const pulls = yield* Schema.decodeUnknownEffect(PullsListed)(listed).pipe(
      Effect.mapError(failed),
    );

    return Option.map(Arr.head(pulls), (pull) => ({
      number: pull.number,
      state: pullState(pull.state, Option.fromNullishOr(pull.merged_at)),
      headSha: pull.head.sha,
    }));
  });

const issueDescribed = (number: number, closed: boolean) => {
  if (closed) {
    return `issue #${number} (closed)`;
  }

  return `issue #${number}`;
};

// What a worktree was for, and the head GitHub keeps for it, if any.
type WorkRead = { readonly work: WorktreeWork; readonly headSha: Option.Option<string> };

const unknown = (reason: string): WorkRead => ({
  work: WorkUnknown.make({ reason }),
  headSha: Option.none(),
});

// The pull request a detached checkout is named for (`review-pr-7@bob`).
const checkoutWork = (name: string) =>
  Effect.gen(function* () {
    const named = Option.fromNullishOr(PULL_REQUEST_CHECKOUT.exec(name));

    if (Option.isNone(named)) {
      return unknown(`${name} is a checkout of no pull request`);
    }

    const number = Number(named.value[1]);
    const pull = yield* (yield* GitHub).pullRequest(number);

    return {
      work: WorkFound.make({
        items: [Claims.pullRequest(number)],
        finished: pull.state !== "open",
        describe: pullDescribed(number, pull.state),
      }),
      headSha: Option.some(pull.headSha),
    } satisfies WorkRead;
  });

// The pull request last opened from `branch`, or, for a claim branch with
// none, its issue.
const branchWork = (branch: string) =>
  Effect.gen(function* () {
    const issue = issueOfBranch(branch);
    const issueItems = Option.toArray(Option.map(issue, Claims.issue));
    const pull = yield* pullFrom(branch);

    if (Option.isSome(pull)) {
      return {
        work: WorkFound.make({
          items: [Claims.pullRequest(pull.value.number), ...issueItems],
          finished: pull.value.state !== "open",
          describe: pullDescribed(pull.value.number, pull.value.state),
        }),
        headSha: Option.some(pull.value.headSha),
      } satisfies WorkRead;
    }

    if (Option.isNone(issue)) {
      return unknown(`no pull request was opened from ${branch}`);
    }

    const closed = (yield* (yield* GitHub).issue(issue.value)).state === "closed";

    return {
      work: WorkFound.make({
        items: issueItems,
        finished: closed,
        describe: issueDescribed(issue.value, closed),
      }),
      headSha: Option.none(),
    } satisfies WorkRead;
  });

// The work `listed` was for, and the head GitHub keeps for it.
const workOf = (
  listed: Listed,
): Effect.Effect<WorkRead, CleanupFailed | NotFound | GitHubError, GitHub | Repo> =>
  Option.match(listed.branch, {
    onNone: () => checkoutWork(listed.path.slice(listed.path.lastIndexOf("/") + 1)),
    onSome: branchWork,
  });

// Why the worktree holds work a person may want that nothing else keeps, if
// it does: uncommitted changes, or, on a branch, commits that no remote has
// and that aren't its pull request's head, which GitHub keeps however the
// pull request ended (a squash merge leaves the branch's commits on no remote).
const unsavedIn = (listed: Listed, headSha: Option.Option<string>) =>
  Effect.gen(function* () {
    const git = yield* Git;
    const changes = (yield* git.run(["status", "--porcelain"], listed.path)).trim();

    if (changes.length > 0) {
      return Option.some("it has uncommitted changes");
    }

    // A detached checkout holds a pull request's commits, which GitHub keeps.
    if (Option.isNone(listed.branch) || Option.contains(headSha, listed.head)) {
      return Option.none<string>();
    }

    // The pull request's head, when this clone has it, counts as kept too.
    const kept = yield* Effect.filter(Option.toArray(headSha), (sha) =>
      git.run(["cat-file", "-e", `${sha}^{commit}`], listed.path).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
    );

    const unpushed = counted(
      yield* git.run(["rev-list", "--count", "HEAD", "--not", "--remotes", ...kept], listed.path),
    );

    return Option.liftPredicate(`it has ${commits(unpushed)} not pushed`, () => unpushed > 0);
  });

// The worktree, read: its work, and what it holds that nothing else keeps.
const factsOf = (repo: string, listed: Listed) =>
  Effect.gen(function* () {
    const { headSha, work } = yield* workOf(listed);

    return {
      repo,
      path: listed.path,
      branch: listed.branch,
      work,
      unsaved: yield* unsavedIn(listed, headSha),
    } satisfies WorktreeFacts;
  });

export const WorktreesClientLive = (
  services: WorktreeServicesFor,
  repos: ReadonlyArray<LoadedRepo>,
) =>
  Layer.effect(
    WorktreesClient,
    Effect.gen(function* () {
      const exec = yield* Exec;
      const home = yield* Home;
      const fs = yield* FileSystem.FileSystem;

      // `effect` as the persona that runs `repo`.
      const asPersona = <A, E>(
        loaded: LoadedRepo,
        effect: Effect.Effect<A, E, WorktreeServices>,
      ): Effect.Effect<A, CleanupFailed> =>
        Option.match(services(loaded.repo, loaded.persona), {
          onNone: () =>
            Effect.fail(new CleanupFailed({ message: `${loaded.repo} is no longer loaded` })),
          onSome: (built) =>
            built.pipe(
              Effect.mapError(failed),
              Effect.flatMap((context) =>
                effect.pipe(
                  Effect.provideContext(context),
                  Effect.mapError((error) => failed({ message: String(error) })),
                ),
              ),
            ),
        });

      const loadedRepo = (repo: string) => Arr.findFirst(repos, (loaded) => loaded.repo === repo);

      // The worktrees git lists for `loaded` under the home's root for it.
      const listedIn = (loaded: LoadedRepo) =>
        Effect.gen(function* () {
          const repo = yield* Repo;
          const git = yield* Git;
          const root = homePaths(home.root).worktrees(loaded.repo);

          // git prints a worktree's real path, which a symlinked home's isn't.
          const roots = [
            root,
            ...(yield* Effect.option(fs.realPath(root)).pipe(Effect.map(Option.toArray))),
          ].map((each) => `${each}/`);

          const output = yield* git.run(["worktree", "list", "--porcelain"], repo.path);

          return parseWorktreeList(output).filter((listed) =>
            roots.some((each) => listed.path.startsWith(each)),
          );
        });

      const list = Effect.gen(function* () {
        const worktrees: Array<WorktreeFacts> = [];
        const failures: Array<{ repo: string; message: string }> = [];

        for (const loaded of repos) {
          const listing = yield* asPersona(loaded, listedIn(loaded)).pipe(Effect.result);

          if (Result.isFailure(listing)) {
            failures.push({ repo: loaded.repo, message: listing.failure.message });
            continue;
          }

          // Each on its own: one GitHub can't answer for keeps none of the others.
          for (const listed of listing.success) {
            const read = yield* asPersona(loaded, factsOf(loaded.repo, listed)).pipe(Effect.result);

            if (Result.isFailure(read)) {
              failures.push({
                repo: loaded.repo,
                message: `${listed.path}: ${read.failure.message}`,
              });
            } else {
              worktrees.push(read.success);
            }
          }
        }

        return { worktrees, failed: failures } satisfies WorktreeListing;
      });

      const sizeOf = (worktree: WorktreeFacts) =>
        exec.run("du", ["-sk", worktree.path]).pipe(
          Effect.map((result) => kilobytesIn(result.stdout) * 1024),
          Effect.orElseSucceed(() => 0),
        );

      const remove = (worktree: WorktreeFacts) =>
        Option.match(loadedRepo(worktree.repo), {
          onNone: () =>
            Effect.fail(new CleanupFailed({ message: `${worktree.repo} is no longer loaded` })),
          onSome: (loaded) =>
            asPersona(
              loaded,
              Effect.gen(function* () {
                const repo = yield* Repo;
                const git = yield* Git;
                yield* git.run(["worktree", "remove", "--force", worktree.path], repo.path);

                // The local branch goes with its last worktree; one checked
                // out elsewhere stays, which git says by refusing.
                for (const branch of Option.toArray(worktree.branch)) {
                  yield* git.run(["branch", "-D", branch], repo.path).pipe(Effect.ignore);
                }

                yield* git.run(["worktree", "prune"], repo.path).pipe(Effect.ignore);
              }),
            ),
        });

      return WorktreesClient.of({ list, sizeOf, remove });
    }),
  );
