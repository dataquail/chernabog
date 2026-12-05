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
import { IMPLEMENT_SCENARIOS, IMPLEMENT_WORK_ITEM, observe, queued } from "./compose-scenarios.ts";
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
const writtenFrom = (sources: Layers) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { flow, modules } = Result.getOrThrow(compiled(sources));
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

const written = Effect.flatMap(layers, writtenFrom);

const loadedFrom = (sources: Layers) =>
  Effect.gen(function* () {
    const { file } = yield* writtenFrom(sources);

    return yield* Effect.promise(
      (): Promise<{ readonly default: Flow; readonly plan: Compose.FlowPlan }> => import(file),
    );
  });

const loaded = Effect.flatMap(layers, loadedFrom);

// One round's reading of CI as a molecule, so what it raises reaches the
// organism through a molecule: CiTimedOut, when CI never settles.
const CI_ROUND = `
molecule: ci.round
about: Reads one round of the pull request's CI.
input: { pr: PullRequestNumber, round: the round }
outcomes:
  clear: the checks that failed, none
  red: the checks that failed
steps:
  - id: checks
    use: ci.await
    in: { pr: input.pr, round: input.round }
    on:
      clear:
        steps:
          - return: clear
            with: { failedChecks: checks.failedChecks }
  - return: red
    with: { failedChecks: checks.failedChecks }
`;

// The organism with its CI loop reading through ci.round, saying at that step
// what CI that never settles means there.
const overCiRound = (sources: Layers, failure: string) => ({
  molecules: [...sources.molecules, CI_ROUND],
  organism: sources.organism.replace(
    `                - id: checks
                  use: ci.await
                  in: { pr: work.pr.number, round: round }
`,
    `                - id: checks
                  use: ci.round
                  in: { pr: work.pr.number, round: round }
${failure}`,
  ),
});

