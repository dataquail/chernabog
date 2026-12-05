import { PassThroughUnitOfWork } from "@effect-server-utils/unit-of-work/testing";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { effect } from "../../../../test/effect-test.ts";
import {
  DocumentProblem,
  PhaseGap,
  type RecordedContracts,
} from "../domain/ports/clients/flow-compiler.client.ts";
import { RecipeFilesFailed } from "../domain/recipe/recipe.errors.ts";
import { decodeRepoManifest } from "../domain/recipe/repo-manifest.value-object.ts";
import { ChernabogDirClientFake } from "../infrastructure/clients/chernabog-dir.client-fake.ts";
import { FlowCompilerClientFake } from "../infrastructure/clients/flow-compiler.client-fake.ts";
import {
  type FakeRegistry,
  RecipePackagesClientFake,
} from "../infrastructure/clients/recipe-packages.client-fake.ts";
import { AliasesChanged } from "./compile-flow-documents.command.ts";
import { compileFlowDocumentsHandler } from "./compile-flow-documents.handler.ts";

const compiling = (
  source: string,
  modules: ReadonlyArray<{ readonly module: string; readonly source: string }> = [],
) => ({
  source: Option.some(source),
  modules,
  problems: [],
  typeChecked: true,
  contracts: {},
  grown: [],
});

// The checkout's .chernabog/ files, and the packages it installs from this
// registry, at the versions `locked` keeps for its aliases.
const checkout = (
  files: Record<string, string> = {},
  registry: FakeRegistry = {},
  locked = new Map<string, string>(),
) => [ChernabogDirClientFake(files), RecipePackagesClientFake(registry, files, false, locked)];

// Where the fake keeps the contracts a compile recorded.
type ContractsStore = { current: RecordedContracts };

const problem = new DocumentProblem({
  file: ".chernabog/documents/bad.yaml",
  line: 3,
  column: 5,
  path: "steps[0].use",
  message: "no block named nope",
});

const documents = {
  good: compiling("flow good"),
  same: compiling("flow same"),
  bad: {
    source: Option.none<string>(),
    modules: [],
    problems: [problem],
    typeChecked: false,
    contracts: {},
    grown: [],
  },
};

const outcomes = (names: ReadonlyArray<string>, check: boolean, files: Map<string, string>) =>
  compileFlowDocumentsHandler({ root: "/repo", names, check }).pipe(
    Effect.map((compiled) => ({
      flows: compiled.flows.map((flow) => [flow.flow, flow.outcome] as const),
      unknown: compiled.unknown,
    })),
    Effect.provide([
      FlowCompilerClientFake(documents, files),
      PassThroughUnitOfWork,
      ...checkout(),
    ]),
  );

// Files as the fake writes them, in the order it writes them.
class RecordingMap extends Map<string, string> {
  public readonly order: Array<string> = [];

  public override set(name: string, value: string) {
    this.order.push(name);

    return super.set(name, value);
  }
}

