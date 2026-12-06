// The organisms in packages/recipes/documents/ (ADR 25), compiled over the
// molecules @chernabog/recipes ships in packages/recipes/molecules/, as a
// repo's .chernabog/ holds them, and loaded as ordinary flow files, for the
// tests that run each over its recipe's scenarios.

import { type Compose, type Flow, Molecules } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import YAML from "yaml";

// The package the molecules in packages/recipes/molecules/ are from, at the
// major the organisms name them by.
const RECIPES = {
  kind: "package",
  package: "@chernabog/recipes",
  major: 0,
  version: "0.8.0",
} as const;

const jsonOf = (source: string) => Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source));

// The organism `name` from packages/recipes/documents/, compiled over every
// molecule the package holds, written as a repo's .chernabog/ would hold it,
// and loaded.
export const organism = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* path.fromFileUrl(new URL("../packages/recipes", import.meta.url));
    const files = yield* fs.readDirectory(path.join(root, "molecules"));

    const molecules = yield* Effect.forEach(
      files.filter((file) => file.endsWith(".yaml")).toSorted(),
      (file) =>
        Effect.map(fs.readFileString(path.join(root, "molecules", file)), (source) => ({
          origin: `molecules/${file}`,
          contents: jsonOf(source),
          scope: RECIPES,
        })),
    );

    const document = yield* fs.readFileString(path.join(root, "documents", `${name}.yaml`));

    const { flow, modules } = Result.getOrThrow(
      Molecules.compileFlow({ document: jsonOf(document), molecules }),
    );

    const cache = yield* path.fromFileUrl(new URL("../node_modules/.cache", import.meta.url));

    yield* fs.makeDirectory(cache, { recursive: true });

    const directory = yield* fs.makeTempDirectoryScoped({ directory: cache, prefix: "organism-" });
    const placed = path.join(directory, "flows", "molecules");

    yield* fs.makeDirectory(placed, { recursive: true });

    for (const module of modules) {
      yield* fs.writeFileString(path.join(placed, module.module), module.source);
    }

    const file = path.join(directory, "flows", `${name}.ts`);

    yield* fs.writeFileString(file, flow);

    return yield* Effect.promise(
      (): Promise<{ readonly default: Flow; readonly plan: Compose.FlowPlan }> => import(file),
    );
  });

// The organism `name`'s flow, for a test that ran its recipe's.
export const organismFlow = (name: string) =>
  Effect.map(organism(name), (loaded) => loaded.default);
