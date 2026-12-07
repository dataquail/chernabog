import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

import { ChernabogDirClient } from "../domain/ports/clients/chernabog-dir.client.ts";
import { RecipePackagesClient } from "../domain/ports/clients/recipe-packages.client.ts";
import { RecipeFilesFailed } from "../domain/recipe/recipe.errors.ts";
import { RecipeRootOps } from "../domain/recipe/recipe.root-ops.ts";
import {
  copiedOf,
  type CopiedRecord,
  decodeRepoManifest,
  withCopied,
} from "../domain/recipe/repo-manifest.value-object.ts";
import { type AddRecipesPayload, RecipesAdded } from "./add-recipes.command.ts";

const MANIFEST = ".chernabog/package.json";

export const addRecipesHandler = Effect.fn("addRecipesHandler")(
  function* (cmd: AddRecipesPayload) {
    const { names, root } = cmd;
    const dir = yield* ChernabogDirClient;
    const packages = yield* RecipePackagesClient;

    if (names.length === 0) {
      return RecipesAdded.make({ files: [] });
    }

    yield* packages.restore(root);

    const recipes = yield* Effect.fromResult(
      RecipeRootOps.allNamed(yield* packages.installed(root), names),
    );

    const manifest = Option.getOrElse(yield* dir.read(root, MANIFEST), () => "{}\n");
    const copied = copiedOf(yield* Effect.fromResult(decodeRepoManifest(manifest)));

    const files: Array<(typeof RecipesAdded.Type.files)[number]> = [];
    const records: Record<string, Option.Option<CopiedRecord>> = {};

    for (const recipe of recipes) {
      const ref = RecipeRootOps.refOf(recipe);
      const runsFrom = `.chernabog/${RecipeRootOps.runsFrom(recipe)}`;

      // A flow file the repo has is its own: the organism isn't copied
      // beside it, neither its document, which would compile over it, nor
      // anything else of it, so nothing says the repo copied it.
      const hasOwnFlow =
        RecipeRootOps.isDocument(recipe) &&
        Option.isSome(yield* dir.read(root, runsFrom)) &&
        Option.isNone(yield* dir.read(root, `.chernabog/${RecipeRootOps.flowFileOf(recipe)}`));

      if (hasOwnFlow) {
        files.push({ file: runsFrom, recipe: ref, version: recipe.version, outcome: "kept" });

        continue;
      }

      // The flow its document compiles to is generated from now on: a record
      // of it as a copy, such as the TypeScript recipe it replaces, goes.
      for (const compiled of Option.toArray(RecipeRootOps.compiledFlowOf(recipe.flow)).filter(
        (file) => Record.has(copied, file),
      )) {
        records[compiled] = Option.none();
      }

      for (const file of RecipeRootOps.filesOf(recipe)) {
        const path = `.chernabog/${file}`;
        const isFlow = file === RecipeRootOps.flowFileOf(recipe);

        if (Option.isSome(yield* dir.read(root, path))) {
          if (isFlow) {
            files.push({ file: path, recipe: ref, version: recipe.version, outcome: "kept" });
          }

          continue;
        }

        const text = yield* Effect.fromOption(
          yield* packages.file(root, recipe.package, file),
        ).pipe(
          Effect.mapError(
            () =>
              new RecipeFilesFailed({
                message: `${recipe.package}@${recipe.version} names ${file} for ${recipe.name}, and hasn't it`,
              }),
          ),
        );

        yield* dir.write(root, path, text);
        records[file] = Option.some({
          from: `${recipe.package}/${recipe.name}`,
          version: recipe.version,
        });
        files.push({ file: path, recipe: ref, version: recipe.version, outcome: "wrote" });
      }
    }

    if (Object.keys(records).length > 0) {
      yield* dir.write(root, MANIFEST, yield* Effect.fromResult(withCopied(manifest, records)));
    }

    return RecipesAdded.make({ files });
  },
  withUnitOfWork,
  // Its stores are files on this machine: they have no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);
