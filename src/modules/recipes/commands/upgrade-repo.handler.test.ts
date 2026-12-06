import { PassThroughUnitOfWork } from "@effect-server-utils/unit-of-work/testing";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import { effect } from "../../../../test/effect-test.ts";
import { jsonText, recipeRepo } from "../../../../test/recipe-repo.ts";
import { upgradeRepoHandler } from "./upgrade-repo.handler.ts";

const OLD = jsonText({
  devDependencies: { "@chernabog/sdk": "0.5.0" },
  chernabog: {
    copied: { "flows/review.ts": { from: "@chernabog/recipes/review", version: "0.0.1" } },
  },
});

describe("upgradeRepoHandler", () => {
  const old = recipeRepo({
    ".chernabog/package.json": OLD,
    ".chernabog/flows/review.ts": "old review\n",
    ".chernabog/flows/security.ts": 'import { gone } from "@chernabog/core";\n',
    ".chernabog/stages/lint.ts": "fine\n",
  });

  effect("moves the pins, and lists what's hand-written, leaving the copies to update", () =>
    Effect.gen(function* () {
      const { left, pinned } = yield* upgradeRepoHandler({ root: "/repo" });

      expect(pinned).toBe(true);
      expect(old.stored["/repo/.chernabog/package.json"]).toBe(`${OLD}"pinned"\n`);
      expect(old.stored["/repo/.chernabog/flows/review.ts"]).toBe("old review\n");
      expect(left).toEqual([
        { file: ".chernabog/flows/security.ts", missingImports: ["gone"] },
        { file: ".chernabog/stages/lint.ts", missingImports: [] },
      ]);
    }).pipe(Effect.provide([old.layer, PassThroughUnitOfWork])),
  );

  const organisms = recipeRepo({
    ".chernabog/package.json": OLD,
    ".chernabog/documents/tuned.yaml": "flow: tuned\n",
    ".chernabog/flows/tuned.ts": "compiled\n",
  });

  effect("counts a flow a document compiles to as the document's, not hand-written", () =>
    Effect.gen(function* () {
      const { left } = yield* upgradeRepoHandler({ root: "/repo" });

      expect(left).toEqual([]);
    }).pipe(Effect.provide([organisms.layer, PassThroughUnitOfWork])),
  );

  // A TypeScript recipe's flow the repo copied, from a recipe that is an
  // organism now, which ships it no more: the repo's own, so its imports are
  // checked against the new core as a hand-written flow's are.
  // Pinned already, as the fake bundle's pin reads it, so its manifest stays
  // one the fake installs from.
  const outgrown = recipeRepo({
    ".chernabog/package.json": jsonText({
      pinned: true,
      devDependencies: { "@chernabog/sdk": "0.5.0", "@acme/organisms": "1.0.0" },
      chernabog: {
        copied: { "flows/tuned.ts": { from: "@acme/organisms/tuned", version: "0.9.0" } },
      },
    }),
    ".chernabog/flows/tuned.ts": 'import { gone } from "@chernabog/core";\n',
  });

  effect("lists a copy its recipe no longer ships as the repo's own", () =>
    Effect.gen(function* () {
      const { left } = yield* upgradeRepoHandler({ root: "/repo" });

      expect(left).toEqual([{ file: ".chernabog/flows/tuned.ts", missingImports: ["gone"] }]);
    }).pipe(Effect.provide([outgrown.layer, PassThroughUnitOfWork])),
  );

  const current = recipeRepo({
    ".chernabog/package.json": '{ "pinned" }\n',
  });

  effect("changes nothing in a repo already on this chernabog", () =>
    Effect.gen(function* () {
      const { left, pinned } = yield* upgradeRepoHandler({ root: "/repo" });

      expect([pinned, left]).toEqual([false, []]);
    }).pipe(Effect.provide([current.layer, PassThroughUnitOfWork])),
  );

  const bare = recipeRepo({});

  effect("writes package.json where there's none", () =>
    Effect.gen(function* () {
      delete bare.stored["/repo/.chernabog/package.json"];
      const { pinned } = yield* upgradeRepoHandler({ root: "/repo" });

      expect(pinned).toBe(true);
      expect(bare.stored["/repo/.chernabog/package.json"]).toBe('{ "pinned" }\n');
    }).pipe(Effect.provide([bare.layer, PassThroughUnitOfWork])),
  );

  const tooNew = recipeRepo({
    ".chernabog/package.json": '{ "too new" }\n',
    ".chernabog/flows/review.ts": "newer review\n",
  });

  effect("refuses a .chernabog/ written against a newer SDK, writing nothing", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(upgradeRepoHandler({ root: "/repo" }));

      expect(refused._tag).toBe("ScaffoldRefused");
      expect(tooNew.stored["/repo/.chernabog/flows/review.ts"]).toBe("newer review\n");
    }).pipe(Effect.provide([tooNew.layer, PassThroughUnitOfWork])),
  );
});