describe("compileFlowDocumentsHandler", () => {
  effect("writes what changed, and leaves a document with problems' flow file alone", () =>
    Effect.gen(function* () {
      const files = new Map([
        ["same", "flow same"],
        ["bad", "as it was"],
      ]);

      expect(yield* outcomes([], false, files)).toEqual({
        flows: [
          ["bad", "problems"],
          ["good", "wrote"],
          ["same", "unchanged"],
        ],
        unknown: [],
      });

      expect(Object.fromEntries(files)).toEqual({
        same: "flow same",
        bad: "as it was",
        good: "flow good",
      });
    }),
  );

  effect("writes nothing when checking, and says which flow files are stale", () =>
    Effect.gen(function* () {
      const files = new Map([
        ["good", "edited by hand"],
        ["same", "flow same"],
      ]);

      expect(yield* outcomes(["good", "same"], true, files)).toEqual({
        flows: [
          ["good", "stale"],
          ["same", "unchanged"],
        ],
        unknown: [],
      });

      expect(files.get("good")).toBe("edited by hand");
    }),
  );

  effect("compiles only those named, and says which it doesn't have", () =>
    Effect.gen(function* () {
      expect(yield* outcomes(["good", "gone"], false, new Map())).toEqual({
        flows: [["good", "wrote"]],
        unknown: ["gone"],
      });
    }),
  );

  const gap = new PhaseGap({
    gap: "unrecorded",
    item: "pull-request",
    phase: "watched",
    certain: true,
    message:
      "pr.mergedRecently in post-merge reads the pull-request phase watched, but no flow records it",
  });

  const gapsOf = (gaps: Option.Option<ReadonlyArray<PhaseGap>>) =>
    compileFlowDocumentsHandler({ root: "/repo", names: ["good"], check: true }).pipe(
      Effect.map((compiled) => compiled.phaseGaps),
      Effect.provide([
        FlowCompilerClientFake(documents, new Map(), Effect.succeed(gaps)),
        PassThroughUnitOfWork,
        ...checkout(),
      ]),
    );

  const failing = Effect.fail(
    new RecipeFilesFailed({ message: "can't load @chernabog/sdk from /repo/.chernabog" }),
  );

  effect("says the gaps in phases across every flow, whichever documents are named", () =>
    Effect.gen(function* () {
      expect(yield* gapsOf(Option.some([gap]))).toEqual([gap]);
    }),
  );

  effect("says nothing of phases when the repo's SDK is from before them", () =>
    Effect.gen(function* () {
      expect(yield* gapsOf(Option.none())).toBeUndefined();
    }),
  );

  // A compile of these documents whose check across flows fails.
  const compiledFailing = (
    compiled: Parameters<typeof FlowCompilerClientFake>[0],
    check: boolean,
    files: Map<string, string>,
  ) =>
    compileFlowDocumentsHandler({ root: "/repo", names: [], check }).pipe(
      Effect.provide([
        FlowCompilerClientFake(compiled, files, failing),
        PassThroughUnitOfWork,
        ...checkout(),
      ]),
    );

  effect("still compiles when the check across flows fails, saying nothing of phases", () =>
    Effect.gen(function* () {
      const files = new Map([["same", "flow same"]]);
      const compiled = yield* compiledFailing(documents, false, files);

      expect(compiled.flows.map((flow) => [flow.flow, flow.outcome])).toEqual([
        ["bad", "problems"],
        ["good", "wrote"],
        ["same", "unchanged"],
      ]);
      expect(compiled.phaseGaps).toBeUndefined();
      expect(files.get("good")).toBe("flow good");
    }),
  );

  effect("reports no documents, and succeeds, when the check across flows fails", () =>
    Effect.gen(function* () {
      const compiled = yield* compiledFailing({}, true, new Map());

      expect(compiled.flows).toEqual([]);
      expect(compiled.unknown).toEqual([]);
      expect(compiled.phaseGaps).toBeUndefined();
    }),
  );

  // Documents over molecules: two flows that share one, and one alone.
  const overMolecules = {
    implement: compiling("flow implement", [
      { module: "attempt.ts", source: "module attempt" },
      { module: "publish.ts", source: "module publish" },
    ]),
    fix: compiling("flow fix", [{ module: "publish.ts", source: "module publish" }]),
  };

  const compiledOver = (
    compiled: Parameters<typeof FlowCompilerClientFake>[0],
    names: ReadonlyArray<string>,
    check: boolean,
    files: Map<string, string>,
  ) =>
    compileFlowDocumentsHandler({ root: "/repo", names, check }).pipe(
      Effect.provide([
        FlowCompilerClientFake(compiled, files),
        PassThroughUnitOfWork,
        ...checkout(),
      ]),
    );

  effect("writes the modules of the molecules a flow uses beside it", () =>
    Effect.gen(function* () {
      const files = new Map<string, string>();
      const compiled = yield* compiledOver(overMolecules, [], false, files);

      expect(compiled.flows.map((flow) => [flow.flow, flow.outcome])).toEqual([
        ["fix", "wrote"],
        ["implement", "wrote"],
      ]);
      expect(Object.fromEntries(files)).toEqual({
        fix: "flow fix",
        implement: "flow implement",
        "molecules/attempt.ts": "module attempt",
        "molecules/publish.ts": "module publish",
      });
    }),
  );

  effect("a flow whose molecule's module changed is stale, though its own file isn't", () =>
    Effect.gen(function* () {
      const files = new Map([
        ["implement", "flow implement"],
        ["molecules/attempt.ts", "module attempt"],
        ["molecules/publish.ts", "edited by hand"],
      ]);

      const compiled = yield* compiledOver(overMolecules, ["implement"], true, files);

      expect(compiled.flows.map((flow) => [flow.flow, flow.outcome])).toEqual([
        ["implement", "stale"],
      ]);
      expect(files.get("molecules/publish.ts")).toBe("edited by hand");
    }),
  );

  effect("removes a module no flow uses, only on a compile of every document", () =>
    Effect.gen(function* () {
      const files = new Map([["molecules/gone.ts", "module gone"]]);

      // Named, a compile can't know the other documents' uses.
      const named = yield* compiledOver(overMolecules, ["fix"], false, files);

      expect(named.unusedModules).toEqual([]);
      expect(files.has("molecules/gone.ts")).toBe(true);

      const checked = yield* compiledOver(overMolecules, [], true, files);

      expect(checked.unusedModules).toEqual(["gone.ts"]);
      expect(files.has("molecules/gone.ts")).toBe(true);

      const all = yield* compiledOver(overMolecules, [], false, files);

      expect(all.unusedModules).toEqual(["gone.ts"]);
      expect(files.has("molecules/gone.ts")).toBe(false);
      expect(files.has("molecules/publish.ts")).toBe(true);
    }),
  );

  effect("removes no module while a document has problems, whose uses aren't known", () =>
    Effect.gen(function* () {
      const files = new Map([["molecules/gone.ts", "module gone"]]);

      const compiled = yield* compiledOver(
        { ...overMolecules, bad: documents.bad },
        [],
        false,
        files,
      );

      expect(compiled.unusedModules).toEqual([]);
      expect(files.has("molecules/gone.ts")).toBe(true);
    }),
  );

  effect("a named compile that changes a shared module compiles each flow that imports it", () =>
    Effect.gen(function* () {
      const files = new Map([
        ["fix", 'import x from "./molecules/publish.ts";\nold fix'],
        ["implement", "flow implement"],
        ["molecules/attempt.ts", "module attempt"],
        ["molecules/publish.ts", "old publish"],
      ]);

      const compiled = yield* compiledOver(overMolecules, ["implement"], false, files);

      expect(
        compiled.flows.map((flow) => [
          flow.flow,
          flow.outcome,
          Option.fromUndefinedOr(flow.because),
        ]),
      ).toEqual([
        ["implement", "wrote", Option.none()],
        ["fix", "wrote", Option.some("its flow imports publish.ts, which changed")],
      ]);
      expect(compiled.flows[0]?.modules).toEqual(["publish.ts"]);
      expect(files.get("fix")).toBe("flow fix");
    }),
  );

  effect("keeps a module a flow with no document imports", () =>
    Effect.gen(function* () {
      const files = new Map([
        ["handmade", 'import x from "./molecules/kept.ts";'],
        ["molecules/kept.ts", "module kept"],
        ["molecules/gone.ts", "module gone"],
      ]);

      const compiled = yield* compiledOver(overMolecules, [], false, files);

      expect(compiled.unusedModules).toEqual(["gone.ts"]);
      expect(files.has("molecules/kept.ts")).toBe(true);
    }),
  );

  effect("writes a flow's modules before the flow file that imports them", () =>
    Effect.gen(function* () {
      const files = new RecordingMap();

      yield* compiledOver({ implement: overMolecules.implement }, [], false, files);

      expect(files.order).toEqual(["molecules/attempt.ts", "molecules/publish.ts", "implement"]);
    }),
  );

  const MANIFEST = "/repo/.chernabog/package.json";

  const manifestText = Schema.encodeSync(
    Schema.fromJsonString(
      Schema.Struct({ dependencies: Schema.Record(Schema.String, Schema.String) }),
    ),
  );

  const RELEASE = { recipes: {}, files: {} };

  const REGISTRY: FakeRegistry = {
    "acme-ci": { "2.0.0": RELEASE, "2.3.1": RELEASE, "3.0.0": RELEASE },
  };

  const withAliasesReached = (
    aliases: ReadonlyArray<string>,
    check: boolean,
    files: Record<string, string>,
    locked: Map<string, string>,
    complete = true,
  ) =>
    compileFlowDocumentsHandler({ root: "/repo", names: [], check }).pipe(
      Effect.provide([
        FlowCompilerClientFake({ good: compiling("flow good") }, new Map(), Effect.succeedNone, {
          aliases: () => Option.some({ aliases, complete }),
        }),
        PassThroughUnitOfWork,
        ...checkout(files, REGISTRY, locked),
      ]),
    );

  effect("installs an alias for each package major the flows reach, and drops the rest", () =>
    Effect.gen(function* () {
      const files = {
        [MANIFEST]: manifestText({
          dependencies: { "@chernabog/sdk": "0.9.0", "old@1": "npm:old@^1" },
        }),
      };

      const locked = new Map<string, string>();
      const compiled = yield* withAliasesReached(["acme-ci@2"], false, files, locked);

      expect(compiled.aliases).toEqual(
        AliasesChanged.make({
          added: ["acme-ci@2"],
          removed: ["old@1"],
          outcome: "installed",
          complete: true,
        }),
      );
      expect(Result.getOrThrow(decodeRepoManifest(files[MANIFEST])).dependencies).toEqual({
        "@chernabog/sdk": "0.9.0",
        "acme-ci@2": "npm:acme-ci@^2",
      });
      // Installed at the newest release within its major.
      expect(locked.get("acme-ci@2")).toBe("2.3.1");

      const again = yield* withAliasesReached(["acme-ci@2"], false, files, locked);

      expect(again.aliases).toBeUndefined();
    }),
  );

  effect("when checking, changes no alias, and says which it would", () =>
    Effect.gen(function* () {
      const text = manifestText({ dependencies: { "@chernabog/sdk": "0.9.0" } });
      const files = { [MANIFEST]: text };
      const compiled = yield* withAliasesReached(["acme-ci@3"], true, files, new Map());

      expect(compiled.aliases).toEqual(
        // What acme-ci@3 reaches, uninstalled, it can't see.
        AliasesChanged.make({
          added: ["acme-ci@3"],
          removed: [],
          outcome: "stale",
          complete: false,
        }),
      );
      expect(files[MANIFEST]).toBe(text);
    }),
  );

  effect("drops no alias while a document or molecule won't read", () =>
    Effect.gen(function* () {
      const files = {
        [MANIFEST]: manifestText({ dependencies: { "acme-ci@2": "npm:acme-ci@^2" } }),
      };

      const compiled = yield* withAliasesReached([], false, files, new Map(), false);

      expect(compiled.aliases).toBeUndefined();
      expect(Result.getOrThrow(decodeRepoManifest(files[MANIFEST])).dependencies).toEqual({
        "acme-ci@2": "npm:acme-ci@^2",
      });
    }),
  );

  // A checkout where each alias installed reaches one more major.
  const neverSettling = () => {
    const files = { [MANIFEST]: manifestText({ dependencies: {} }) };
    let round = 0;

    return compileFlowDocumentsHandler({ root: "/repo", names: [], check: false }).pipe(
      Effect.flip,
      Effect.provide([
        // Each install reaches one more major.
        FlowCompilerClientFake({ good: compiling("flow good") }, new Map(), Effect.succeedNone, {
          aliases: () => {
            round += 1;

            return Option.some({
              aliases: Array.from({ length: round }, (_, at) => `acme-ci@${String(at)}`),
              complete: true,
            });
          },
        }),
        PassThroughUnitOfWork,
        ...checkout(files, REGISTRY),
      ]),
    );
  };

  effect("fails, naming the aliases, when installing them never settles", () =>
    Effect.gen(function* () {
      const failed = yield* neverSettling();

      expect(failed.message).toContain("never settled");
      expect(failed.message).toContain("acme-ci@8");
    }),
  );

  const contract = (about: string) => ({ version: "2.0.0", contract: { about } });

  const grownProblem = new DocumentProblem({
    file: ".chernabog/node_modules/acme-ci@2/molecules/publish.yaml",
    line: 1,
    column: 1,
    path: "molecule",
    message:
      "acme-ci/publish@2 grew its contract, from 2.0.0 to 2.1.0: it is described differently",
  });

  const overContracts = {
    good: {
      ...compiling("flow good"),
      contracts: { "acme-ci/publish@2": contract("now") },
      grown: [grownProblem],
    },
    same: compiling("flow same"),
  };

  const recording = (
    names: ReadonlyArray<string>,
    check: boolean,
    recorded: ContractsStore,
    compiledWith = new Map<string, RecordedContracts>(),
  ) =>
    compileFlowDocumentsHandler({ root: "/repo", names, check }).pipe(
      Effect.provide([
        FlowCompilerClientFake(overContracts, new Map(), Effect.succeedNone, {
          recorded,
          compiledWith,
        }),
        PassThroughUnitOfWork,
        ...checkout(),
      ]),
    );

  effect("records the contracts the flows reach, and says where one grew", () =>
    Effect.gen(function* () {
      const recorded: ContractsStore = {
        current: { "old/gone@1": contract("old") },
      };

      const compiledWith = new Map<string, RecordedContracts>();
      const compiled = yield* recording([], false, recorded, compiledWith);

      // Each compile is held to what was recorded before it.
      expect(compiledWith.get("good")).toEqual({ "old/gone@1": contract("old") });
      expect(compiled.contracts).toBe("wrote");
      expect(compiled.grown).toEqual([grownProblem]);
      // Every document compiled, so a contract nothing reaches is dropped.
      expect(recorded.current).toEqual({ "acme-ci/publish@2": contract("now") });

      expect((yield* recording([], false, recorded)).contracts).toBe("unchanged");
    }),
  );

  effect("keeps the contracts of flows not compiled, and writes none when checking", () =>
    Effect.gen(function* () {
      const recorded: ContractsStore = {
        current: { "old/kept@1": contract("old") },
      };

      expect((yield* recording(["good"], true, recorded)).contracts).toBe("stale");
      expect(recorded.current).toEqual({ "old/kept@1": contract("old") });

      yield* recording(["good"], false, recorded);

      expect(recorded.current).toEqual({
        "acme-ci/publish@2": contract("now"),
        "old/kept@1": contract("old"),
      });
    }),
  );
});
