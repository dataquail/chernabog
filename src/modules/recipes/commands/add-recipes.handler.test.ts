import { PassThroughUnitOfWork } from "@effect-server-utils/unit-of-work/testing";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import { effect } from "../../../../test/effect-test.ts";
import { manifestOf, manifestWith, recipeRepo } from "../../../../test/recipe-repo.ts";
import { addRecipesHandler } from "./add-recipes.handler.ts";

describe("addRecipesHandler", () => {
  const repo = recipeRepo({
    ".chernabog/package.json": manifestWith({
      "@chernabog/recipes": "0.1.0",
      "@acme/recipes": "1.0.0",
    }),
    ".chernabog/flows/review.ts": "ours\n",
  });

  effect(
    "copies each recipe's files from its package, keeping the repo's own flow and a prompt already there, and records each version",
    () =>
      Effect.gen(function* () {
        const added = yield* addRecipesHandler({
          root: "/repo",
          names: ["review", "re-review", "@acme/recipes/deploy"],
        });

        expect(
          added.files.map((file) => [file.outcome, file.file, file.recipe, file.version]),
        ).toEqual([
          ["kept", ".chernabog/flows/review.ts", "review", "0.1.0"],
          ["wrote", ".chernabog/prompts/review.md", "review", "0.1.0"],
          ["wrote", ".chernabog/flows/re-review.ts", "re-review", "0.1.0"],
          ["wrote", ".chernabog/flows/deploy.ts", "@acme/recipes/deploy", "1.0.0"],
        ]);
        expect(repo.stored["/repo/.chernabog/flows/review.ts"]).toBe("ours\n");
        expect(repo.stored["/repo/.chernabog/flows/deploy.ts"]).toBe("deploy\n");
        expect(manifestOf(repo.stored).chernabog).toEqual({
          copied: {
            "flows/deploy.ts": { from: "@acme/recipes/deploy", version: "1.0.0" },
            "flows/re-review.ts": { from: "@chernabog/recipes/re-review", version: "0.1.0" },
            "prompts/review.md": { from: "@chernabog/recipes/review", version: "0.1.0" },
          },
        });
      }).pipe(Effect.provide([repo.layer, PassThroughUnitOfWork])),
  );

  const owning = recipeRepo({
    ".chernabog/package.json": manifestWith({ "@acme/recipes": "1.0.0" }),
    ".chernabog/flows/tuned.ts": "ours\n",
  });

  effect(
    "keeps the repo's own flow over an organism's, copying no document to compile over it",
    () =>
      Effect.gen(function* () {
        const added = yield* addRecipesHandler({ root: "/repo", names: ["@acme/recipes/tuned"] });

        expect(added.files.map((file) => [file.outcome, file.file])).toEqual([
          ["kept", ".chernabog/flows/tuned.ts"],
        ]);
        expect(owning.stored["/repo/.chernabog/documents/tuned.yaml"]).toBeUndefined();
        expect(owning.stored["/repo/.chernabog/flows/tuned.ts"]).toBe("ours\n");
      }).pipe(Effect.provide([owning.layer, PassThroughUnitOfWork])),
  );

  const renamed = recipeRepo({
    ".chernabog/package.json": manifestWith({ "@acme/organisms": "1.0.0" }),
    ".chernabog/flows/acme-tuned.ts": "ours\n",
  });

  effect(
    "keeps the repo's own flow of the name an organism's document compiles to, whatever the recipe's name, and copies nothing of it",
    () =>
      Effect.gen(function* () {
        const added = yield* addRecipesHandler({ root: "/repo", names: ["@acme/organisms/tuned"] });

        expect(added.files.map((file) => [file.outcome, file.file])).toEqual([
          ["kept", ".chernabog/flows/acme-tuned.ts"],
        ]);
        expect(renamed.stored["/repo/.chernabog/documents/acme-tuned.yaml"]).toBeUndefined();
        expect(renamed.stored["/repo/.chernabog/prompts/acme-tuned.md"]).toBeUndefined();
        expect(renamed.stored["/repo/.chernabog/package.json"]).not.toContain("copied");
        expect(renamed.stored["/repo/.chernabog/flows/acme-tuned.ts"]).toBe("ours\n");
      }).pipe(Effect.provide([renamed.layer, PassThroughUnitOfWork])),
  );

  const fresh = recipeRepo({});

  effect(
    "refuses a name that isn't a recipe, or is from a package that isn't installed, writing nothing",
    () =>
      Effect.gen(function* () {
        const before = { ...fresh.stored };

        const unknown = yield* Effect.flip(
          addRecipesHandler({ root: "/repo", names: ["implement", "ship"] }),
        );

        const missing = yield* Effect.flip(
          addRecipesHandler({ root: "/repo", names: ["@globex/recipes/ship"] }),
        );

        expect(unknown._tag).toBe("UnknownRecipe");
        expect(missing.message).toContain("@globex/recipes isn't installed in .chernabog/");
        expect(fresh.stored).toEqual(before);
      }).pipe(Effect.provide([fresh.layer, PassThroughUnitOfWork])),
  );
});
