import { PassThroughUnitOfWork } from "@effect-server-utils/unit-of-work/testing";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { effect } from "../../../../test/effect-test.ts";
import { jsonText, manifestOf, recipeRepo } from "../../../../test/recipe-repo.ts";
import { addRecipesHandler } from "./add-recipes.handler.ts";
import { updateRecipesHandler } from "./update-recipes.handler.ts";

const copied = (version: string) => ({ from: "@chernabog/recipes", version });

const manifest = jsonText({
  devDependencies: { "@chernabog/sdk": "0.6.0", "@chernabog/recipes": "0.1.0" },
  chernabog: {
    copied: {
      "flows/implement.ts": { ...copied("0.1.0"), from: "@chernabog/recipes/implement" },
      "flows/review.ts": { ...copied("0.1.0"), from: "@chernabog/recipes/review" },
      "prompts/review.md": { ...copied("0.1.0"), from: "@chernabog/recipes/review" },
    },
  },
});

describe("updateRecipesHandler", () => {
  const repo = recipeRepo({
    ".chernabog/package.json": manifest,
    // Edited here, on a line upstream didn't touch.
    ".chernabog/flows/implement.ts": "implement\nconcurrency 3\n",
    // Unedited since 0.1.0.
    ".chernabog/flows/review.ts": "review\n",
    ".chernabog/prompts/review.md": "review prompt\n",
    // Copied before versions were recorded, and edited.
    ".chernabog/flows/re-review.ts": "re-review, ours\n",
  });

  effect(
    "moves the package to the newest version for the repo's SDK, replaces unedited files, merges edited ones and adopts unrecorded ones",
    () =>
      Effect.gen(function* () {
        const updated = yield* updateRecipesHandler({
          root: "/repo",
          names: [],
          unrecorded: "adopt",
        });

        expect(updated.packages).toEqual([
          { name: "@chernabog/recipes", from: "0.1.0", to: "0.2.0" },
        ]);
        expect(updated.changes.map((change) => [change.file, change.change, change.to])).toEqual([
          [".chernabog/flows/implement.ts", "conflicted", "0.2.0"],
          [".chernabog/prompts/implement.md", "written", "0.2.0"],
          [".chernabog/flows/review.ts", "updated", "0.2.0"],
          [".chernabog/flows/re-review.ts", "adopted", "0.2.0"],
        ]);
        expect(repo.stored["/repo/.chernabog/flows/review.ts"]).toBe("review\nupstream fix\n");
        expect(repo.stored["/repo/.chernabog/flows/re-review.ts"]).toBe("re-review, ours\n");

        const records = manifestOf(repo.stored);
        expect(records.devDependencies?.["@chernabog/recipes"]).toBe("0.2.0");
        expect(records.chernabog?.copied?.["flows/re-review.ts"]).toEqual({
          from: "@chernabog/recipes/re-review",
          version: "0.2.0",
        });
        expect(records.chernabog?.copied?.["prompts/review.md"]?.version).toBe("0.2.0");

        const again = yield* updateRecipesHandler({
          root: "/repo",
          names: [],
          unrecorded: "adopt",
        });

        expect(again.packages).toEqual([]);
        expect(again.changes).toEqual([]);
      }).pipe(Effect.provide([repo.layer, PassThroughUnitOfWork])),
  );

  // A TypeScript recipe's flow the repo copied, from a recipe that is an
  // organism now: said, and kept as it is, rather than skipped unseen.
  const outgrown = recipeRepo({
    ".chernabog/package.json": jsonText({
      devDependencies: { "@chernabog/sdk": "0.6.0", "@acme/organisms": "1.0.0" },
      chernabog: {
        copied: { "flows/tuned.ts": { from: "@acme/organisms/tuned", version: "0.9.0" } },
      },
    }),
    ".chernabog/flows/tuned.ts": "ours\n",
  });

  effect("says a copy its recipe no longer ships is the repo's own, and keeps it", () =>
    Effect.gen(function* () {
      const updated = yield* updateRecipesHandler({
        root: "/repo",
        names: [],
        unrecorded: "adopt",
      });

      expect(updated.changes.map((change) => [change.file, change.change, change.from])).toEqual([
        [".chernabog/flows/tuned.ts", "outgrown", Option.some("0.9.0")],
      ]);
      expect(outgrown.stored["/repo/.chernabog/flows/tuned.ts"]).toBe("ours\n");
    }).pipe(Effect.provide([outgrown.layer, PassThroughUnitOfWork])),
  );

  // The same copy, under the name its organism's document compiles to.
  const replaced = recipeRepo({
    ".chernabog/package.json": jsonText({
      devDependencies: { "@chernabog/sdk": "0.6.0", "@acme/organisms": "1.0.0" },
      chernabog: {
        copied: { "flows/acme-tuned.ts": { from: "@acme/organisms/tuned", version: "0.9.0" } },
      },
    }),
    ".chernabog/flows/acme-tuned.ts": "ours\n",
  });

  effect(
    "is up to date once the person follows the outgrown advice and the document compiles in its place",
    () =>
      Effect.gen(function* () {
        const before = yield* updateRecipesHandler({
          root: "/repo",
          names: [],
          unrecorded: "adopt",
        });

        expect(before.changes.map((change) => [change.file, change.change])).toEqual([
          [".chernabog/flows/acme-tuned.ts", "outgrown"],
        ]);

        // Delete it, add the recipe again, and compile its document, which
        // writes the flow file the copy was.
        delete replaced.stored["/repo/.chernabog/flows/acme-tuned.ts"];
        yield* addRecipesHandler({ root: "/repo", names: ["@acme/organisms/tuned"] });
        replaced.stored["/repo/.chernabog/flows/acme-tuned.ts"] = "compiled\n";

        expect(manifestOf(replaced.stored).chernabog?.copied).toEqual({
          "documents/acme-tuned.yaml": { from: "@acme/organisms/tuned", version: "1.0.0" },
          "prompts/acme-tuned.md": { from: "@acme/organisms/tuned", version: "1.0.0" },
        });

        const after = yield* updateRecipesHandler({
          root: "/repo",
          names: [],
          unrecorded: "adopt",
        });

        expect(after.packages).toEqual([]);
        expect(after.changes).toEqual([]);
      }).pipe(Effect.provide([replaced.layer, PassThroughUnitOfWork])),
  );

  // A record an earlier version left of a flow a document now compiles to.
  const generated = recipeRepo({
    ".chernabog/package.json": jsonText({
      devDependencies: { "@chernabog/sdk": "0.6.0", "@acme/organisms": "1.0.0" },
      chernabog: {
        copied: {
          "documents/acme-tuned.yaml": { from: "@acme/organisms/tuned", version: "1.0.0" },
          "flows/acme-tuned.ts": { from: "@acme/organisms/tuned", version: "0.9.0" },
          "prompts/acme-tuned.md": { from: "@acme/organisms/tuned", version: "1.0.0" },
        },
      },
    }),
    ".chernabog/documents/acme-tuned.yaml": "flow: acme-tuned\n",
    ".chernabog/prompts/acme-tuned.md": "tuned prompt\n",
    ".chernabog/flows/acme-tuned.ts": "compiled\n",
  });

  effect("never says a flow a document compiles to has outgrown its recipe", () =>
    Effect.gen(function* () {
      const updated = yield* updateRecipesHandler({
        root: "/repo",
        names: [],
        unrecorded: "adopt",
      });

      expect(updated.changes).toEqual([]);
    }).pipe(Effect.provide([generated.layer, PassThroughUnitOfWork])),
  );

  const uncopied = recipeRepo({ ".chernabog/flows/review.ts": "review\n" });

  effect("leaves a named recipe the repo hasn't copied for recipes add", () =>
    Effect.gen(function* () {
      const updated = yield* updateRecipesHandler({
        root: "/repo",
        names: ["implement"],
        unrecorded: "adopt",
      });

      expect(updated.changes).toEqual([]);
      expect(uncopied.stored["/repo/.chernabog/flows/implement.ts"]).toBeUndefined();
    }).pipe(Effect.provide([uncopied.layer, PassThroughUnitOfWork])),
  );

  const legacy = recipeRepo({ ".chernabog/flows/review.ts": "old review\n" });

  effect(
    "replaces an unrecorded file that differs, when asked to, as moving to a new SDK does",
    () =>
      Effect.gen(function* () {
        const updated = yield* updateRecipesHandler({
          root: "/repo",
          names: ["review"],
          unrecorded: "replace",
        });

        expect(updated.changes.map((change) => [change.file, change.change])).toEqual([
          [".chernabog/flows/review.ts", "replaced"],
          [".chernabog/prompts/review.md", "written"],
        ]);
        expect(legacy.stored["/repo/.chernabog/flows/review.ts"]).toBe("review\nupstream fix\n");
      }).pipe(Effect.provide([legacy.layer, PassThroughUnitOfWork])),
  );

  const offline = recipeRepo({ ".chernabog/flows/review.ts": "review\n" }, true);

  effect("fails, writing nothing, when the registry can't be reached", () =>
    Effect.gen(function* () {
      const before = { ...offline.stored };

      const failed = yield* Effect.flip(
        updateRecipesHandler({ root: "/repo", names: [], unrecorded: "adopt" }),
      );

      expect(failed._tag).toBe("RecipePackageUnavailable");
      expect(offline.stored).toEqual(before);
    }).pipe(Effect.provide([offline.layer, PassThroughUnitOfWork])),
  );
});
