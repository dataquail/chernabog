// Spike #816 (ADR 25): the implement organism, written over molecules in
// packages/recipes/layers/, compiles to an ordinary flow file and runs each of
// the implement recipe's scenarios as the recipe does.

import { Chart, Compose, type Flow, Molecules } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import ts from "typescript";
import YAML from "yaml";

import implement from "../packages/recipes/flows/implement.ts";
import { readRunHistoryHandler } from "../src/modules/runs/queries/read-run-history.handler.ts";
import { IMPLEMENT_SCENARIOS, IMPLEMENT_WORK_ITEM, observe } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";

const documentOf = (source: string) =>
  Result.getOrThrow(Compose.read(Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source))));

const moleculeOf = (source: string) =>
  Schema.decodeUnknownSync(Molecules.MoleculeDocument)(
    Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source)),
  );

// The layers as packages/recipes/layers/ holds them: each molecule's source,
// and the organism's.
const layers = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../packages/recipes/layers", import.meta.url));
  const files = yield* fs.readDirectory(path.join(root, "molecules"));

  const molecules = yield* Effect.forEach(
    files.filter((file) => file.endsWith(".yaml")).toSorted(),
    (file) => fs.readFileString(path.join(root, "molecules", file)),
  );

  const organism = yield* fs.readFileString(path.join(root, "organisms", "implement.yaml"));

  return { molecules, organism };
});

type Layers = Effect.Success<typeof layers>;

// The organism's flow file and its molecules' modules, or what's wrong.
const compiled = (sources: Layers) =>
  Result.flatMap(Molecules.compileMolecules(sources.molecules.map(moleculeOf)), (modules) =>
    Result.map(
      Molecules.withCompiled(modules, () => Compose.generate(documentOf(sources.organism))),
      (flow) => ({ flow, modules }),
    ),
  );

// What compiling these molecules, then this organism over them, says is wrong.
const problemsOf = (sources: Layers, extra: ReadonlyArray<string>, flow = sources.organism) =>
  Result.match(Molecules.compileMolecules([...sources.molecules, ...extra].map(moleculeOf)), {
    onFailure: (problems) => problems.map((problem) => `${problem.path}: ${problem.message}`),
    onSuccess: (modules) =>
      Molecules.withCompiled(modules, () =>
        Compose.check(documentOf(flow)).map((problem) => `${problem.path}: ${problem.message}`),
      ),
  }).join("\n");

// Written as a repo's .chernabog/ would hold them, under node_modules so the
// SDK and effect resolve as a repo's do.
const written = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { flow, modules } = Result.getOrThrow(compiled(yield* layers));
  const cache = yield* path.fromFileUrl(new URL("../node_modules/.cache", import.meta.url));

  yield* fs.makeDirectory(cache, { recursive: true });

  const directory = yield* fs.makeTempDirectoryScoped({ directory: cache, prefix: "layers-" });

  yield* fs.makeDirectory(path.join(directory, "flows"));
  yield* fs.makeDirectory(path.join(directory, "molecules"));

  for (const module of modules) {
    yield* fs.writeFileString(path.join(directory, "molecules", module.module), module.source);
  }

  const file = path.join(directory, "flows", "implement.ts");

  yield* fs.writeFileString(file, flow);

  return {
    file,
    files: [file, ...modules.map((module) => path.join(directory, "molecules", module.module))],
  };
});

const loaded = Effect.gen(function* () {
  const { file } = yield* written;

  return yield* Effect.promise(
    (): Promise<{ readonly default: Flow; readonly plan: Compose.FlowPlan }> => import(file),
  );
});

