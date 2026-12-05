import { PassThroughUnitOfWork } from "@effect-server-utils/unit-of-work/testing";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { effect } from "../../../../test/effect-test.ts";
import {
  type CompiledDocument,
  DocumentProblem,
} from "../domain/ports/clients/flow-compiler.client.ts";
import { decodeRepoManifest } from "../domain/recipe/repo-manifest.value-object.ts";
import { ChernabogDirClientFake } from "../infrastructure/clients/chernabog-dir.client-fake.ts";
import { FlowCompilerClientFake } from "../infrastructure/clients/flow-compiler.client-fake.ts";
import {
  type FakeRegistry,
  RecipePackagesClientFake,
} from "../infrastructure/clients/recipe-packages.client-fake.ts";
import { updateMoleculeAliasesHandler } from "./update-molecule-aliases.handler.ts";

const MANIFEST = "/repo/.chernabog/package.json";

const LOCK = "/repo/.chernabog/bun.lock";

const RELEASE = { recipes: {}, files: {} };

const REGISTRY: FakeRegistry = {
  "acme-ci": { "0.2.0": RELEASE, "0.3.0": RELEASE },
  other: { "1.0.0": RELEASE },
};

const manifestText = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({ dependencies: Schema.Record(Schema.String, Schema.String) }),
  ),
);

const problem = (message: string) =>
  new DocumentProblem({
    file: ".chernabog/node_modules/acme-ci@0/molecules/publish.yaml",
    line: 1,
    column: 1,
    path: "molecule",
    message,
  });

const compiled = (problems: ReadonlyArray<DocumentProblem>): CompiledDocument => ({
  source: Option.none(),
  modules: [],
  problems,
  typeChecked: true,
  contracts: {},
  grown: [],
});

const BROKEN = problem("acme-ci/publish@0 changed its contract within major 0");

const ALREADY = problem("an old problem");

// A checkout on acme-ci 0.2.0, whose document compiles as `at` says for the
// version installed.
const updating = (at: (version: string) => ReadonlyArray<DocumentProblem>) => {
  const files = {
    [MANIFEST]: manifestText({ dependencies: { "acme-ci@0": "npm:acme-ci@^0", other: "1.0.0" } }),
    [LOCK]: "acme-ci@0.2.0\n",
  };

  const locked = new Map([["acme-ci@0", "0.2.0"]]);

  const documents = {
    get implement() {
      return compiled(at(locked.get("acme-ci@0") ?? ""));
    },
  };

  return updateMoleculeAliasesHandler({ root: "/repo" }).pipe(
    Effect.map((updated) => ({
      updated,
      locked,
      lock: files[LOCK],
      dependencies: Result.getOrThrow(decodeRepoManifest(files[MANIFEST])).dependencies,
    })),
    Effect.provide([
      FlowCompilerClientFake(documents),
      PassThroughUnitOfWork,
      ChernabogDirClientFake(files),
      RecipePackagesClientFake(REGISTRY, files, false, locked),
    ]),
  );
};

// A checkout with no aliases.
const updatingNone = () => {
  const files = { [MANIFEST]: manifestText({ dependencies: { other: "1.0.0" } }) };

  return updateMoleculeAliasesHandler({ root: "/repo" }).pipe(
    Effect.provide([
      FlowCompilerClientFake({}),
      PassThroughUnitOfWork,
      ChernabogDirClientFake(files),
      RecipePackagesClientFake(REGISTRY, files),
    ]),
  );
};

describe("updating the aliases of molecules' majors", () => {
  effect("moves each to the newest release in its major, over its whole major", () =>
    Effect.gen(function* () {
      const { dependencies, locked, updated } = yield* updating(() => []);

      expect(updated.moves).toEqual([{ name: "acme-ci@0", from: "0.2.0", to: "0.3.0" }]);
      expect(updated.refused).toEqual([]);
      expect(locked.get("acme-ci@0")).toBe("0.3.0");
      // bun update narrowed it to ^0.3.0, one minor of a 0 major.
      expect(dependencies).toEqual({ "acme-ci@0": "npm:acme-ci@^0", other: "1.0.0" });
    }),
  );

  effect("undoes a move that gives the documents a problem, and says it", () =>
    Effect.gen(function* () {
      const { dependencies, lock, updated } = yield* updating((version) =>
        Arr.filter([BROKEN], () => version === "0.3.0"),
      );

      expect(updated.refused).toEqual([BROKEN]);
      expect(dependencies).toEqual({ "acme-ci@0": "npm:acme-ci@^0", other: "1.0.0" });
      expect(lock).toBe("acme-ci@0.2.0\n");
    }),
  );

  effect("keeps a move past a problem the documents had already", () =>
    Effect.gen(function* () {
      const { updated } = yield* updating(() => [ALREADY]);

      expect(updated.moves).toHaveLength(1);
      expect(updated.refused).toEqual([]);
    }),
  );

  effect("moves nothing in a repo with no aliases", () =>
    Effect.gen(function* () {
      const updated = yield* updatingNone();

      expect(updated.moves).toEqual([]);
    }),
  );
});
