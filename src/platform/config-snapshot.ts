// Flows, steps and prompts are read from the config branch, never from the
// branch or worktree under work, so a pull request can't rewrite the reviewer
// that reviews it. The config branch is GitHub's default branch, asked of the
// remote on every snapshot, so every machine reads the same one and a change
// of default on GitHub carries them all along; no setting names it (ADR 0005).
// The config branch's .chernabog/ tree is extracted once per tree
// hash under the Chernabog home, outside the repo, with its own dependencies
// installed: imports resolve from what the trusted tree declares, never from
// whatever the checkout last installed. The SDK is one of those dependencies,
// so each snapshot runs the blocks its own tree pins. A run records the tree
// it started from and resumes against that snapshot, whatever the config
// branch has since.

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import { ConfigError } from "./config-error.ts";
import { Exec, execOk } from "./exec.ts";
import {
  checkCompatibility,
  checkInstalled,
  decodeManifest,
  installFlowDependencies,
  type RepoPackage,
  repoPackages,
  useRepoPackages,
} from "./flow-deps.ts";
import { Home, homePaths } from "./home.ts";

export type Snapshot = { readonly tree: string; readonly configDir: string };

const git = (path: string, args: ReadonlyArray<string>) =>
  execOk("git", ["-C", path, ...args]).pipe(Effect.map((output) => output.trim()));

const DEFAULT_REF = /^ref: refs\/heads\/(\S+)\s+HEAD$/m;

