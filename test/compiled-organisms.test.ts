// test/compiled-organisms/ is what the organisms @chernabog/recipes ships
// (packages/recipes/documents/, ADR 25) compile to over the molecules it
// ships, as `recipes compile` writes them in a repo's .chernabog/flows/: a
// test imports one as it would a flow file, and the acceptance sandbox bakes
// them. This test holds the folder to what they compile to; when it fails,
// `bun run gen:organisms` writes it.

import { Molecules } from "@chernabog/sdk";
import { expect } from "bun:test";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import YAML from "yaml";

import { effect } from "./effect-test.ts";

// The package the molecules in packages/recipes/molecules/ are from, at the
// major the organisms name them by.
const RECIPES = {
  kind: "package",
  package: "@chernabog/recipes",
  major: 0,
  // A placeholder, so a release that bumps the package's version leaves the
  // snapshot alone: the plan's hash covers body hashes only, and the recorded
  // version is read just for compileFlow's "moved from X to Y" message.
  version: "0.0.0",
} as const;

const jsonOf = (source: string) => Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source));

// Every organism, compiled: each file by its path in test/compiled-organisms/,
// `<name>.ts` and `molecules/<module>`, in path order.
const compiledOrganisms = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../packages/recipes", import.meta.url));

  const yamlIn = (folder: string) =>
    Effect.map(fs.readDirectory(path.join(root, folder)), (files) =>
      files.filter((file) => file.endsWith(".yaml")).toSorted(Order.String),
    );

  const molecules = yield* Effect.forEach(yield* yamlIn("molecules"), (file) =>
    Effect.map(fs.readFileString(path.join(root, "molecules", file)), (source) => ({
      origin: `molecules/${file}`,
      contents: jsonOf(source),
      scope: RECIPES,
    })),
  );

  const files = new Map<string, string>();

  for (const file of yield* yamlIn("documents")) {
    const document = jsonOf(yield* fs.readFileString(path.join(root, "documents", file)));
    const { flow, modules } = Result.getOrThrow(Molecules.compileFlow({ document, molecules }));

    files.set(file.replace(/\.yaml$/, ".ts"), flow);

    for (const module of modules) {
      files.set(`molecules/${module.module}`, module.source);
    }
  }

  return new Map([...files].toSorted(([one], [other]) => Order.String(one, other)));
});

effect("test/compiled-organisms/ holds what the organisms compile to", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* path.fromFileUrl(new URL("compiled-organisms", import.meta.url));
    const files = yield* compiledOrganisms;
    const writing = yield* Config.option(Config.String("CHERNABOG_WRITE_ORGANISMS"));

    if (Option.isSome(writing)) {
      yield* fs.remove(folder, { recursive: true, force: true });
      yield* fs.makeDirectory(path.join(folder, "molecules"), { recursive: true });

      for (const [file, source] of files) {
        yield* fs.writeFileString(path.join(folder, file), source);
      }
    }

    const written = (yield* fs.readDirectory(folder, { recursive: true })).filter((file) =>
      file.endsWith(".ts"),
    );

    expect(written.toSorted(Order.String)).toEqual([...files.keys()]);

    for (const [file, source] of files) {
      expect(yield* fs.readFileString(path.join(folder, file))).toBe(source);
    }
  }),
);
