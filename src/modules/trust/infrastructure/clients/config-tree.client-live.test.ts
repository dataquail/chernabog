import { BunServices } from "@effect/platform-bun";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effectAtHomeWith } from "../../../../../test/effect-test.ts";
import { Exec, execOk } from "../../../../platform/exec.ts";
import { ConfigTreeClient } from "../../domain/ports/clients/config-tree.client.ts";
import { ConfigTreeClientLive } from "./config-tree.client-live.ts";

const gitIn =
  (path: string) =>
  (...args: ReadonlyArray<string>) =>
    execOk("git", [
      "-C",
      path,
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      ...args,
    ]);

// A repo on main with .chernabog/ committed, and a client over it.
const checkout = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-trust-" });
  const git = gitIn(path);

  yield* git("init", "--quiet", "--initial-branch", "main");
  yield* fs.makeDirectory(`${path}/.chernabog/flows`, { recursive: true });
  yield* fs.writeFileString(`${path}/.chernabog/config.yaml`, "schedule: hourly\n");
  yield* fs.writeFileString(`${path}/.chernabog/flows/implement.ts`, "export {};\n");
  yield* git("add", ".");
  yield* git("commit", "--quiet", "-m", "init");

  return { fs, git, path, client: yield* ConfigTreeClient };
}).pipe(Effect.provide(ConfigTreeClientLive));

// An origin whose default branch is trunk, with another .chernabog/ on
// develop, and a clone of it.
const cloned = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const origin = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-origin-" });
  const path = `${yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-clone-" })}/demo`;
  const git = gitIn(origin);

  yield* git("init", "--quiet", "--initial-branch", "trunk");
  yield* fs.makeDirectory(`${origin}/.chernabog`, { recursive: true });
  yield* fs.writeFileString(`${origin}/.chernabog/config.yaml`, "schedule: hourly\n");
  yield* git("add", ".");
  yield* git("commit", "--quiet", "-m", "trunk");
  yield* git("checkout", "--quiet", "-b", "develop");
  yield* fs.writeFileString(`${origin}/.chernabog/config.yaml`, "schedule: daily\n");
  yield* git("commit", "--quiet", "-am", "develop");
  yield* git("checkout", "--quiet", "trunk");
  yield* execOk("git", ["clone", "--quiet", origin, path]);

  const treeOn = (branch: string) =>
    git("rev-parse", `${branch}:.chernabog`).pipe(Effect.map((tree) => tree.trim()));

  return { git, origin, path, treeOn, client: yield* ConfigTreeClient };
}).pipe(Effect.provide(ConfigTreeClientLive));

// A .chernabog/package.json that reads `lib` from packages/lib in the repo.
const READS_LIB =
  '{ "private": true, "dependencies": { "lib": "1.0.0" }, "chernabog": { "fromRepo": { "lib": "packages/lib" } } }';

// The checkout, with .chernabog/ reading packages/lib from the repo's tree.
const readingLib = Effect.gen(function* () {
  const repo = yield* checkout;
  yield* repo.fs.makeDirectory(`${repo.path}/packages/lib`, { recursive: true });
  yield* repo.fs.writeFileString(`${repo.path}/packages/lib/index.ts`, "export const one = 1;\n");
  yield* repo.fs.writeFileString(`${repo.path}/.chernabog/package.json`, READS_LIB);
  yield* repo.git("add", ".");
  yield* repo.git("commit", "--quiet", "-m", "read lib from the repo");

  return repo;
});

// git runs for real.
const effect = effectAtHomeWith(Exec.layer.pipe(Layer.provide(BunServices.layer)));

