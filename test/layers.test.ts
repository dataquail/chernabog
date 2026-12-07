// The implement organism (ADR 25), written over the molecules
// @chernabog/recipes ships in packages/recipes/molecules/, compiles to an ordinary flow file and runs each of
// the implement recipe's scenarios as the recipe does.

import { Chart, Compose, type Flow, Implement, Molecules } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import ts from "typescript";
import YAML from "yaml";

import { readRunHistoryHandler } from "../src/modules/runs/queries/read-run-history.handler.ts";
import implement from "./compiled-organisms/implement.ts";
import {
  IMPLEMENT_PARKING_SCENARIOS,
  IMPLEMENT_SCENARIOS,
  IMPLEMENT_WORK_ITEM,
  observe,
  queued,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";

const documentOf = (source: string) =>
  Result.getOrThrow(Compose.read(Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source))));

// The package the molecules in packages/recipes/molecules/ are from, at the
// major the organism names them by.
const RECIPES = {
  kind: "package",
  package: "@chernabog/recipes",
  major: 0,
  version: "0.8.0",
} as const;

const ATTEMPT = "@chernabog/recipes/implement.attempt@0";

const PUBLISH = "@chernabog/recipes/change.publish@0";

const CHECK = "@chernabog/recipes/change.check@0";

// A molecule of that package.
const moleculeOf = (source: string) => ({
  document: Schema.decodeUnknownSync(Molecules.MoleculeDocument)(
    Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source)),
  ),
  scope: RECIPES,
});

// The layers as @chernabog/recipes holds them: each molecule's source, and
// the organism's, in documents/.
const layers = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../packages/recipes", import.meta.url));
  const files = yield* fs.readDirectory(path.join(root, "molecules"));

  const molecules = yield* Effect.forEach(
    files.filter((file) => file.endsWith(".yaml")).toSorted(),
    (file) => fs.readFileString(path.join(root, "molecules", file)),
  );

  const organism = yield* fs.readFileString(path.join(root, "documents", "implement.yaml"));

  return { molecules, organism };
});

// The layers, and, in place of @chernabog/recipes' molecules, the molecule
// sources a compile is given.
type Layers = Effect.Success<typeof layers> & {
  readonly placed?: ReadonlyArray<Molecules.MoleculeSource>;
};

const jsonOf = (source: string) => Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source));

// The organism's flow file and its molecules' modules, or what's wrong, as a
// repo's compile makes them: from the organism and every molecule there is.
const compiled = (sources: Layers) =>
  Molecules.compileFlow({
    document: jsonOf(sources.organism),
    molecules:
      sources.placed ??
      sources.molecules.map((source, index) => ({
        origin: `molecules/${index}.yaml`,
        contents: jsonOf(source),
        scope: RECIPES,
      })),
  });