// The remote's default branch as the checkout last recorded it (origin/HEAD),
// without asking the remote; main when it recorded none.
export const knownDefaultBranch = (path: string) =>
  Effect.gen(function* () {
    const result = yield* (yield* Exec).run("git", [
      "-C",
      path,
      "symbolic-ref",
      "--quiet",
      "--short",
      "refs/remotes/origin/HEAD",
    ]);

    if (result.exitCode !== 0) {
      return "main";
    }

    return result.stdout.trim().replace(/^origin\//, "");
  });

// The config branch: GitHub's default branch, asked of the remote and recorded
// as the checkout's origin/HEAD. `fetch: false`, or a remote that can't be
// reached, reads what was last recorded instead.
export const configBranch = (path: string, fetch = true) =>
  Effect.gen(function* () {
    if (fetch) {
      const listed = yield* (yield* Exec).run("git", [
        "-C",
        path,
        "ls-remote",
        "--symref",
        "origin",
        "HEAD",
      ]);

      const found = Option.fromNullishOr(DEFAULT_REF.exec(listed.stdout));

      if (listed.exitCode === 0 && Option.isSome(found)) {
        const branch = found.value[1];
        yield* git(path, [
          "symbolic-ref",
          "refs/remotes/origin/HEAD",
          `refs/remotes/origin/${branch}`,
        ]).pipe(Effect.ignore);

        return branch;
      }
    }

    return yield* knownDefaultBranch(path);
  });

// The packages .chernabog/package.json at `ref` reads from the repo's own
// tree (`chernabog.fromRepo`); none without that file or that key.
export const repoPackagesAt = (path: string, ref: string) =>
  Effect.gen(function* () {
    const shown = yield* (yield* Exec).run("git", [
      "-C",
      path,
      "show",
      `${ref}:.chernabog/package.json`,
    ]);

    if (shown.exitCode !== 0) {
      return [];
    }

    return yield* repoPackages(yield* decodeManifest(shown.stdout));
  });

// A tree holding `.chernabog/` and each of `packages` at their paths, as
// `ref` has them, written to the checkout's objects. git names it by its
// content, so the same content is always the same tree.
const withRepoPackages = (
  path: string,
  ref: string,
  tree: string,
  packages: ReadonlyArray<RepoPackage>,
) =>
  execOk("sh", [
    "-c",
    [
      "set -e",
      "index=$(mktemp -d); trap 'rm -rf \"$index\"' EXIT",
      'export GIT_INDEX_FILE="$index/index"',
      'repo="$1"; shift',
      'while [ $# -gt 0 ]; do git -C "$repo" read-tree --prefix="$1/" "$2"; shift 2; done',
      'git -C "$repo" write-tree',
    ].join("\n"),
    "sh",
    path,
    ".chernabog",
    tree,
    ...packages.flatMap((each) => [each.path, `${ref}:${each.path}`]),
  ]).pipe(Effect.map((output) => output.trim()));

// Whether `tree` is one withRepoPackages made, with .chernabog/ inside it,
// rather than the tree of .chernabog/ itself.
export const holdsRepoPackages = (path: string, tree: string) =>
  Effect.gen(function* () {
    const result = yield* (yield* Exec).run("git", [
      "-C",
      path,
      "cat-file",
      "-e",
      `${tree}:.chernabog`,
    ]);

    return result.exitCode === 0;
  });

// `tree` laid out as withRepoPackages lays one out: itself when it holds
// .chernabog/, else a tree with it as .chernabog/. So a diff between a tree
// trusted before a repo read packages from its own tree, and one after,
// shows only what changed.
export const inRepoLayout = (path: string, tree: string) =>
  Effect.flatMap(holdsRepoPackages(path, tree), (holds) => {
    if (holds) {
      return Effect.succeed(tree);
    }

    return execOk("sh", [
      "-c",
      'printf \'040000 tree %s\\t.chernabog\\n\' "$2" | git -C "$1" mktree',
      "sh",
      path,
      tree,
    ]).pipe(Effect.map((output) => output.trim()));
  });

// What `trust` approves, from the config branch: the tree hash of .chernabog/,
// or, when it reads packages from the repo's own tree (`chernabog.fromRepo`),
// of a tree holding .chernabog/ and those packages, so a change to one of
// them is a change to approve. `fetch: false` reads what the checkout already
// has, without asking the remote.
export const configHead = (path: string, fetch = true) =>
  Effect.gen(function* () {
    const branch = yield* configBranch(path, fetch);

    if (fetch) {
      yield* git(path, ["fetch", "--quiet", "origin", branch]).pipe(Effect.ignore);
    }

    const exec = yield* Exec;

    for (const ref of [`origin/${branch}`, branch]) {
      const result = yield* exec.run("git", [
        "-C",
        path,
        "rev-parse",
        "--verify",
        "--quiet",
        `${ref}:.chernabog`,
      ]);

      if (result.exitCode === 0) {
        const tree = result.stdout.trim();
        const packages = yield* repoPackagesAt(path, ref);

        if (packages.length === 0) {
          return { ref, tree };
        }

        return { ref, tree: yield* withRepoPackages(path, ref, tree, packages) };
      }
    }

    return yield* new ConfigError({
      message: `${path}: no .chernabog/ on ${branch}, GitHub's default branch; run chernabog init and merge it first`,
    });
  });

export const configTree = (path: string, fetch = true) =>
  Effect.map(configHead(path, fetch), (head) => head.tree);

// Where a tree is extracted to: a tree with the repo's packages holds
// .chernabog/ itself, and .chernabog/'s own tree goes inside it.
const extractionDir = (staging: string, holdsPackages: boolean) => {
  if (holdsPackages) {
    return staging;
  }

  return `${staging}/.chernabog`;
};

// The snapshot of the .chernabog/ tree `tree` from the checkout at `path`,
// extracted and installed the first time it's asked for. A run resumes against
// the tree it started from by this, after the config branch has moved on.
export const snapshotTree = (path: string, tree: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const snapshots = homePaths((yield* Home).root).snapshots;
    const root = `${snapshots}/${tree}`;
    const configDir = `${root}/.chernabog`;

    if (!(yield* fs.exists(configDir))) {
      // Extracted and installed beside it first, so a half-made snapshot is never read.
      yield* fs.makeDirectory(snapshots, { recursive: true });

      const staging = yield* fs.makeTempDirectory({
        directory: snapshots,
        prefix: `${tree}.partial-`,
      });

      yield* Effect.gen(function* () {
        const holds = yield* holdsRepoPackages(path, tree);
        const extractTo = extractionDir(staging, holds);
        yield* fs.makeDirectory(`${staging}/.chernabog`);
        yield* execOk("sh", [
          "-c",
          'git -C "$1" archive "$2" | tar -x -C "$3"',
          "sh",
          path,
          tree,
          extractTo,
        ]);

        const staged = `${staging}/.chernabog`;
        // Before installing, so a repo this binary can't run says so instead of failing the install.
        yield* checkCompatibility(staged);
        yield* installFlowDependencies(staged);

        const packages = yield* repoPackages(
          yield* decodeManifest(yield* fs.readFileString(`${staged}/package.json`)),
        );

        if (packages.length > 0 && !holds) {
          return yield* new ConfigError({
            message: `${path}: .chernabog/ reads ${packages.map((each) => each.name).join(", ")} from the repo's own tree (chernabog.fromRepo), but tree ${tree} holds only .chernabog/; this chernabog can't run it`,
          });
        }

        yield* useRepoPackages(staging, staged, packages);
        // Once installed: the SDK and the packages its flows import from, as the lockfile pins them.
        yield* checkInstalled(staged);
      }).pipe(
        Effect.onError(() => Effect.ignore(fs.remove(staging, { recursive: true, force: true }))),
      );

      // Another process may have made the same snapshot meanwhile; either copy will do.
      yield* fs.rename(staging, root).pipe(
        Effect.catchTag("PlatformError", (error) =>
          Effect.flatMap(fs.exists(configDir), (made) => {
            if (made) {
              return fs.remove(staging, { recursive: true, force: true });
            }

            return Effect.fail(error);
          }),
        ),
      );
    }

    // Marked as used, so the sweep of snapshots (#926) keeps one in use.
    const now = new Date();
    yield* fs.utimes(root, now, now).pipe(Effect.ignore);

    return { tree, configDir } satisfies Snapshot;
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      Effect.fail(new ConfigError({ message: `${path}: ${error.message}` })),
    ),
  );

// The snapshot of .chernabog/ as the config branch has it now.
export const snapshotConfig = (path: string, fetch = true) =>
  Effect.flatMap(configTree(path, fetch), (tree) => snapshotTree(path, tree));
