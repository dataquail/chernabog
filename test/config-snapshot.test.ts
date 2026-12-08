import { BunServices } from "@effect/platform-bun";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { configTree, snapshotTree } from "../src/platform/config-snapshot.ts";
import { Exec, execOk } from "../src/platform/exec.ts";
import { BUNDLED_CORE } from "../src/platform/flow-deps.ts";
import { bunExecutable } from "../src/platform/self.ts";
import { effectAtHomeWith } from "./effect-test.ts";

const effect = effectAtHomeWith(Exec.layer.pipe(Layer.provide(BunServices.layer)));

const SDK = "@chernabog/sdk";

// A stand-in for the SDK at `version`, saying where it was read from.
const sdkAt = (dir: string, version: string, from: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(
      `${dir}/package.json`,
      `{ "name": "${SDK}", "version": "${version}", "type": "module", "main": "index.js", "peerDependencies": { "@chernabog/core": "^${BUNDLED_CORE}" } }`,
    );
    yield* fs.writeFileString(`${dir}/index.js`, `export const from = "${from}";\n`);
  });

// .chernabog/package.json, installing the SDK from a copy vendored beside it
// and, with `fromRepo`, reading it from packages/sdk instead.
const manifest = (fromRepo: boolean) => {
  const installs = `"dependencies": { "${SDK}": "file:./vendor/sdk" }`;

  if (fromRepo) {
    return `{ ${installs}, "chernabog": { "fromRepo": { "${SDK}": "packages/sdk" } } }`;
  }

  return `{ ${installs} }`;
};

// A repo on main whose .chernabog/ installs the SDK from a lockfile (a copy
// vendored beside it, so no registry is needed) and, with `fromRepo`, reads
// it from packages/sdk instead.
const repoWith = (fromRepo: boolean) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-snapshot-" });

    const git = (...args: ReadonlyArray<string>) =>
      execOk("git", ["-C", path, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);

    yield* git("init", "--quiet", "--initial-branch", "main");

    yield* sdkAt(`${path}/.chernabog/vendor/sdk`, "0.0.1", "lockfile");
    yield* sdkAt(`${path}/packages/sdk`, "0.0.2", "repo");
    yield* fs.writeFileString(`${path}/.chernabog/package.json`, manifest(fromRepo));
    yield* execOk(bunExecutable(), ["install", "--silent"], { cwd: `${path}/.chernabog` });
    yield* fs.writeFileString(`${path}/.gitignore`, "node_modules/\n");
    yield* git("add", ".");
    yield* git("commit", "--quiet", "-m", "init");

    return { fs, git, path };
  });

describe("a snapshot of .chernabog/", () => {
  effect("reads a package named in fromRepo from the repo's tree, not the lockfile's", () =>
    Effect.gen(function* () {
      const { fs, path } = yield* repoWith(true);
      const { configDir } = yield* snapshotTree(path, yield* configTree(path, false));
      const sdk = `${configDir}/node_modules/${SDK}`;

      expect(yield* fs.readFileString(`${sdk}/index.js`)).toContain('"repo"');
      expect(yield* fs.readFileString(`${sdk}/package.json`)).toContain('"version": "0.0.2"');
    }),
  );

  effect("trusts and snapshots .chernabog/'s own tree without fromRepo, as before", () =>
    Effect.gen(function* () {
      const { git, path } = yield* repoWith(false);

      expect(yield* configTree(path, false)).toBe(
        (yield* git("rev-parse", "main:.chernabog")).trim(),
      );
    }),
  );

  effect("refuses a tree of .chernabog/ alone when it reads packages from the repo", () =>
    Effect.gen(function* () {
      const { git, path } = yield* repoWith(true);
      const bare = (yield* git("rev-parse", "main:.chernabog")).trim();
      const refused = yield* Effect.flip(snapshotTree(path, bare));

      expect(refused.message).toContain("holds only .chernabog/");
    }),
  );
});