// What compiling these molecules, then this organism over them, says is wrong.
const problemsOf = (sources: Layers, extra: ReadonlyArray<string>, flow = sources.organism) =>
  Result.match(Molecules.compileMolecules([...sources.molecules, ...extra].map(moleculeOf)), {
    onFailure: (problems) => problems.map((problem) => `${problem.path}: ${problem.message}`),
    onSuccess: (modules) =>
      Compose.check(documentOf(flow), [], Molecules.libraryOf(modules)).map(
        (problem) => `${problem.path}: ${problem.message}`,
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

    // Beside the flow, as recipes compile writes them.
    const molecules = path.join(directory, "flows", "molecules");

    yield* fs.makeDirectory(molecules, { recursive: true });

    for (const module of modules) {
      yield* fs.writeFileString(path.join(molecules, module.module), module.source);
    }

    const file = path.join(directory, "flows", "implement.ts");

    yield* fs.writeFileString(file, flow);

    return {
      file,
      files: [file, ...modules.map((module) => path.join(molecules, module.module))],
    };
  });

const written = Effect.flatMap(layers, writtenFrom);

// What TypeScript says of written files, with the repo's settings.
const typeProblemsOf = (files: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = yield* path.fromFileUrl(new URL("..", import.meta.url));

    const options = ts.parseJsonConfigFileContent(
      ts.readConfigFile(path.join(root, "tsconfig.json"), (file) => ts.sys.readFile(file)).config,
      ts.sys,
      root,
    ).options;

    const program = ts.createProgram([...files], { ...options, noEmit: true });

    return files.flatMap((file) =>
      ts
        .getPreEmitDiagnostics(program, program.getSourceFile(file))
        .map(
          (diagnostic) =>
            `${file.split("/").slice(-2).join("/")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
        ),
    );
  });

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

// The organism with its CI loop reading by `use`, a reading that waits for
// CI to settle, in place of ci.read and the park while it pends: `failure`
// is what that step says of its errors, and with `scoped` the loop says CI
// that never settles goes to a person.
const awaitingCi = (organism: string, use: string, failure: string, scoped: boolean) => {
  const waiting = organism.replace(
    /( {8}- id: checks\n) {10}use: ci\.read\n( {10}in: [^\n]*\n)( {10}on:\n {12}clear:\n {14}steps:\n {16}- exit: clear\n) {12}pending:\n[\s\S]*?(?= {12}red:\n)/,
    `$1          use: ${use}\n$2${failure}$3`,
  );

  return Option.match(Option.liftPredicate(scoped, Boolean), {
    onNone: () => waiting,
    onSome: () =>
      waiting.replace(
        "  - id: ci\n    repeat:",
        "  - id: ci\n    failure: { CiTimedOut: person }\n    repeat:",
      ),
  });
};

// The organism with its CI loop reading through ci.round, saying at that step
// what CI that never settles means there. ci.round's red carries the checks
// that failed as a field of its own.
const overCiRound = (sources: Layers, failure: string) => ({
  molecules: [...sources.molecules, CI_ROUND],
  organism: awaitingCi(sources.organism, '"@chernabog/recipes/ci.round@0"', failure, true)
    .replace(
      "in: { round: round, failedChecks: failing }",
      "in: { round: round, failedChecks: failing.failedChecks }",
    )
    .replace(
      "                    failedChecks: failing\n",
      "                    failedChecks: failing.failedChecks\n",
    ),
});

// A run whose pull request's CI never settles.
const ciNeverSettles = () => {
  const fake = queued();
  fake.merge.ci = { state: "pending", waitingOn: ["test"] };

  return fake;
};

// The organism tells the issue the pull request's description, which it
// reads back with pr.read whether or not its run parked, where the recipe tells it the
// agent's summary, or, in a run that took the issue up after CI, a summary
// of its own: the recipe's run with that summary told as the description.
const RECIPE_SUMMARIES = [
  "Mentioned the change.",
  "CI passed after the job that opened it ended. The pull request says what changed and how it was tested.",
];

const toldTheBody = <A extends { readonly comments: ReadonlyArray<string> }>(
  run: A,
  body: string,
): A => ({
  ...run,
  comments: run.comments.map((comment) =>
    RECIPE_SUMMARIES.reduce((told, summary) => told.replace(summary, body), comment),
  ),
});

// The steps that park and take the claim again, named apart in each form.
const PARKING_STEP =
  /^(awaiting-(adopted-)?ci-\d+|await-[^:]+:.+|park-.+|claim-again|ready-wait-\d+|draft-read-\d+)$/;

// A claim's comment, which carries its marker.
const CLAIM_COMMENT = "<!-- chernabog-claim ";

// What a run that parks does apart from how: the steps that park and take
// the claim again by name, and the claim comment the recipe's later run
// posts again, where the organism's takes back only the claim's ref and
// markers (ADR 25, decision 13).
const parkingApart = <
  A extends { readonly steps: ReadonlyArray<string>; readonly comments: ReadonlyArray<string> },
>(
  run: A,
): A => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
  comments: run.comments.filter(
    (comment, at, all) =>
      !comment.includes(CLAIM_COMMENT) ||
      all.findIndex((each) => each.includes(CLAIM_COMMENT)) === at,
  ),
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

        expect(yield* typeProblemsOf(files)).toEqual([]);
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
input: { pr: PullRequestNumber, approved: Approved }
outcomes: { done: nothing }
steps:
  - id: landed
    use: pr.land
    in: { pr: input.pr, approved: input.approved }
    with: { method: squash }
  - return: done
`;

      const loops = `
molecule: bad.a
about: uses bad.b
input: { issue: IssueNumber }
outcomes: { done: nothing }
steps:
  - id: b
    use: ./bad.b
    in: { issue: input.issue }
  - return: done
---
molecule: bad.b
about: uses bad.a
input: { issue: IssueNumber }
outcomes: { done: nothing }
steps:
  - id: a
    use: ./bad.a
    in: { issue: input.issue }
  - return: done
`;

      expect(problemsOf(sources, [ends])).toContain(
        "a molecule never ends its run: it returns, and its caller decides",
      );
      expect(problemsOf(sources, [parks])).toContain(
        "pr.land waits for the flow's trigger to wake it, which only an organism does: park there instead",
      );
      expect(problemsOf(sources, loops.split("---"))).toContain(
        "molecules can't use themselves: @chernabog/recipes/bad.a@0 → @chernabog/recipes/bad.b@0 → @chernabog/recipes/bad.a@0",
      );
    }),
  );

  effect("takes an optional input only where a caller may leave it out", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // Wired where a block must be given it; returned; and declared both ways.
      const required = `
molecule: opt.required
about: gates a worktree it may not be given
input: { worktree?: WorktreePath }
outcomes: { done: nothing }
steps:
  - id: gate
    use: gate.local
    in: { worktree: input.worktree }
  - return: done
`;

      const returned = `
molecule: opt.returned
about: returns a scope it may not be given
input: { worktree: WorktreePath, scope?: StepScope }
outcomes: { done: the scope }
steps:
  - id: gate
    use: gate.local
    in: { worktree: input.worktree, scope: input.scope }
  - return: done
    with: { scope: input.scope }
`;

      const twice = `
molecule: opt.twice
about: declares its worktree twice
input: { worktree: WorktreePath, worktree?: WorktreePath }
outcomes: { done: nothing }
steps:
  - id: gate
    use: gate.local
    in: { worktree: input.worktree }
  - return: done
`;

      expect(problemsOf(sources, [required])).toContain(
        "input.worktree: is optional, so gate.local's worktree, which it must be given, can't take it",
      );
      expect(problemsOf(sources, [returned])).toContain(
        "input.scope: is optional, so return done can't give it as scope",
      );
      expect(problemsOf(sources, [twice])).toContain(
        "input.worktree?: worktree is declared twice, optional and not: keep one",
      );
    }),
  );

  effect("records a body moved into a molecule of its own as the same contract", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // change.publish as it was before change.check: the gate and the push
      // its own steps.
      const before = sources.molecules.map((text) =>
        text.replace(
          /(\nmolecule: change\.publish\n[\s\S]*?)\nsteps:\n[\s\S]*$/,
          `$1
steps:
  - id: gate
    use: gate.local
    in: { worktree: input.worktree }
  - id: push
    use: branch.push
    in: { worktree: input.worktree, branch: input.branch, base: input.base, committed: input.committed }
  - id: opened
    use: pr.open
    in: { issue: input.issue, outcome: input.outcome, queued: input.queued, base: input.base, pushed: push.pushed }
  - return: opened
    with: { pr: opened }
`,
        ),
      );

      const contractOf = (molecules: ReadonlyArray<string>) =>
        Option.getOrThrow(
          Option.fromUndefinedOr(
            Result.getOrThrow(compiled({ ...sources, molecules: [...molecules] })).contracts[
              PUBLISH
            ]?.contract,
          ),
        );

      expect(before).not.toEqual(sources.molecules);
      expect(Molecules.contractChanges(contractOf(before), contractOf(sources.molecules))).toEqual({
        breaking: [],
        growth: [],
      });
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

      expect(problemsOf(sources, [named("change.publish")])).toContain(
        `${PUBLISH}: is another molecule's name too`,
      );
      expect(problemsOf(sources, [named("change/publish")])).toContain(
        "@chernabog/recipes/change/publish@0: must be a molecule name: a lowercase letter or digit, then lowercase letters, digits, ., _ and -",
      );
      // Its module's file would be another's on a file system that ignores case.
      expect(problemsOf(sources, [named("Change.publish")])).toContain(
        "@chernabog/recipes/Change.publish@0: must be a molecule name: a lowercase letter",
      );
      // A flow names a molecule by its package, so an atom's name, or one
      // that reads as another once it is code, is no clash.
      expect(problemsOf(sources, [named("gate.local"), named("change-publish")])).toBe("");
    }),
  );

  effect("a molecule is usable only where its compile is passed in", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const modules = Result.getOrThrow(
        Molecules.compileMolecules(sources.molecules.map(moleculeOf)),
      );

      // Compiling molecules leaves nothing behind for a later compile to find.
      expect(modules.length).toBe(sources.molecules.length);

      const without = Compose.check(documentOf(sources.organism)).map((problem) => problem.message);

      expect(
        without.some((message) =>
          message.startsWith("no molecule named implement.attempt in @chernabog/recipes@0"),
        ),
      ).toBe(true);
      expect(Compose.check(documentOf(sources.organism), [], Molecules.libraryOf(modules))).toEqual(
        [],
      );
    }),
  );

  effect("compiles only the molecules an organism reaches, and says where a problem is", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const unused = `
molecule: unused
about: no organism uses it
input: { worktree: Worktree }
outcomes: { done: nothing }
steps:
  - return: nowhere
`;

      const source = (origin: string, text: string) => ({
        origin,
        contents: jsonOf(text),
        scope: RECIPES,
      });

      const reached = Result.getOrThrow(
        Molecules.compileFlow({
          document: jsonOf(sources.organism),
          molecules: [
            ...sources.molecules.map((text, index) => source(`m${index}.yaml`, text)),
            source("unused.yaml", unused),
          ],
        }),
      );

      // The broken molecule no step reaches is never compiled.
      expect(reached.modules.map((each) => each.module)).toEqual([
        "@chernabog+recipes+change.check@0.ts",
        "@chernabog+recipes+change.publish@0.ts",
        "@chernabog+recipes+implement.attempt@0.ts",
      ]);
      expect(reached.flow).toContain(
        'from "./molecules/@chernabog+recipes+implement.attempt@0.ts"',
      );

      // The repo's own molecule of a package's name is another molecule.
      const beside = Molecules.compileFlow({
        document: jsonOf(sources.organism),
        molecules: [
          ...sources.molecules.map((text, index) => source(`m${index}.yaml`, text)),
          {
            origin: ".chernabog/molecules/change.publish.yaml",
            contents: jsonOf(sources.molecules[0] ?? ""),
          },
        ],
      });

      expect(Result.isSuccess(beside)).toBe(true);

      const twice = Molecules.compileFlow({
        document: jsonOf(sources.organism),
        molecules: [
          ...sources.molecules.map((text, index) => source(`m${index}.yaml`, text)),
          source("again.yaml", sources.molecules[0] ?? ""),
        ],
      });

      // Two a flow would use by one name are refused.
      expect(
        Result.getFailure(twice).pipe(Option.map((found) => found.map((each) => each.origin))),
      ).toEqual(Option.some(["m0.yaml", "again.yaml"]));

      const broken = Molecules.compileFlow({
        document: jsonOf(sources.organism),
        molecules: sources.molecules.map((text, index) =>
          source(`m${index}.yaml`, text.replace("use: gate.local", "use: gate.nowhere")),
        ),
      });

      // A molecule's problem is in its own file, at its path there.
      expect(Result.getFailure(broken)).toEqual(
        Option.some([expect.objectContaining({ origin: "m0.yaml", path: "steps[0].use" })]),
      );
    }),
  );

  effect("a molecule's contract says what each way out does", () =>
    Effect.gen(function* () {
      const handed = `
molecule: attempt.handed
about: Implements the issue and hands its pull request off.
input: { issue: IssueNumber, queued: queued, branch: BranchName, base: Option<BaseBranch> }
outcomes:
  asked: what the agent asked
  handed: the hand-off
steps:
  - id: attempt
    use: ./implement.attempt
    in: { issue: input.issue, queued: input.queued, branch: input.branch, base: input.base }
    on:
      questions:
        as: asked
        steps:
          - return: asked
            with: { outcome: asked.outcome }
      opened:
        as: work
        steps:
          - id: handedOff
            use: issue.handOff
            in: { issue: input.issue, pr: work.pr, summary: work.outcome.summary }
  - return: handed
`;

      const modules = Result.getOrThrow(
        Molecules.compileMolecules([...(yield* layers).molecules, handed].map(moleculeOf)),
      );

      const contract = modules.find(
        (each) => each.name === "@chernabog/recipes/attempt.handed@0",
      )?.contract;

      // The hand-off is done only on the way out by handed; the questions are
      // left to ask on the way out by asked.
      expect(contract?.closes).toEqual([]);
      expect(contract?.closesOn).toEqual({ asked: [], handed: ["hand-off"] });
      expect(contract?.opensOn).toEqual({ asked: ["ask-questions"], handed: [] });
    }),
  );

  // A molecule that implements the issue and hands its pull request off, but
  // only when it opened as a draft.
  const MAYBE_HANDED = `
molecule: attempt.maybe
about: Implements the issue, handing a draft pull request off.
input: { issue: IssueNumber, queued: queued, branch: BranchName, base: Option<BaseBranch> }
outcomes:
  asked: what the agent asked
  opened: the change
steps:
  - id: attempt
    use: ./implement.attempt
    in: { issue: input.issue, queued: input.queued, branch: input.branch, base: input.base }
    on:
      questions:
        as: asked
        steps:
          - return: asked
            with: { outcome: asked.outcome }
      opened:
        as: work
        steps:
          - id: handedOff
            use: issue.handOff
            if: work.pr.draft
            in: { issue: input.issue, pr: work.pr, summary: work.outcome.summary }
  - return: opened
`;

  effect("a step that may not run does nothing on the way out past it", () =>
    Effect.gen(function* () {
      const modules = Result.getOrThrow(
        Molecules.compileMolecules([...(yield* layers).molecules, MAYBE_HANDED].map(moleculeOf)),
      );

      const contract = modules.find(
        (each) => each.name === "@chernabog/recipes/attempt.maybe@0",
      )?.contract;

      expect(contract?.closes).toEqual([]);
      expect(contract?.closesOn).toEqual({ asked: [], opened: [] });
    }),
  );

  effect("an outcome a step leaves unrouted does what its way out does", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const handed = `
molecule: attempt.handed
about: Implements the issue and hands its pull request off.
input: { issue: IssueNumber, queued: queued, branch: BranchName, base: Option<BaseBranch> }
outcomes:
  asked: what the agent asked
  handed: the hand-off
steps:
  - id: attempt
    use: ./implement.attempt
    in: { issue: input.issue, queued: input.queued, branch: input.branch, base: input.base }
    on:
      questions:
        as: asked
        steps:
          - return: asked
            with: { outcome: asked.outcome }
      opened:
        as: work
        steps:
          - id: handedOff
            use: issue.handOff
            in: { issue: input.issue, pr: work.pr, summary: work.outcome.summary }
  - return: handed
`;

      // Its handed way out falls through to the return, having handed off.
      const outer = `
molecule: attempt.outer
about: Implements the issue through attempt.handed.
input: { issue: IssueNumber, queued: queued, branch: BranchName, base: Option<BaseBranch> }
outcomes:
  asked: what the agent asked
  handed: the hand-off
steps:
  - id: inner
    use: ./attempt.handed
    in: { issue: input.issue, queued: input.queued, branch: input.branch, base: input.base }
    on:
      asked:
        as: asked
        steps:
          - return: asked
            with: { outcome: asked.outcome }
  - return: handed
`;

      const modules = Result.getOrThrow(
        Molecules.compileMolecules([...sources.molecules, handed, outer].map(moleculeOf)),
      );

      expect(
        modules.find((each) => each.name === "@chernabog/recipes/attempt.outer@0")?.contract
          .closesOn,
      ).toEqual({
        asked: [],
        handed: ["hand-off"],
      });
    }),
  );

  effect("says a molecule document that names no molecule at its own file", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const nameless = Molecules.compileFlow({
        document: jsonOf(sources.organism),
        molecules: [
          ...sources.molecules.map((text, index) => ({
            origin: `m${index}.yaml`,
            contents: jsonOf(text),
          })),
          { origin: "typo.yaml", contents: jsonOf(MAYBE_HANDED.replace("molecule:", "molecul:")) },
        ],
      });

      expect(Result.getFailure(nameless)).toEqual(
        Option.some([expect.objectContaining({ origin: "typo.yaml", path: "molecule" })]),
      );
    }),
  );

  effect("a chart collapses a molecule into one box, its outcomes its edges", () =>
    Effect.gen(function* () {
      const { plan } = yield* loaded;

      expect(Object.keys(plan.molecules ?? {})).toEqual([CHECK, PUBLISH, ATTEMPT]);
      expect(plan.molecules?.[PUBLISH]?.version).toBe("0.8.0");

      const open = Chart.mermaid(plan);
      const shut = Chart.mermaid(plan, { collapsed: ["attempt/published"] });
      const all = Chart.mermaid(plan, { collapsed: "all" });

      expect(open.nodes.has("attempt/published/check/gate")).toBe(true);
      expect(shut.nodes.has("attempt/published/check/gate")).toBe(false);
      expect(shut.nodes.has("attempt/published")).toBe(true);
      expect(shut.nodes.has("attempt/worktree")).toBe(true);
      expect(shut.text).toContain(`attempt_published_box[["${PUBLISH} · published"]]`);
      expect(all.nodes.has("attempt/worktree")).toBe(false);
      expect(all.text).toContain("attempt_box -->|questions|");
      expect(all.text).toContain("attempt_box -->|opened|");
      // A node a run records inside a collapsed molecule is drawn at its call.
      expect(Chart.shownAt(all.nodes, "attempt/published/check/gate")).toEqual(
        Option.some("attempt"),
      );
      expect(Chart.shownAt(open.nodes, "attempt/published/check/gate")).toEqual(
        Option.some("attempt/published/check/gate"),
      );
    }),
  );

  effect("a plan's hash covers its molecules' bodies", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const hashOf = (molecules: ReadonlyArray<string>) =>
        Result.getOrThrow(
          Result.map(Molecules.compileMolecules(molecules.map(moleculeOf)), (modules) =>
            Compose.plan(documentOf(sources.organism), Molecules.libraryOf(modules)),
          ),
        ).hash;

      const before = hashOf(sources.molecules);

      const after = hashOf(
        sources.molecules.map((text) => text.replace("id: gate", "id: checked")),
      );

      expect(after).not.toBe(before);
      expect(hashOf(sources.molecules)).toBe(before);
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

      const attempt = modules.find((each) => each.name === ATTEMPT);
      const block = attempt?.contract;

      // What all its blocks suit: none of them leans on an issue's scope alone.
      expect(block?.suits).toEqual(Option.some(["epic", "issue", "spec"]));
      expect(attempt?.atoms).toEqual([
        "worktree.prepare",
        "agent.implement",
        "gate.local",
        "branch.push",
        "pr.open",
      ]);
      // The agent's questions leave them to ask, and the pull request a hand-off.
      expect(block?.opensOn).toEqual({ questions: ["ask-questions"], opened: ["hand-off"] });
      // Nothing it opens is done on its way out.
      expect(block?.closes).toEqual([]);
      expect(block?.closesOn).toEqual({ questions: [], opened: [] });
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

      // CI clear, the run ends without handing the pull request off.
      const handOff = `          - id: handedOff
            use: issue.handOff
            in: { issue: trigger.issue, pr: opened, summary: opened.description }
          - end: done
            summary: handedOff`;

      expect(sources.organism).toContain(handOff);

      const noHandOff = sources.organism.replace(
        handOff,
        `          - end: done
            summary: opened.description`,
      );

      expect(problemsOf(sources, [], noHandOff)).toContain("with hand-off not done");
    }),
  );

  effect("the steps after a molecule read the one outcome it left unrouted, narrowed to it", () =>
    Effect.gen(function* () {
      const { flow } = Result.getOrThrow(compiled(yield* layers));
      const guard = flow.indexOf('if (attempt.$outcome !== "opened")');

      expect(guard).toBeGreaterThan(-1);
      // Nothing reads attempt.pr before the guard has narrowed attempt to it:
      // a park's source names what it carried only as text.
      expect(flow.search(/[^"]attempt\.pr/)).toBeGreaterThan(guard);
    }),
  );

  effect("what every outcome carries is failure context before the branches", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // Both its outcomes bind the pull request.
      const checked = `
molecule: pr.checked
about: Reads the pull request's CI once.
input: { pr: PullRequestNumber, round: the round }
outcomes:
  clear: the pull request
  red: the pull request
steps:
  - id: checks
    use: ci.await
    in: { pr: input.pr, round: input.round }
    on:
      clear:
        steps:
          - return: clear
            with: { pr: input.pr }
  - return: red
    with: { pr: input.pr }
`;

      // Clear hands off, where an error has the pull request to tell; red
      // goes on to the CI loop, reading checked as red.
      const organism = sources.organism
        .replace(
          "  pr: [adopted.number, attempt.pr.number]",
          "  pr: [adopted.number, attempt.pr.number, checked.pr]",
        )
        .replace(
          "  - id: ci\n",
          `  - id: checked
    use: "@chernabog/recipes/pr.checked@0"
    in: { pr: attempt.pr.number, round: attempt.pr.number }
    failure: { CiTimedOut: person }
    on:
      clear:
        steps:
          - id: handedEarly
            use: issue.handOff
            in: { issue: trigger.issue, pr: attempt.pr, summary: attempt.outcome.summary }
          - end: done
            summary: handedEarly
  - id: ci\n`,
        );

      const { flow } = Result.getOrThrow(
        compiled({ molecules: [...sources.molecules, checked], organism }),
      );

      const call = flow.indexOf("const checked = ");
      // Before the CI loop's park, a run that takes the issue up there has
      // passed it, with only what it carried.
      const context = flow.indexOf("failureContext.pr = Option.fromUndefinedOr(checked.pr);", call);
      const branch = flow.indexOf('PlanNodes.branched("checked"', call);

      expect(call).toBeGreaterThan(-1);
      expect(context).toBeGreaterThan(call);
      expect(context).toBeLessThan(branch);
    }),
  );

  effect("a molecule reads the outcome its call left unrouted when the rest return", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const flat = `
molecule: attempt.flat
about: Implements the issue and hands its pull request off.
input: { issue: IssueNumber, queued: queued, branch: BranchName, base: Option<BaseBranch> }
outcomes:
  asked: what the agent asked
  handed: the hand-off
steps:
  - id: attempt
    use: ./implement.attempt
    in: { issue: input.issue, queued: input.queued, branch: input.branch, base: input.base }
    on:
      questions:
        as: asked
        steps:
          - return: asked
            with: { outcome: asked.outcome }
  - id: handedOff
    use: issue.handOff
    in: { issue: input.issue, pr: attempt.pr, summary: attempt.outcome.summary }
  - return: handed
`;

      const modules = Result.getOrThrow(
        Molecules.compileMolecules([...sources.molecules, flat].map(moleculeOf)),
      );

      const module = modules.find((each) => each.name === "@chernabog/recipes/attempt.flat@0");

      expect(module?.source).toContain('if (attempt.$outcome !== "opened")');
      expect(module?.contract.closesOn).toEqual({ asked: [], handed: ["hand-off"] });
    }),
  );

  effect("an outcome the molecule's author says to route is routed, though the rest leave", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // Only implement.attempt has the agent's questions as an outcome.
      const chosen = sources.molecules.map((source) =>
        source.replace("outcomes:\n  questions:", "mustRoute: [opened]\noutcomes:\n  questions:"),
      );

      expect(problemsOf({ ...sources, molecules: chosen }, [])).toContain(
        "@chernabog/recipes/implement.attempt@0 can come to opened, and this doesn't say what then",
      );
    }),
  );

  effect("an outcome left unrouted is refused while a branch it routes may fall through", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // The questions branch no longer ends the run, so attempt may come
      // past it with questions asked and no pull request.
      const fallsThrough = sources.organism.replace(
        /( {10}- id: told\n {12}use: issue\.askClarification\n(?: {12}.*\n)*?)( {10}- end: [^\n]*\n(?: {12}.*\n)*)/,
        "$1",
      );

      expect(fallsThrough).not.toBe(sources.organism);
      expect(problemsOf(sources, [], fallsThrough)).toContain(
        "@chernabog/recipes/implement.attempt@0 can come to opened, and this doesn't say what then",
      );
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

    const chart = Chart.mermaid({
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
      molecules: {
        ship: { version: "local", contract: "", body: "", steps: [onCondition(merge("merged"))] },
      },
    });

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

      // Read by ci.await, which waits for CI in the run, where nothing says
      // what CI that never settles means.
      const unsaid = awaitingCi(sources.organism, "ci.await", "", false);

      expect(unsaid).toContain("use: ci.await");

      expect(problemsOf(sources, [], unsaid)).toContain(
        "steps[2].repeat.steps[0]: ci.await can raise CiTimedOut, and nothing says what that means: give failure.CiTimedOut as person, told, skip or fail on this step, on the repeat ci or at the top of the flow",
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
          "@chernabog/recipes/bad.says@0: steps[0].failure: a molecule says nothing of what an error means: its errors pass through it, and its organism says",
        );

        const asked = Result.getOrThrow(
          Molecules.compileMolecules([...sources.molecules, passing].map(moleculeOf)),
        ).find((each) => each.name === "@chernabog/recipes/asking@0");

        expect(asked?.contract.raises).toEqual(["NeedsHuman", "Skip", "StepFailed"]);
      }),
  );

  effect("a molecule claims its run's item as the claiming block in it does, and no other", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const claimed = `
molecule: claimed.attempt
about: Claims the issue and implements it.
input: { issue: IssueNumber, queued: queued }
outcomes:
  asked: what the agent asked
  opened: the pull request
steps:
  - id: claim
    use: issue.claim
    in: { issue: input.issue, queued: input.queued }
  - id: attempt
    use: ./implement.attempt
    in: { issue: input.issue, queued: input.queued, branch: claim.branch, base: claim.base }
    on:
      questions:
        as: asked
        steps:
          - return: asked
            with: { outcome: asked.outcome }
  - return: opened
    with: { pr: attempt.pr }
`;

      const modules = Result.getOrThrow(
        Molecules.compileMolecules([...sources.molecules, claimed].map(moleculeOf)),
      );

      const claimsOf = (name: string) =>
        modules.find((each) => each.name === name)?.contract.claims;

      expect(claimsOf("@chernabog/recipes/claimed.attempt@0")).toEqual(
        Option.some({ item: "issue", keepOn: [] }),
      );
      expect(claimsOf(ATTEMPT)).toEqual(Option.none());
    }),
  );

  effect("a molecule's contract carries what it can raise", () =>
    Effect.gen(function* () {
      const modules = Result.getOrThrow(
        Molecules.compileMolecules((yield* layers).molecules.map(moleculeOf)),
      );

      expect(modules.find((each) => each.name === PUBLISH)?.contract.raises).toEqual([
        "NeedsHuman",
        "NothingCommitted",
        "PushRejected",
        "Skip",
        "StepFailed",
      ]);
      expect(modules.find((each) => each.name === ATTEMPT)?.contract.raises).toEqual([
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
          overCiRound(sources, "          failure: { CiTimedOut: skip }\n"),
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
          `    use: "${ATTEMPT}"\n`,
          `    use: "${ATTEMPT}"\n    failure: { NeedsHuman: fail }\n`,
        );

        const flow = (yield* loadedFrom({ ...sources, organism: failing })).default;
        const run = yield* observe(flow, "implement", leavesUncommitted, IMPLEMENT_WORK_ITEM);

        expect(run.status).toBe("failed");
        expect(run.summary).toContain(
          "@chernabog/recipes/implement.attempt@0/@chernabog/recipes/change.publish@0/@chernabog/recipes/change.check@0/branch.push",
        );
      }),
    60_000,
  );

  effect("refuses an error a scope names that nothing in it raises, or no error has", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const misspelt = sources.organism.replace(
        "  NeedsHuman: person\n",
        "  NeedHuman: person\n  NeedsHuman: person\n",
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

        // The plan carries its molecules' plans, which the chart expands.
        const chart = Chart.mermaid(plan);

        const recorded = new Set<string>();

        for (const scenario of [...IMPLEMENT_SCENARIOS, ...IMPLEMENT_PARKING_SCENARIOS]) {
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
        // Inside the molecules too, nested: the gate inside change.check inside
        // change.publish inside attempt.
        expect(recorded.has("attempt/published/check/gate")).toBe(true);
      }),
    120_000,
  );

  for (const scenario of [...IMPLEMENT_SCENARIOS, ...IMPLEMENT_PARKING_SCENARIOS]) {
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
          did(fromRecipe);

          const told = toldTheBody(fromRecipe, Implement.descriptionOf(fromOrganism.pullBody));

          if (Option.isNone(Option.fromUndefinedOr(wake))) {
            expect(fromOrganism).toEqual(told);

            return;
          }

          expect(parkingApart(fromOrganism)).toEqual(parkingApart(told));

          // Where the recipe parks on CI, the organism parks on its phase
          // (which phases, compared above, names) and takes the claim again,
          // posting no claim comment of its own.
          if (fromRecipe.steps.some((step) => /^awaiting-ci-\d+$/.test(step))) {
            expect(fromOrganism.steps.filter((step) => step.startsWith("park-"))).toHaveLength(1);
            expect(fromOrganism.steps).toContain("claim-again");
            expect(
              fromOrganism.comments.filter((comment) => comment.includes(CLAIM_COMMENT)),
            ).toHaveLength(1);
          }
        }),
      60_000,
    );
  }
});

