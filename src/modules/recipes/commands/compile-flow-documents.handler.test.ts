import { PassThroughUnitOfWork } from "@effect-server-utils/unit-of-work/testing";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { effect } from "../../../../test/effect-test.ts";
import { DocumentProblem, PhaseGap } from "../domain/ports/clients/flow-compiler.client.ts";
import { RecipeFilesFailed } from "../domain/recipe/recipe.errors.ts";
import { FlowCompilerClientFake } from "../infrastructure/clients/flow-compiler.client-fake.ts";
import { compileFlowDocumentsHandler } from "./compile-flow-documents.handler.ts";

const compiling = (
  source: string,
  modules: ReadonlyArray<{ readonly module: string; readonly source: string }> = [],
) => ({
  source: Option.some(source),
  modules,
  problems: [],
  typeChecked: true,
});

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
  bad: { source: Option.none<string>(), modules: [], problems: [problem], typeChecked: false },
};

const outcomes = (names: ReadonlyArray<string>, check: boolean, files: Map<string, string>) =>
  compileFlowDocumentsHandler({ root: "/repo", names, check }).pipe(
    Effect.map((compiled) => ({
      flows: compiled.flows.map((flow) => [flow.flow, flow.outcome] as const),
      unknown: compiled.unknown,
    })),
    Effect.provide([FlowCompilerClientFake(documents, files), PassThroughUnitOfWork]),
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
      Effect.provide([FlowCompilerClientFake(compiled, files, failing), PassThroughUnitOfWork]),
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
      Effect.provide([FlowCompilerClientFake(compiled, files), PassThroughUnitOfWork]),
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
});