describe("the implement organism over molecules", () => {
  effect("compiles", () =>
    Effect.gen(function* () {
      expect(Result.getFailure(compiled(yield* layers))).toEqual(
        Result.getFailure(Result.succeed(0)),
      );
    }),
  );

  effect(
    "type-checks, molecules and flow alike",
    () =>
      Effect.gen(function* () {
        const { files } = yield* written;
        const path = yield* Path.Path;
        const root = yield* path.fromFileUrl(new URL("..", import.meta.url));

        const options = ts.parseJsonConfigFileContent(
          ts.readConfigFile(path.join(root, "tsconfig.json"), (file) => ts.sys.readFile(file))
            .config,
          ts.sys,
          root,
        ).options;

        const program = ts.createProgram(files, { ...options, noEmit: true });

        const said = files.flatMap((file) =>
          ts
            .getPreEmitDiagnostics(program, program.getSourceFile(file))
            .map(
              (diagnostic) =>
                `${file.split("/").slice(-2).join("/")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
            ),
        );

        expect(said).toEqual([]);
      }),
    120_000,
  );

  effect("a molecule that ends the run, parks, or uses itself is refused", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const ends = `
molecule: bad.ends
about: ends the run
input: { issue: IssueNumber }
outcomes: { done: nothing }
steps:
  - id: told
    use: issue.askClarification
    in: { issue: input.issue }
  - end: done
`;

      const parks = `
molecule: bad.parks
about: parks
input: { issue: IssueNumber, adopted: adopted }
outcomes: { done: nothing }
steps:
  - id: ready
    use: pr.awaitReady
    in: { issue: input.issue, adopted: input.adopted }
    with: { within: 14 days }
  - return: done
`;

      const loops = `
molecule: bad.a
about: uses bad.b
input: { issue: IssueNumber }
outcomes: { done: nothing }
steps:
  - id: b
    use: bad.b
    in: { issue: input.issue }
  - return: done
---
molecule: bad.b
about: uses bad.a
input: { issue: IssueNumber }
outcomes: { done: nothing }
steps:
  - id: a
    use: bad.a
    in: { issue: input.issue }
  - return: done
`;

      expect(problemsOf(sources, [ends])).toContain(
        "a molecule never ends its run: it returns, and its caller decides",
      );
      expect(problemsOf(sources, [parks])).toContain(
        "pr.awaitReady parks, and only an organism parks",
      );
      expect(problemsOf(sources, loops.split("---"))).toContain(
        "molecules can't use themselves: bad.a → bad.b → bad.a",
      );
    }),
  );

  effect("only a molecule returns", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const returning = sources.organism.replace(
        "          - end: needs-human\n            reason: told",
        "          - return: questions",
      );

      expect(problemsOf(sources, [], returning)).toContain("only a molecule returns; a flow ends");
    }),
  );

  effect("a molecule's contract is worked out from its body", () =>
    Effect.gen(function* () {
      const modules = Result.getOrThrow(
        Molecules.compileMolecules((yield* layers).molecules.map(moleculeOf)),
      );

      const attempt = modules.find((each) => each.name === "implement.attempt");
      const block = attempt?.molecule.block;

      // What all its blocks suit: none of them leans on an issue's scope alone.
      expect(attempt?.molecule.suits).toEqual(["epic", "issue", "spec"]);
      expect(attempt?.molecule.atoms).toEqual([
        "worktree.prepare",
        "agent.implement",
        "gate.local",
        "branch.push",
        "pr.open",
      ]);
      // The agent's questions leave them to ask, and the pull request a hand-off.
      expect(block?.opensOn).toEqual({ questions: ["ask-questions"], opened: ["hand-off"] });
      expect(block?.mustRoute).toEqual(["questions", "opened"]);
      expect(block?.stepNames).toEqual([
        "prepare-worktree",
        "agent.implement",
        "local-gate",
        "push",
        "open-pull-request",
      ]);
    }),
  );

  effect("reads the remaining outcome's fields once the others end, without nesting", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      expect(sources.organism).not.toContain("as: work");
      expect(problemsOf(sources, [])).toBe("");

      const { flow } = Result.getOrThrow(compiled(sources));

      expect(flow).toContain('if (attempt.$outcome !== "opened") {');
      // The failure context reads the narrowed output, so it is set after.
      expect(flow.indexOf("failureContext.pr = Option.some(attempt.pr.number)")).toBeGreaterThan(
        flow.indexOf('if (attempt.$outcome !== "opened") {'),
      );
    }),
  );

  effect("an unrouted outcome needs every other one to leave", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const falls = sources.organism.replace(
        `          - end: needs-human
            reason: told
`,
        "",
      );

      expect(problemsOf(sources, [], falls)).toContain("can come to opened");
    }),
  );

  effect("an organism owes what a molecule's outcome leaves to do", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // The hand-off is what an opened pull request leaves to do; ending
      // without it is refused.
      const noHandOff = sources.organism.replace(
        `            clear:
              steps:
                - id: handedOff
                  use: issue.handOff
                  in: { issue: trigger.issue, pr: attempt.pr, outcome: attempt.outcome }
                - end: done
                  summary: handedOff`,
        `            clear:
              steps:
                - end: done
                  summary: attempt.outcome.summary`,
      );

      expect(problemsOf(sources, [], noHandOff)).toContain("with hand-off not done");
    }),
  );

  effect(
    "every node a run records is on the chart drawn from its plan",
    () =>
      Effect.gen(function* () {
        const { default: flow, plan } = yield* loaded;

        const modules = Result.getOrThrow(
          Molecules.compileMolecules((yield* layers).molecules.map(moleculeOf)),
        );

        const chart = Molecules.withCompiled(modules, () =>
          Chart.mermaid(plan, Object.fromEntries(modules.map((each) => [each.name, each.plan]))),
        );

        const recorded = new Set<string>();

        for (const scenario of IMPLEMENT_SCENARIOS) {
          yield* observe(
            flow,
            "implement",
            scenario.setup,
            IMPLEMENT_WORK_ITEM,
            scenario.wake,
            scenario.settings,
            (run) =>
              readRunHistoryHandler({ runId: run.id }).pipe(
                Effect.orDie,
                Effect.map((history) => {
                  for (const visit of history.nodes ?? []) {
                    recorded.add(visit.node.id);
                  }
                }),
              ),
          );
        }

        expect([...recorded].filter((id) => !chart.nodes.has(id))).toEqual([]);
        // Inside the molecules too, nested: the gate inside change.publish inside attempt.
        expect(recorded.has("attempt/published/gate")).toBe(true);
      }),
    120_000,
  );

  for (const scenario of IMPLEMENT_SCENARIOS) {
    effect(
      `runs as the recipe does ${scenario.title}`,
      () =>
        Effect.gen(function* () {
          const flow = (yield* loaded).default;
          const { did, ends, settings, setup, wake } = scenario;

          const fromRecipe = yield* observe(
            implement,
            "implement",
            setup,
            IMPLEMENT_WORK_ITEM,
            wake,
            settings,
          );

          const fromOrganism = yield* observe(
            flow,
            "implement",
            setup,
            IMPLEMENT_WORK_ITEM,
            wake,
            settings,
          );

          expect(fromRecipe.status).toBe(ends);
          expect(fromOrganism).toEqual(fromRecipe);
          did(fromRecipe);
        }),
      60_000,
    );
  }
});