// The molecules of a package `acme-ci` at a major: @chernabog/recipes' own,
// released there at `version`, with `change` made to their text.
const acme = (
  sources: Layers,
  major: number,
  version: string,
  change: (text: string) => string = (text) => text,
): ReadonlyArray<Molecules.MoleculeSource> =>
  sources.molecules.map((text, index) => ({
    origin: `acme-ci@${major}/molecules/${index}.yaml`,
    contents: jsonOf(change(text)),
    scope: { kind: "package", package: "acme-ci", major, version },
  }));

// The organism over acme-ci's implement.attempt at `major`.
const attemptAt = (organism: string, major: number) =>
  organism.replace(`use: "${ATTEMPT}"`, `use: acme-ci/implement.attempt@${major}`);

// The organism with its main path on implement.attempt@3 and, where the claim
// adopts a pull request, a branch of its own on implement.attempt@2 instead.
// Its CI is the main path's.
const ADOPTED_STEPS =
  /( {6}adopted:\n {8}as: adopted\n)( {8}steps:\n)[\s\S]*?( {2}- id: attempt\n)/;

const onTwoMajors = (organism: string) =>
  attemptAt(organism, 3).replace(
    ADOPTED_STEPS,
    `$1$2          - id: earlier
            use: acme-ci/implement.attempt@2
            in: { issue: trigger.issue, queued: trigger.queued, branch: claim.branch, base: claim.base }
            on:
              questions:
                as: askedEarlier
                steps:
                  - id: toldEarlier
                    use: issue.askClarification
                    in: { issue: trigger.issue, outcome: askedEarlier.outcome, queued: trigger.queued }
                    failure: { NeedsHuman: told }
                  - end: needs-human
                    reason: toldEarlier
              opened:
                as: earlierWork
                steps:
                  - id: handedEarlier
                    use: issue.handOff
                    in: { issue: trigger.issue, pr: earlierWork.pr, summary: earlierWork.outcome.summary }
                  - end: done
                    summary: handedEarlier
$3`,
  );