describe("ConfigTreeClientLive", () => {
  effect(
    "reads the tree of .chernabog/ on the default branch, and lists every file the first time",
    () =>
      Effect.gen(function* () {
        const { client, path } = yield* checkout;
        const tree = yield* client.treeOf(path);

        expect(tree).toMatch(/^[0-9a-f]{40}$/);
        expect(yield* client.changesSince(path, Option.none(), tree)).toBe(
          "first trust; .chernabog/ holds:\n  config.yaml\n  flows/implement.ts",
        );
      }),
  );

  effect("shows what changed since the tree trusted before, or that nothing did", () =>
    Effect.gen(function* () {
      const { client, fs, git, path } = yield* checkout;
      const before = yield* client.treeOf(path);
      yield* fs.writeFileString(`${path}/.chernabog/config.yaml`, "schedule: daily\n");
      yield* git("commit", "--quiet", "-am", "change");
      const after = yield* client.treeOf(path);

      expect(yield* client.changesSince(path, Option.some(before), after)).toContain(
        "-schedule: hourly\n+schedule: daily",
      );
      expect(yield* client.changesSince(path, Option.some(after), after)).toBe("no changes");
    }),
  );

  effect("reads the same tree as git has it, without a remote to fetch from", () =>
    Effect.gen(function* () {
      const { client, path } = yield* checkout;

      expect(yield* client.localTreeOf(path)).toBe(yield* client.treeOf(path));
    }),
  );

  effect("reads the branch GitHub names its default, whatever the checkout has out", () =>
    Effect.gen(function* () {
      const { client, path, treeOn } = yield* cloned;
      yield* gitIn(path)("checkout", "--quiet", "develop");

      expect(yield* client.treeOf(path)).toBe(yield* treeOn("trunk"));
    }),
  );

  effect("follows a change of default branch on the remote, without re-enrolling", () =>
    Effect.gen(function* () {
      const { client, git, path, treeOn } = yield* cloned;
      yield* client.treeOf(path);
      yield* git("symbolic-ref", "HEAD", "refs/heads/develop");

      expect(yield* client.treeOf(path)).toBe(yield* treeOn("develop"));
      // What the snapshot asked of the remote is what a read without it finds.
      expect(yield* client.localTreeOf(path)).toBe(yield* treeOn("develop"));
    }),
  );

  effect("fails saying what to do when the default branch has no .chernabog/", () =>
    Effect.gen(function* () {
      const { client, git, path } = yield* checkout;
      yield* git("checkout", "--quiet", "--orphan", "bare");
      yield* git("rm", "-rq", "--cached", ".");
      yield* git("branch", "-D", "main");
      yield* git("commit", "--quiet", "--allow-empty", "-m", "empty");
      yield* git("branch", "-m", "main");
      const refused = yield* Effect.flip(client.treeOf(path));

      expect(refused.message).toBe(
        `${path}: no .chernabog/ on main, GitHub's default branch; run chernabog init and merge it first`,
      );
    }),
  );

  effect("covers the packages .chernabog/ reads from the repo's own tree, and only those", () =>
    Effect.gen(function* () {
      const { client, fs, git, path } = yield* readingLib;
      const before = yield* client.treeOf(path);

      expect(before).not.toBe(
        yield* git("rev-parse", "main:.chernabog").pipe(Effect.map((t) => t.trim())),
      );

      yield* fs.writeFileString(`${path}/README.md`, "unrelated\n");
      yield* git("add", ".");
      yield* git("commit", "--quiet", "-m", "unrelated");

      expect(yield* client.treeOf(path)).toBe(before);

      yield* fs.writeFileString(`${path}/packages/lib/index.ts`, "export const one = 2;\n");
      yield* git("commit", "--quiet", "-am", "change lib");
      const after = yield* client.treeOf(path);

      expect(after).not.toBe(before);
      expect(yield* client.changesSince(path, Option.some(before), after)).toContain(
        "-export const one = 1;\n+export const one = 2;",
      );
    }),
  );

  effect(
    "shows a repo's first move to its own packages as what changed, not every file moved",
    () =>
      Effect.gen(function* () {
        const { client, fs, git, path } = yield* checkout;
        const before = yield* client.treeOf(path);
        yield* fs.makeDirectory(`${path}/packages/lib`, { recursive: true });
        yield* fs.writeFileString(`${path}/packages/lib/index.ts`, "export const one = 1;\n");
        yield* fs.writeFileString(`${path}/.chernabog/package.json`, READS_LIB);
        yield* git("add", ".");
        yield* git("commit", "--quiet", "-m", "read lib from the repo");

        const changes = yield* client.changesSince(
          path,
          Option.some(before),
          yield* client.treeOf(path),
        );

        expect(changes).toContain("packages/lib/index.ts");
        expect(changes).toContain(".chernabog/package.json");
        expect(changes).not.toContain("config.yaml");
      }),
  );

  effect("refuses a package read from outside the repo", () =>
    Effect.gen(function* () {
      const { client, fs, git, path } = yield* checkout;
      yield* fs.writeFileString(
        `${path}/.chernabog/package.json`,
        '{ "dependencies": { "lib": "1.0.0" }, "chernabog": { "fromRepo": { "lib": "../elsewhere" } } }',
      );
      yield* git("add", ".");
      yield* git("commit", "--quiet", "-m", "outside");
      const refused = yield* Effect.flip(client.treeOf(path));

      expect(refused.message).toContain("../elsewhere isn't a path inside the repo");
    }),
  );

  effect("tells the commit a tree was read at, and none for a tree the branch doesn't hold", () =>
    Effect.gen(function* () {
      const { client, git, path } = yield* readingLib;
      const tree = yield* client.treeOf(path);
      const head = (yield* git("rev-parse", "HEAD")).trim();

      expect(yield* client.commitOf(path, tree)).toEqual(Option.some(head));
      expect(yield* client.commitOf(path, "0".repeat(40))).toEqual(Option.none());
    }),
  );

  effect("lists the commits and paths since a trusted commit, and the packages it read", () =>
    Effect.gen(function* () {
      const { client, fs, git, path } = yield* readingLib;
      const trusted = (yield* git("rev-parse", "HEAD")).trim();
      yield* fs.writeFileString(`${path}/packages/lib/index.ts`, "export const one = 2;\n");
      yield* git("commit", "--quiet", "-am", "change lib");
      const second = (yield* git("rev-parse", "HEAD")).trim();
      const tree = yield* client.treeOf(path);

      expect(yield* client.historySince(path, trusted, tree)).toEqual({
        commits: [second],
        changedPaths: ["packages/lib/index.ts"],
        packagePaths: ["packages/lib"],
      });
    }),
  );

  effect("is unavailable when the branch moved past the tree or history was rewritten", () =>
    Effect.gen(function* () {
      const { client, fs, git, path } = yield* readingLib;
      const trusted = (yield* git("rev-parse", "HEAD")).trim();
      const tree = yield* client.treeOf(path);
      yield* fs.writeFileString(`${path}/packages/lib/index.ts`, "export const one = 3;\n");
      yield* git("commit", "--quiet", "-am", "moves on");

      const moved = yield* Effect.flip(client.historySince(path, trusted, tree));
      expect(moved._tag).toBe("ConfigTreeUnavailable");

      const unrelated = yield* Effect.flip(
        client.historySince(path, "1".repeat(40), yield* client.treeOf(path)),
      );

      expect(unrelated._tag).toBe("ConfigTreeUnavailable");
    }),
  );
});
