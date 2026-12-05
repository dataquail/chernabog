// The implement organism (ADR 25), written over molecules in
// packages/recipes/layers/, compiles to an ordinary flow file and runs each of
// the implement recipe's scenarios as the recipe does.

import { Chart, Compose, type Flow, Molecules } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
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

  effect("names each molecule apart from the blocks and the other molecules", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const named = (name: string) => `
molecule: ${name}
about: a molecule named ${name}
input: { worktree: Worktree }
outcomes: { done: nothing }
steps:
  - id: gate
    use: gate.local
    in: { worktree: input.worktree }
  - return: done
`;

      expect(problemsOf(sources, [named("gate.local")])).toContain(
        "gate.local: is a block's name: name the molecule another way",
      );
      expect(problemsOf(sources, [named("change.publish")])).toContain(
        "change.publish: is another molecule's name too",
      );
      expect(problemsOf(sources, [named("change/publish")])).toContain(
        "change/publish: names a file, so it can't hold a /",
      );
      expect(problemsOf(sources, [named("change-publish")])).toContain(
        "change-publish: reads as change.publish once it is a name in code",
      );
    }),
  );

  effect("refuses a failure on a molecule's step, which its blocks settle", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const said = sources.organism.replace(
        "    use: implement.attempt\n",
        "    use: implement.attempt\n    failure: { NeedsHuman: skip }\n",
      );

      expect(problemsOf(sources, [], said)).toContain(
        "steps[1].failure: implement.attempt is a molecule, whose blocks settle their own failures",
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

  effect("an organism owes what a molecule's outcome leaves to do", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const noHandOff = sources.organism.replace(
        `      opened:
        as: work
        steps:`,
        `      opened:
        as: work
        steps:
          - end: done
            summary: work.outcome.summary
        ignored:`,
      );

      expect(problemsOf(sources, [], noHandOff)).toContain("with hand-off not done");
    }),
  );

  test("draws a step that runs on a condition, and a molecule's return inside one", () => {
    const merge = (outcome: string): Compose.PlanNode => ({
      id: "merged",
      path: "steps[0]",
      kind: "use",
      block: "pr.merge",
      about: "",
      in: {},
      with: {},
      branches: [
        {
          outcome,
          steps: [
            {
              id: "steps[0].on.merged.steps[0]",
              path: "",
              kind: "return",
              return: "done",
              with: {},
            },
          ],
        },
      ],
    });

    const onCondition = (node: Compose.PlanNode): Compose.PlanNode => ({
      id: "steps[0].if",
      path: "steps[0].if",
      kind: "if",
      condition: "input.ship",
      steps: [node],
    });

    const chart = Chart.mermaid(
      {
        flow: "shipping",
        subject: "pull-request",
        hash: "",
        steps: [
          {
            id: "shipped",
            path: "steps[0]",
            kind: "use",
            block: "ship",
            about: "",
            in: {},
            with: {},
            branches: [],
          },
        ],
      },
      { ship: [onCondition(merge("merged"))] },
    );

    expect(chart.nodes.has("shipped/merged")).toBe(true);
    expect(chart.text).toContain('shipped_steps_0__if{"if input.ship"}');
    expect(chart.text).toContain("shipped_steps_0__if -->|yes| shipped_merged");
    expect(chart.text).toContain("shipped_steps_0__if -->|no| finished");
    // The return inside the condition goes where the molecule's caller goes on.
    expect(chart.text).toContain("shipped_steps_0__on_merged_steps_0_ --> finished");
  });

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