describe("molecules at majors (ADR 25, decision 7)", () => {
  effect(
    "two majors of a molecule on different branches compile, type-check, run and chart",
    () =>
      Effect.gen(function* () {
        const sources = yield* layers;

        const both: Layers = {
          ...sources,
          organism: onTwoMajors(sources.organism),
          placed: [...acme(sources, 2, "2.4.0"), ...acme(sources, 3, "3.0.1")],
        };

        expect(onTwoMajors(sources.organism)).toContain("acme-ci/implement.attempt@2");

        const flow = Result.getOrThrow(compiled(both));

        expect(flow.modules.map((each) => each.module)).toEqual([
          "acme-ci+change.check@2.ts",
          "acme-ci+change.publish@2.ts",
          "acme-ci+implement.attempt@2.ts",
          "acme-ci+change.check@3.ts",
          "acme-ci+change.publish@3.ts",
          "acme-ci+implement.attempt@3.ts",
        ]);

        const { files } = yield* writtenFrom(both);

        expect(yield* typeProblemsOf(files)).toEqual([]);

        const { default: overBoth, plan } = yield* loadedFrom(both);

        expect(
          Object.entries(plan.molecules ?? {}).map(([name, each]) => [name, each.version]),
        ).toEqual([
          ["acme-ci/change.check@2", "2.4.0"],
          ["acme-ci/change.check@3", "3.0.1"],
          ["acme-ci/change.publish@2", "2.4.0"],
          ["acme-ci/change.publish@3", "3.0.1"],
          ["acme-ci/implement.attempt@2", "2.4.0"],
          ["acme-ci/implement.attempt@3", "3.0.1"],
        ]);

        // Each branch's call opens into its own major's steps.
        const chart = Chart.mermaid(plan);

        expect(chart.nodes.has("attempt/published/check/gate")).toBe(true);
        expect(chart.nodes.has("earlier/published/check/gate")).toBe(true);

        const visited: Array<string> = [];

        const run = yield* observe(
          overBoth,
          "implement",
          () => queued(),
          IMPLEMENT_WORK_ITEM,
          void 0,
          {},
          (each) =>
            readRunHistoryHandler({ runId: each.id }).pipe(
              Effect.orDie,
              Effect.map((history) => {
                for (const visit of history.nodes ?? []) {
                  visited.push(visit.node.id);
                }
              }),
            ),
        );

        expect(run.status).toBe("done");
        expect(visited).toContain("attempt/published/check/gate");
      }),
    120_000,
  );

  effect("on one path, two majors of a molecule take the same step names, and are refused", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      const onePath = attemptAt(sources.organism, 3).replace(
        "  - id: attempt\n",
        `  - id: earlier
    use: acme-ci/implement.attempt@2
    in: { issue: trigger.issue, queued: trigger.queued, branch: claim.branch, base: claim.base }
    on:
      questions:
        steps:
          - end: needs-human
            reason: earlier
  - id: attempt
`,
      );

      const refused = compiled({
        ...sources,
        organism: onePath,
        placed: [...acme(sources, 2, "2.4.0"), ...acme(sources, 3, "3.0.1")],
      });

      expect(
        Result.getFailure(refused).pipe(
          Option.map((problems) => problems.map((problem) => problem.message).join("\n")),
          Option.getOrElse(() => ""),
        ),
      ).toContain(
        "acme-ci/implement.attempt@3 runs on one path with acme-ci/implement.attempt@2, and their step names would collide",
      );
    }),
  );

  effect("a body-only fix changes the plan hash of exactly the flows that use it", () =>
    Effect.gen(function* () {
      const sources = yield* layers;

      // Two flows: one over acme-ci@2, one over @chernabog/recipes.
      const hashes = (acmeMolecules: ReadonlyArray<Molecules.MoleculeSource>) => {
        const placed = [
          ...acmeMolecules,
          ...sources.molecules.map((text, index) => ({
            origin: `molecules/${index}.yaml`,
            contents: jsonOf(text),
            scope: RECIPES,
          })),
        ];

        const hashOf = (organism: string) =>
          Result.getOrThrow(
            Result.map(
              Molecules.compileFlow({ document: jsonOf(organism), molecules: placed }),
              (each) => each.flow,
            ),
          );

        return {
          acme: hashOf(attemptAt(sources.organism, 2)).match(/"hash":"(\w+)"/)?.[1],
          recipes: hashOf(sources.organism).match(/"hash":"(\w+)"/)?.[1],
        };
      };

      const before = hashes(acme(sources, 2, "2.0.0"));

      // A release that changes no body is the same plan.
      expect(hashes(acme(sources, 2, "2.0.1"))).toEqual(before);

      const fixed = hashes(
        acme(sources, 2, "2.1.0", (text) => text.replace("id: gate", "id: checked")),
      );

      expect(fixed.acme).not.toBe(before.acme);
      expect(fixed.recipes).toBe(before.recipes);
    }),
  );

  effect("a contract changed within a major fails the compile, naming the change", () =>
    Effect.gen(function* () {
      const sources = yield* layers;
      const organism = jsonOf(attemptAt(sources.organism, 2));

      const first = Result.getOrThrow(
        Molecules.compileFlow({ document: organism, molecules: acme(sources, 2, "2.0.0") }),
      );

      expect(Object.keys(first.contracts)).toEqual([
        "acme-ci/change.check@2",
        "acme-ci/change.publish@2",
        "acme-ci/implement.attempt@2",
      ]);
      expect(first.notices).toEqual([]);

      const PUBLISHED = "acme-ci/change.publish@2";

      const recorded = (
        change: (contract: Molecules.RecordedContract) => Molecules.RecordedContract,
      ) => ({
        ...first.contracts,
        [PUBLISHED]: {
          version: "2.0.0",
          contract: change(first.contracts[PUBLISHED].contract),
        },
      });

      // As if 2.0.0 had an outcome, and raised less, than 2.1.0 has.
      const broken = Molecules.compileFlow({
        document: organism,
        molecules: acme(sources, 2, "2.1.0"),
        recorded: recorded((contract) => ({
          ...contract,
          outcomes: { ...contract.outcomes, closed: "the pull request was closed" },
          raises: contract.raises.filter((error) => error !== "PushRejected"),
        })),
      });

      expect(Result.getFailure(broken)).toEqual(
        Option.some([
          {
            origin: "acme-ci@2/molecules/1.yaml",
            path: "molecule",
            message:
              "acme-ci/change.publish@2 changed its contract within major 2, from 2.0.0 to 2.1.0: outcome closed removed; it raises PushRejected, which its callers must say the meaning of. A change like this is released as major 3",
          },
        ]),
      );

      // What only grows it compiles, and is said.
      const grown = Result.getOrThrow(
        Molecules.compileFlow({
          document: organism,
          molecules: acme(sources, 2, "2.1.0"),
          recorded: recorded((contract) => ({ ...contract, about: "an older description" })),
        }),
      );

      expect(grown.notices.map((each) => each.message)).toEqual([
        "acme-ci/change.publish@2 grew its contract, from 2.0.0 to 2.1.0: it is described differently",
      ]);
    }),
  );

  test("a flow names a molecule by its package and major, or ./ for the repo's own", () => {
    expect(Molecules.parseReference("acme-ci/change.publish@2")).toEqual(
      Option.some({ kind: "package", package: "acme-ci", molecule: "change.publish", major: 2 }),
    );
    expect(Molecules.parseReference("@chernabog/recipes/implement.attempt@0")).toEqual(
      Option.some({
        kind: "package",
        package: "@chernabog/recipes",
        molecule: "implement.attempt",
        major: 0,
      }),
    );
    expect(Molecules.parseReference("./change.publish")).toEqual(
      Option.some({ kind: "local", molecule: "change.publish" }),
    );
    expect(Molecules.parseReference("acme-ci/change.publish")).toEqual(Option.none());
    expect(Molecules.parseReference("acme-ci/change.publish@^2")).toEqual(Option.none());
    expect(Molecules.parseReference("ci.await")).toEqual(Option.none());
    expect(
      Molecules.aliasesNamed([
        "acme-ci/change.publish@3",
        "./mine",
        "acme-ci/ci.round@2",
        "acme-ci/change.publish@3",
        "gate.local",
      ]),
    ).toEqual(["acme-ci@2", "acme-ci@3"]);
  });

  test("a molecule's import is one no other name spells", () => {
    expect(Compose.moleculeImport("a-b/c@1")).not.toBe(Compose.moleculeImport("a_b/c@1"));
    expect(Compose.moleculeImport("./a.b")).not.toBe(Compose.moleculeImport("./a_b"));
  });
});