// A run whose pull request's CI never settles.
const ciNeverSettles = () => {
  const fake = queued();
  fake.merge.ci = { state: "pending", waitingOn: ["test"] };

  return fake;
};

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
      failure: {},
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
            failure: {},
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

  effect("refuses an error the organism leaves unsaid, naming where it looked", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const unsaid = sources.organism.replace("            failure: { CiTimedOut: person }\n", "");

      expect(problemsOf(sources, [], unsaid)).toContain(
        "steps[1].on.opened.steps[0].repeat.steps[0]: ci.await can raise CiTimedOut, and nothing says what that means: give failure.CiTimedOut as person, told, skip or fail on this step, on the repeat ci, on attempt's opened branch or at the top of the flow",
      );
    }),
  );

  effect(
    "a molecule says nothing of what an error means, and passes on what any block raises",
    () =>
      Effect.gen(function* () {
        const sources = yield* layers;

        const says = `
molecule: bad.says
about: settles a failure itself
input: { worktree: WorktreePath }
outcomes: { done: nothing }
steps:
  - id: gate
    use: gate.local
    in: { worktree: input.worktree }
    failure: { Skip: fail }
  - return: done
`;

        // Every block is an atom, which settles nothing, so a molecule may use any.
        const passing = `
molecule: asking
about: asks the issue's author
input: { issue: IssueNumber, outcome: what the agent said, queued: how it was queued }
outcomes: { done: nothing }
steps:
  - id: told
    use: issue.askClarification
    in: { issue: input.issue, outcome: input.outcome, queued: input.queued }
  - return: done
`;

        expect(problemsOf(sources, [says])).toContain(
          "bad.says: steps[0].failure: a molecule says nothing of what an error means: its errors pass through it, and its organism says",
        );

        const asked = Result.getOrThrow(
          Molecules.compileMolecules([...sources.molecules, passing].map(moleculeOf)),
        ).find((each) => each.name === "asking");

        expect(asked?.molecule.block.raises).toEqual(["NeedsHuman", "Skip", "StepFailed"]);
      }),
  );

  effect("a molecule's contract carries what it can raise", () =>
    Effect.gen(function* () {
      const modules = Result.getOrThrow(
        Molecules.compileMolecules((yield* layers).molecules.map(moleculeOf)),
      );

      expect(modules.find((each) => each.name === "change.publish")?.molecule.block.raises).toEqual(
        ["NeedsHuman", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
      );
      expect(
        modules.find((each) => each.name === "implement.attempt")?.molecule.block.raises,
      ).toEqual([
        "NeedsHuman",
        "NotFound",
        "NothingCommitted",
        "PushRejected",
        "Skip",
        "StepFailed",
      ]);
    }),
  );

  effect(
    "an organism routes CiTimedOut raised inside a molecule to skip",
    () =>
      Effect.gen(function* () {
        const sources = yield* layers;
        const settings = { ciTimeout: "0 millis" };

        const skipping = (yield* loadedFrom(
          overCiRound(sources, "                  failure: { CiTimedOut: skip }\n"),
        )).default;

        // The same molecule, where the organism's CI loop still says person.
        const asking = (yield* loadedFrom(overCiRound(sources, ""))).default;

        const skipped = yield* observe(
          skipping,
          "implement",
          ciNeverSettles,
          IMPLEMENT_WORK_ITEM,
          void 0,
          settings,
        );

        const asked = yield* observe(
          asking,
          "implement",
          ciNeverSettles,
          IMPLEMENT_WORK_ITEM,
          void 0,
          settings,
        );

        expect(skipped.status).toBe("skipped");
        expect(asked.status).toBe("needs-human");
      }),
    60_000,
  );

  // The agent leaves its work uncommitted, so the push inside change.publish,
  // inside implement.attempt, raises NeedsHuman.
  const leavesUncommitted = () => {
    const fake = queued();
    fake.author.leaves.push("?? a.ts");

    return fake;
  };

  effect(
    "tells a person once of what a block inside a molecule raises",
    () =>
      Effect.gen(function* () {
        const flow = (yield* loaded).default;
        const run = yield* observe(flow, "implement", leavesUncommitted, IMPLEMENT_WORK_ITEM);

        expect(run.status).toBe("needs-human");
        expect(run.comments.filter((comment) => comment.includes("left uncommitted"))).toHaveLength(
          1,
        );
      }),
    60_000,
  );

  effect(
    "names the block inside a molecule that failed, not only the molecule",
    () =>
      Effect.gen(function* () {
        const sources = yield* layers;

        const failing = sources.organism.replace(
          "    failure: { NotFound: skip, NothingCommitted: person, PushRejected: person }",
          "    failure: { NeedsHuman: fail, NotFound: skip, NothingCommitted: person, PushRejected: person }",
        );

        const flow = (yield* loadedFrom({ ...sources, organism: failing })).default;
        const run = yield* observe(flow, "implement", leavesUncommitted, IMPLEMENT_WORK_ITEM);

        expect(run.status).toBe("failed");
        expect(run.summary).toContain("implement.attempt/change.publish/branch.push");
      }),
    60_000,
  );

  effect("refuses an error a scope names that nothing in it raises, or no error has", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const misspelt = sources.organism.replace(
        "failure: { NeedsHuman: person, Skip: skip, StepFailed: person }",
        "failure: { NeedHuman: person, NeedsHuman: person, Skip: skip, StepFailed: person }",
      );

      const stale = sources.organism.replace(
        "      questions:\n        as: asked\n",
        "      questions:\n        as: asked\n        failure: { CiTimedOut: person }\n",
      );

      expect(problemsOf(sources, [], misspelt)).toContain(
        "failure.NeedHuman: no error is named NeedHuman; did you mean NeedsHuman?",
      );
      expect(problemsOf(sources, [], stale)).toContain(
        "steps[1].on.questions.failure.CiTimedOut: nothing here can raise CiTimedOut: its steps raise",
      );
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
