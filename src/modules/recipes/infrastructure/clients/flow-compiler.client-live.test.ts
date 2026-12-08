import { printJson } from "@chernabog/core";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { effectAtHomeWith } from "../../../../../test/effect-test.ts";
import { Exec } from "../../../../platform/exec.ts";
import { FlowCompilerClient } from "../../domain/ports/clients/flow-compiler.client.ts";
import {
  diagnosticsOf,
  FlowCompilerClientLive,
  notCheckedBecause,
  pathKeys,
  pathOfLine,
  positionOf,
} from "./flow-compiler.client-live.ts";

const atHome = effectAtHomeWith(Exec.layer);

const TIMEOUT = 120_000;

const REVIEW_DOCUMENT = `flow: review
subject: pull-request
trigger:
  - use: review.requested
steps:
  - id: review
    use: review.round
    in: { pr: trigger.pr }
    with: { round: 1, role: reviewer }
    on:
      approve:
        as: verdict
        steps:
          - id: land
            use: pr.land
            in: { pr: trigger.pr, approved: verdict.approved }
            with: { method: squash }
          - end: done
            summary: land
      changes:
        steps:
          - end: done
            summary: review.changesAsked
failure:
  NeedsHuman: told
  NotFound: skip
  PersonTold: told
  PullRequestClosed: skip
  Skip: skip
  StepFailed: fail
`;

// An Effect stage of a repo's own, in .chernabog/stages/.
const WHICH_PR_STAGE = `import { defineStage } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Output = Schema.Struct({ pr: Schema.Number.pipe(Schema.brand("PullRequestNumber")) });

export default defineStage({
  name: "which-pr",
  input: Schema.Struct({ pr: Schema.Number }),
  output: Output,
  run: (input) => Effect.succeed(Schema.decodeSync(Output)({ pr: input.pr })),
});
`;

// The review document with that stage in front, naming the pull request.
const STAGED_DOCUMENT = REVIEW_DOCUMENT.replace(
  `steps:
  - id: review
    use: review.round
    in: { pr: trigger.pr }`,
  `steps:
  - id: which
    stage: which-pr
    in: { pr: trigger.pr }
    failure: { Skip: skip, StepFailed: person }
  - id: review
    use: review.round
    in: { pr: which.pr }`,
);

// A checkout with these documents, under node_modules so that what it installs
// is this repo's: its SDK, effect and, when `typescript`, TypeScript; and
// these files in .chernabog/stages/.
const checkout = (
  documents: { readonly [flow: string]: string },
  options: { readonly typescript: boolean },
  stages: { readonly [file: string]: string } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const modules = yield* path.fromFileUrl(
      new URL("../../../../../node_modules", import.meta.url),
    );

    const cache = path.join(modules, ".cache");

    yield* fs.makeDirectory(cache, { recursive: true });
    const root = yield* fs.makeTempDirectoryScoped({ directory: cache, prefix: "compile-" });

    const dir = path.join(root, ".chernabog");
    yield* fs.makeDirectory(path.join(dir, "documents"), { recursive: true });

    yield* fs.makeDirectory(path.join(dir, "node_modules", "@chernabog"), { recursive: true });

    // TypeScript resolves what the flow imports from everything installed here.
    const installed = (yield* fs.readDirectory(modules)).filter(
      (name) =>
        name === "effect" || (options.typescript && name !== "@chernabog" && name !== ".cache"),
    );

    for (const name of installed) {
      yield* fs.symlink(path.join(modules, name), path.join(dir, "node_modules", name));
    }

    for (const name of ["core", "sdk"]) {
      yield* fs.symlink(
        path.join(modules, "@chernabog", name),
        path.join(dir, "node_modules", "@chernabog", name),
      );
    }

    // @chernabog/recipes, as bun installs it, with the molecules it ships.
    yield* fs.symlink(
      path.join(modules, "..", "packages", "recipes"),
      path.join(dir, "node_modules", "@chernabog", "recipes@0"),
    );

    for (const [flow, text] of Object.entries(documents)) {
      yield* fs.writeFileString(path.join(dir, "documents", `${flow}.yaml`), text);
    }

    if (Object.keys(stages).length > 0) {
      yield* fs.makeDirectory(path.join(dir, "stages"));
    }

    for (const [file, text] of Object.entries(stages)) {
      yield* fs.writeFileString(path.join(dir, "stages", file), text);
    }

    return root;
  });

// As `compiling`, with this as the repo's `tsc`.
const compilingWithTsc = (script: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* checkout({ review: REVIEW_DOCUMENT }, { typescript: false });
    const bin = `${root}/.chernabog/node_modules/.bin`;

    yield* fs.makeDirectory(bin, { recursive: true });
    yield* fs.writeFileString(`${bin}/tsc`, script);

    const compiler = yield* FlowCompilerClient;

    return yield* compiler.compile(root, "review", {});
  }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive)));

const compiling = (
  documents: { readonly [flow: string]: string },
  flow: string,
  options = { typescript: true },
  stages: { readonly [file: string]: string } = {},
) =>
  Effect.gen(function* () {
    const root = yield* checkout(documents, options, stages);
    const compiler = yield* FlowCompilerClient;

    return yield* compiler.compile(root, flow, {});
  }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive)));

// What the repo's SDK finds across its flows of phases, with these documents
// and these flow files in .chernabog/flows/.
const gapsIn = (
  documents: { readonly [flow: string]: string },
  flowFiles: { readonly [file: string]: string } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* checkout(documents, { typescript: false });

    yield* fs.makeDirectory(`${root}/.chernabog/flows`, { recursive: true });

    for (const [file, text] of Object.entries(flowFiles)) {
      yield* fs.writeFileString(`${root}/.chernabog/flows/${file}`, text);
    }

    const compiler = yield* FlowCompilerClient;

    return yield* compiler.phaseGaps(root);
  }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive)));

describe("FlowCompilerClientLive", () => {
  atHome(
    "compiles a document by the repo's SDK, and checks its wires with the repo's TypeScript",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compiling({ review: REVIEW_DOCUMENT }, "review");

        expect(compiled.problems).toEqual([]);
        expect(compiled.typeChecked).toBe(true);
        const source = Option.getOrElse(compiled.source, () => "");
        expect(source).toContain("// steps[0]");
        // It exports the document's plan, which the flow carries.
        expect(source).toContain("export const plan = documentPlan();");
        expect(source).toContain("  plan,\n");
        expect(source).toContain('  return {"flow":"review","subject":"pull-request","hash":"');
      }),
    TIMEOUT,
  );

  atHome(
    "compiles by the SDK the repo's own tree holds, when .chernabog/package.json takes it from there",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* checkout({ review: REVIEW_DOCUMENT }, { typescript: false });
        const installed = `${root}/.chernabog/node_modules/@chernabog/sdk`;

        // What bun installed from npm: an SDK that can't compile documents.
        yield* fs.remove(installed);
        yield* fs.makeDirectory(installed);
        yield* fs.writeFileString(`${installed}/package.json`, '{ "name": "@chernabog/sdk" }');
        yield* fs.writeFileString(`${installed}/index.ts`, "export const Compose = {};\n");

        // The repo's own SDK, at packages/sdk, with its node_modules.
        yield* fs.makeDirectory(`${root}/packages`);
        yield* fs.symlink(
          yield* path.fromFileUrl(new URL("../../../../../packages/sdk", import.meta.url)),
          `${root}/packages/sdk`,
        );

        yield* fs.writeFileString(
          `${root}/.chernabog/package.json`,
          printJson({
            dependencies: { "@chernabog/sdk": "0.16.0" },
            chernabog: { fromRepo: { "@chernabog/sdk": "packages/sdk" } },
          }),
        );

        const compiler = yield* FlowCompilerClient;
        const compiled = yield* compiler.compile(root, "review", {});

        expect(compiled.problems).toEqual([]);
        expect(Option.getOrElse(compiled.source, () => "")).toContain("// steps[0]");
        // The package, not what it installed for itself.
        expect(yield* fs.exists(`${installed}/src/blocks.ts`)).toBe(true);
        expect(yield* fs.exists(`${installed}/node_modules`)).toBe(false);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "says so when there is no TypeScript to check the wires with",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compiling({ review: REVIEW_DOCUMENT }, "review", {
          typescript: false,
        });

        expect(compiled.problems).toEqual([]);
        expect(compiled.typeChecked).toBe(false);
        expect(Option.isSome(compiled.source)).toBe(true);
      }),
    TIMEOUT,
  );

  for (const [what, script, says] of [
    ["crashes", 'console.error("Segfault"); process.exit(1);', "Segfault"],
    [
      "rejects its project",
      "console.log(\"tsconfig.json(4,15): error TS6046: Argument for '--module' must be.\"); process.exit(1);",
      "TS6046",
    ],
    [
      "fails with a diagnostic of no file",
      'console.log("error TS5083: Cannot read file."); process.exit(1);',
      "TS5083",
    ],
    ["exits non-zero saying nothing", "process.exit(3);", "exited 3"],
  ] as const) {
    atHome(
      `doesn't say types were checked when tsc ${what}, and writes no flow on its word`,
      () =>
        Effect.gen(function* () {
          const compiled = yield* compilingWithTsc(script);

          expect(compiled.typeChecked).toBe(false);
          expect(Option.isNone(compiled.source)).toBe(true);
          expect(compiled.problems.map((each) => each.path)).toEqual([""]);
          expect(compiled.problems[0]?.message).toContain("couldn't check");
          expect(compiled.problems[0]?.message).toContain(says);
        }),
      TIMEOUT,
    );
  }

  atHome(
    "takes a clean exit from tsc as a check",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compilingWithTsc("process.exit(0);");

        expect(compiled.problems).toEqual([]);
        expect(compiled.typeChecked).toBe(true);
      }),
    TIMEOUT,
  );

  atHome(
    "reports a check's problem at its line in the document",
    () =>
      Effect.gen(function* () {
        const text =
          "flow: review\nsubject: pull-request\ntrigger:\n  - use: review.requested\nsteps:\n  - id: first\n    use: gate.lint\n";

        const compiled = yield* compiling({ review: text }, "review");

        expect(Option.isNone(compiled.source)).toBe(true);
        expect(compiled.problems.map((each) => [each.file, each.line, each.path])).toEqual([
          [".chernabog/documents/review.yaml", 7, "steps[0].use"],
        ]);
        expect(compiled.problems[0]?.message).toContain("no block named gate.lint");
        // Its wires' types wait on the check's problems.
        expect(compiled.typeChecked).toBe(false);
      }),
    TIMEOUT,
  );

  // An epic's block on a pull request's flow would fail tsc, a pull request's
  // number where an epic's goes; check says why first, and tsc isn't asked.
  atHome(
    "refuses a block its subject doesn't suit in place of tsc's type error",
    () =>
      Effect.gen(function* () {
        const text = REVIEW_DOCUMENT.replace(
          "steps:\n",
          "steps:\n  - id: claimed\n    use: epic.claim\n    in: { epic: trigger.pr }\n",
        );

        const compiled = yield* compiling({ review: text }, "review");

        expect(Option.isNone(compiled.source)).toBe(true);
        expect(compiled.problems.map((each) => [each.line, each.path, each.message])).toEqual([
          [
            7,
            "steps[0].use",
            "epic.claim suits a flow on epic, and this is a flow on pull-request",
          ],
        ]);
        expect(compiled.typeChecked).toBe(false);
      }),
    TIMEOUT,
  );

  atHome(
    "traces a type error from the generated flow back to the wire in the document",
    () =>
      Effect.gen(function* () {
        const text = REVIEW_DOCUMENT.replace("approved: verdict.approved", "approved: trigger.pr");
        const compiled = yield* compiling({ review: text }, "review");

        expect(Option.isNone(compiled.source)).toBe(true);

        const wrongLine = text
          .split("\n")
          .findIndex((line) => line.includes("approved: trigger.pr"));

        expect(compiled.problems.map((each) => [each.line, each.path])).toEqual([
          [wrongLine + 1, "steps[0].on.approve.steps[0].in.approved"],
        ]);

        expect(compiled.problems[0]?.message).toContain("Approved");
        // The types were checked: these are what they found.
        expect(compiled.typeChecked).toBe(true);
      }),
    TIMEOUT,
  );

  atHome(
    "compiles a document that runs a stage, typed by the stage's schemas",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compiling(
          { review: STAGED_DOCUMENT },
          "review",
          { typescript: true },
          {
            "which-pr.ts": WHICH_PR_STAGE,
          },
        );

        expect(compiled.problems).toEqual([]);
        expect(compiled.typeChecked).toBe(true);
        expect(Option.getOrElse(compiled.source, () => "")).toContain('"../stages/which-pr.ts"');
      }),
    TIMEOUT,
  );

  atHome(
    "traces a type error at a stage's input back to the wire in the document",
    () =>
      Effect.gen(function* () {
        const text = STAGED_DOCUMENT.replace(
          "in: { pr: trigger.pr }\n    failure",
          "with: { pr: two }\n    failure",
        );

        expect(text).not.toBe(STAGED_DOCUMENT);

        const compiled = yield* compiling(
          { review: text },
          "review",
          { typescript: true },
          {
            "which-pr.ts": WHICH_PR_STAGE,
          },
        );

        const wrongLine = text.split("\n").findIndex((line) => line.includes("pr: two"));

        expect(compiled.problems.map((each) => [each.line, each.path])).toEqual([
          [wrongLine + 1, "steps[0].with.pr"],
        ]);
        expect(compiled.problems[0]?.message).toContain("number");
      }),
    TIMEOUT,
  );

  atHome(
    "refuses a shell stage at its line, before any type is checked",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compiling(
          { review: STAGED_DOCUMENT },
          "review",
          { typescript: true },
          {
            "which-pr": "#!/bin/sh\necho '{}'\n",
          },
        );

        const line = STAGED_DOCUMENT.split("\n").findIndex((each) =>
          each.includes("stage: which-pr"),
        );

        expect(Option.isNone(compiled.source)).toBe(true);
        expect(compiled.problems.map((each) => [each.line, each.path])).toEqual([
          [line + 1, "steps[0].stage"],
        ]);
        expect(compiled.problems[0]?.message).toContain("wrap it in an Effect stage");
      }),
    TIMEOUT,
  );

  atHome(
    "reports a type error in a fixed value at the value, in `with`",
    () =>
      Effect.gen(function* () {
        const text = REVIEW_DOCUMENT.replace("method: squash", "method: bogus");
        const compiled = yield* compiling({ review: text }, "review");

        const wrongLine = text.split("\n").findIndex((line) => line.includes("method: bogus"));

        expect(compiled.problems.map((each) => [each.line, each.path])).toEqual([
          [wrongLine + 1, "steps[0].on.approve.steps[0].with.method"],
        ]);
      }),
    TIMEOUT,
  );

  atHome(
    "reports what a trigger entry doesn't take at its line there, before its types",
    () =>
      Effect.gen(function* () {
        const text = REVIEW_DOCUMENT.replace(
          "  - use: review.requested\n",
          "  - use: review.waitingElsewhere\n  - use: review.requested\n    with: { nope: 1 }\n",
        );

        const compiled = yield* compiling({ review: text }, "review");

        const entry = text.split("\n").indexOf("    with: { nope: 1 }");

        expect(Option.isNone(compiled.source)).toBe(true);
        expect(compiled.problems.map((each) => [each.line, each.path, each.message])).toEqual([
          [entry + 1, "trigger[1].with.nope", "review.requested takes nothing under with"],
        ]);
        expect(compiled.typeChecked).toBe(false);
      }),
    TIMEOUT,
  );

  atHome(
    "reports YAML that doesn't parse at the line it broke on, in a line of its own",
    () =>
      Effect.gen(function* () {
        const text =
          "flow: broken\nsubject: pull-request\ntrigger: []\nsteps:\n  - id: a\n    use: b\n    with: { c: [1, 2\n    in: {}\n";

        const { problems, source } = yield* compiling({ broken: text }, "broken");

        expect(Option.isNone(source)).toBe(true);
        expect(problems.length).toBeGreaterThan(0);
        expect([problems[0]?.line, problems[0]?.column]).toEqual([8, 5]);
        expect(problems[0]?.path).toBe("");
        expect(problems[0]?.message).not.toContain("\n");
        expect(problems[0]?.message).not.toContain("at line");
      }),
    TIMEOUT,
  );

  atHome(
    "reports a document of the wrong form at the key, in a line of its own",
    () =>
      Effect.gen(function* () {
        const wrongUse = REVIEW_DOCUMENT.replace("use: pr.land", "use: 5");
        const wrong = yield* compiling({ review: wrongUse }, "review");

        const line = wrongUse.split("\n").findIndex((each) => each.includes("use: 5"));

        expect(wrong.problems.map((each) => [each.line, each.path])).toEqual([
          [line + 1, "steps[0].on.approve.steps[0].use"],
        ]);
        expect(wrong.problems[0]?.message).toBe("Expected string");

        const lacking = yield* compiling({ lacking: "flow: lacking\n" }, "lacking");

        expect(lacking.problems.map((each) => [each.line, each.path, each.message])).toEqual([
          [1, "subject", "is missing. chernabog recipes blocks shows the format."],
          [
            1,
            "trigger",
            "is missing: name where the flow's work comes from, or say start: true for a flow a person starts with chernabog start <issue>. chernabog recipes blocks shows the format.",
          ],
          [1, "steps", "is missing. chernabog recipes blocks shows the format."],
        ]);
      }),
    TIMEOUT,
  );

  atHome(
    "refuses a flow with a document under each extension, listing it once",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* checkout({ review: REVIEW_DOCUMENT }, { typescript: false });

        yield* fs.writeFileString(`${root}/.chernabog/documents/review.yml`, REVIEW_DOCUMENT);

        const compiler = yield* FlowCompilerClient;

        expect(yield* compiler.documents(root)).toEqual(["review"]);

        const compiled = yield* compiler.compile(root, "review", {});

        expect(Option.isNone(compiled.source)).toBe(true);
        expect(compiled.problems[0]?.message).toContain("review.yml");
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "refuses a document whose `flow` isn't the file's name, at the key",
    () =>
      Effect.gen(function* () {
        const compiled = yield* compiling({ other: REVIEW_DOCUMENT }, "other");

        expect(Option.isNone(compiled.source)).toBe(true);
        expect(compiled.problems.map((each) => [each.line, each.path])).toEqual([[1, "flow"]]);
        expect(compiled.problems[0]?.message).toContain("compiles to other");
      }),
    TIMEOUT,
  );

  atHome("lists a checkout's documents, and writes a flow file it can read back", () =>
    Effect.gen(function* () {
      const root = yield* checkout({ b: "x", a: "y" }, { typescript: false });
      const compiler = yield* FlowCompilerClient;

      expect(yield* compiler.documents(root)).toEqual(["a", "b"]);
      expect(Option.isNone(yield* compiler.written(root, "a"))).toBe(true);
      yield* compiler.write(root, "a", "source");
      expect(yield* compiler.written(root, "a")).toEqual(Option.some("source"));
    }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
  );
});

describe("whether tsc checked anything", () => {
  const run = (exitCode: number, stdout: string, stderr = "") => ({ exitCode, stdout, stderr });

  atHome("a clean run did", () =>
    Effect.sync(() => {
      expect(Option.isNone(notCheckedBecause(run(0, "")))).toBe(true);
    }),
  );

  atHome("a run that fails about files did, these being the SDK's or the flow's", () =>
    Effect.sync(() => {
      const sdk = "../../sdk/src/x.ts(1,20): error TS2307: Cannot find module 'node:crypto'.\n";

      expect(Option.isNone(notCheckedBecause(run(2, sdk)))).toBe(true);
      expect(Option.isNone(notCheckedBecause(run(2, "flow.ts(3,5): error TS2322: No.\n")))).toBe(
        true,
      );
    }),
  );

  atHome("a run that said anything of its project, or of no file, didn't", () =>
    Effect.sync(() => {
      const beside = "flow.ts(3,5): error TS2322: No.\n";

      expect(
        notCheckedBecause(run(1, `${beside}tsconfig.json(4,15): error TS6046: Bad module.\n`)),
      ).toEqual(Option.some("TS6046: Bad module."));
      expect(notCheckedBecause(run(1, `error TS5083: Cannot read.\n${beside}`))).toEqual(
        Option.some("TS5083: Cannot read."),
      );
    }),
  );

  atHome("a run that fails saying nothing of any file didn't, whatever else it said", () =>
    Effect.sync(() => {
      expect(notCheckedBecause(run(1, "", "\n  Segfault\n  at x\n"))).toEqual(
        Option.some("Segfault"),
      );
      expect(notCheckedBecause(run(1, "Oh no\n"))).toEqual(Option.some("Oh no"));
      expect(notCheckedBecause(run(9, ""))).toEqual(Option.some("it exited 9, saying nothing"));
    }),
  );
});

describe("finding a problem in the document", () => {
  const text = "steps:\n  - id: first\n    in:\n      worktree: claim.branch\n";

  atHome("reads a path as a YAML document's keys", () =>
    Effect.sync(() => {
      expect(pathKeys("steps[2].on.needs-clarification.steps[0]")).toEqual([
        "steps",
        2,
        "on",
        "needs-clarification",
        "steps",
        0,
      ]);
    }),
  );

  atHome("finds a path's line and column", () =>
    Effect.sync(() => {
      expect(positionOf(text, "steps[0].in.worktree")).toEqual({ line: 4, column: 17 });
    }),
  );

  atHome("falls back to the deepest part of a path the document has", () =>
    Effect.sync(() => {
      expect(positionOf(text, "steps[0].in.colour").line).toBe(4);
      expect(positionOf(text, "nothing.at.all")).toEqual({ line: 1, column: 1 });
    }),
  );

  atHome(
    "traces a line of the generated flow to its step, and a key to where the document has it",
    () =>
      Effect.sync(() => {
        const source = 'x\n  // steps[1]\n  const a = run({ "issue": 1 });\n  more();\n';
        const document = (keyed: string) => `steps:\n  - end: done\n  - id: a\n    ${keyed}\n`;

        expect(pathOfLine(source, document("in: { issue: b.c }"), 3, 19)).toBe("steps[1].in.issue");
        expect(pathOfLine(source, document("with: { issue: 1 }"), 3, 19)).toBe(
          "steps[1].with.issue",
        );
        expect(pathOfLine(source, document("failure: { issue: 1 }"), 3, 19)).toBe(
          "steps[1].failure.issue",
        );
        expect(pathOfLine(source, document("next: { issue: b.c }"), 3, 19)).toBe(
          "steps[1].next.issue",
        );
        expect(pathOfLine(source, document("use: a"), 3, 19)).toBe("steps[1]");
        expect(
          pathOfLine(
            '// trigger[0]\nsources["a"]({ "b": 1 }),\n',
            "trigger:\n  - use: a\n    with: { b: 1 }\n",
            2,
            16,
          ),
        ).toBe("trigger[0].with.b");
        expect(pathOfLine(source, document("in: { issue: b.c }"), 4, 3)).toBe("steps[1]");
        expect(pathOfLine(source, document("in: { issue: b.c }"), 1, 1)).toBe("");
      }),
  );

  atHome("keeps only what tsc says of the generated flow and its molecules' modules", () =>
    Effect.sync(() => {
      const said =
        "flow.ts(3,5): error TS2322: Type 'A' is wrong.\n  more detail\nother.ts(1,1): error TS1: no\nmolecules/change.publish.ts(7,2): error TS2322: Type 'B' is wrong.\n";

      expect(diagnosticsOf(said)).toEqual([
        { file: "flow.ts", line: 3, column: 5, message: "Type 'A' is wrong." },
        { file: "molecules/change.publish.ts", line: 7, column: 2, message: "Type 'B' is wrong." },
      ]);
    }),
  );
});

describe("FlowCompilerClientLive's phases across the flows", () => {
  const UNREAD =
    "review.round in review records the pull-request phase changes-asked, but no flow reads it: review.changesRequested reads it";

  atHome(
    "finds a gap the repo's documents leave, by its SDK",
    () =>
      Effect.gen(function* () {
        const gaps = yield* gapsIn({ review: REVIEW_DOCUMENT }, { "review.ts": "// compiled" });

        expect(Option.map(gaps, (found) => found.map((gap) => [gap.certain, gap.message]))).toEqual(
          Option.some([[true, UNREAD]]),
        );
      }),
    TIMEOUT,
  );

  atHome(
    "takes a flow with no document, or one that doesn't read, as declaring nothing",
    () =>
      Effect.gen(function* () {
        const gaps = yield* gapsIn(
          { review: REVIEW_DOCUMENT, broken: "flow: broken\nsteps: [" },
          { "address-review.ts": "export default {};" },
        );

        expect(Option.map(gaps, (found) => found.map((gap) => [gap.certain, gap.message]))).toEqual(
          Option.some([
            [
              false,
              `${UNREAD}; address-review and broken have no document and declare nothing, so one of them may`,
            ],
          ]),
        );
      }),
    TIMEOUT,
  );

  atHome(
    "says nothing of phases in a repo with no documents, without loading its SDK",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* checkout({}, { typescript: false });

        // An SDK that can't be loaded at all: no documents, so it never is.
        yield* fs.remove(`${root}/.chernabog/node_modules`, { recursive: true });

        const compiler = yield* FlowCompilerClient;

        expect(yield* compiler.phaseGaps(root)).toEqual(Option.none());
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "says nothing of phases when the repo's SDK can't compile documents",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* checkout({ review: REVIEW_DOCUMENT }, { typescript: false });
        const sdk = `${root}/.chernabog/node_modules/@chernabog/sdk`;

        // An SDK from before flow documents, with no Compose to compile them.
        yield* fs.remove(sdk);
        yield* fs.makeDirectory(sdk, { recursive: true });
        yield* fs.writeFileString(`${sdk}/index.ts`, "export const Blocks = {};\n");

        const compiler = yield* FlowCompilerClient;

        expect(yield* compiler.phaseGaps(root)).toEqual(Option.none());
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  // The implement organism, as @chernabog/recipes ships it for a repo to copy.
  const organism = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.readFileString(
      yield* path.fromFileUrl(
        new URL("../../../../../packages/recipes/documents/implement.yaml", import.meta.url),
      ),
    );
  });

  // A checkout with the organism, depending on @chernabog/recipes or not,
  // with these molecules of its own in .chernabog/molecules/; with some, the
  // organism uses its own implement.attempt.
  const organismCheckout = (
    options: { readonly typescript: boolean; readonly recipes: boolean },
    own: { readonly [file: string]: string } = {},
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      const document = Option.match(
        Option.liftPredicate(own, (each) => Object.keys(each).length > 0),
        {
          onNone: () => organism,
          onSome: () =>
            Effect.map(organism, (text) =>
              text.replace(
                'use: "@chernabog/recipes/implement.attempt@0"',
                "use: ./implement.attempt",
              ),
            ),
        },
      );

      const root = yield* checkout({ implement: yield* document }, options);

      const dependencies = Option.match(
        Option.liftPredicate(options, (each) => each.recipes),
        {
          onNone: () => ({}),
          onSome: () => ({ "@chernabog/recipes@0": "npm:@chernabog/recipes@^0" }),
        },
      );

      yield* fs.writeFileString(
        `${root}/.chernabog/package.json`,
        printJson({ name: "demo", dependencies }),
      );

      if (Object.keys(own).length > 0) {
        yield* fs.makeDirectory(`${root}/.chernabog/molecules`);
      }

      for (const [file, text] of Object.entries(own)) {
        yield* fs.writeFileString(`${root}/.chernabog/molecules/${file}`, text);
      }

      return root;
    });

  const compiledIn = (root: string) =>
    Effect.flatMap(FlowCompilerClient.use(Effect.succeed), (compiler) =>
      compiler.compile(root, "implement", {}),
    );

  atHome(
    "compiles an organism over the molecules its package ships, checking their types too",
    () =>
      Effect.gen(function* () {
        const root = yield* organismCheckout({ typescript: true, recipes: true });
        const compiled = yield* compiledIn(root);

        expect(compiled.problems).toEqual([]);
        expect(compiled.typeChecked).toBe(true);
        expect(compiled.modules.map((each) => each.module)).toEqual([
          "@chernabog+recipes+change.check@0.ts",
          "@chernabog+recipes+change.publish@0.ts",
          "@chernabog+recipes+implement.attempt@0.ts",
        ]);
        expect(Option.getOrElse(compiled.source, () => "")).toContain(
          'from "./molecules/@chernabog+recipes+implement.attempt@0.ts"',
        );
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "finds no molecule in a package the repo doesn't depend on",
    () =>
      Effect.gen(function* () {
        const root = yield* organismCheckout({ typescript: false, recipes: false });
        const compiled = yield* compiledIn(root);

        expect(
          compiled.problems.some((problem) =>
            problem.message.startsWith(
              "no molecule named implement.attempt in @chernabog/recipes@0",
            ),
          ),
        ).toBe(true);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "says a problem in a molecule at its line in the molecule's own file",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const shipped = yield* fs.readFileString(
          yield* path.fromFileUrl(
            new URL(
              "../../../../../packages/recipes/molecules/implement.attempt.yaml",
              import.meta.url,
            ),
          ),
        );

        // The repo's own implement.attempt, without the package.
        const root = yield* organismCheckout(
          { typescript: false, recipes: false },
          {
            "implement.attempt.yaml": shipped
              .replace("use: ./change.publish", "use: ./change.publisher")
              .replace("use: worktree.prepare", "use: worktree.prepared"),
          },
        );

        const compiled = yield* compiledIn(root);

        expect(compiled.problems.map(({ file, path: at }) => [file, at])).toEqual([
          [".chernabog/molecules/implement.attempt.yaml", "steps[0].use"],
          [".chernabog/molecules/implement.attempt.yaml", "steps[2].use"],
        ]);
        expect(compiled.problems[0]?.line).toBe(
          shipped.split("\n").findIndex((line) => line.includes("use: worktree.prepare")) + 1,
        );
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "says a type problem in a molecule's module where the molecule wires it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const shipped = (file: string) =>
          Effect.flatMap(
            path.fromFileUrl(
              new URL(`../../../../../packages/recipes/molecules/${file}`, import.meta.url),
            ),
            (found) => fs.readFileString(found),
          );

        // The repo's own copies, one wiring the worktree where the agent's
        // commit goes.
        const root = yield* organismCheckout(
          { typescript: true, recipes: false },
          {
            "change.check.yaml": yield* shipped("change.check.yaml"),
            "change.publish.yaml": yield* shipped("change.publish.yaml"),
            "implement.attempt.yaml": (yield* shipped("implement.attempt.yaml")).replace(
              "committed: agent.committed",
              "committed: worktree",
            ),
          },
        );

        const compiled = yield* compiledIn(root);

        expect(compiled.typeChecked).toBe(true);
        expect(compiled.problems.map(({ file, path: at }) => [file, at])).toEqual([
          [".chernabog/molecules/implement.attempt.yaml", "steps[2].in.committed"],
        ]);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "refuses two molecules of the repo's own by one name, naming both files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const shipped = (file: string) =>
          Effect.flatMap(
            path.fromFileUrl(
              new URL(`../../../../../packages/recipes/molecules/${file}`, import.meta.url),
            ),
            (found) => fs.readFileString(found),
          );

        // A package's change.publish is another molecule: the repo's are
        // named ./change.publish.
        const root = yield* organismCheckout(
          { typescript: false, recipes: true },
          {
            "implement.attempt.yaml": yield* shipped("implement.attempt.yaml"),
            "a.yaml": yield* shipped("change.publish.yaml"),
            "b.yaml": yield* shipped("change.publish.yaml"),
          },
        );

        const compiled = yield* compiledIn(root);

        expect(compiled.problems.map((problem) => problem.file)).toEqual([
          ".chernabog/molecules/a.yaml",
          ".chernabog/molecules/b.yaml",
        ]);
        expect(compiled.problems[0]?.message).toContain("keep one");
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "says the package majors the documents reach, before and after they're installed",
    () =>
      Effect.gen(function* () {
        const compiler = yield* FlowCompilerClient;
        const without = yield* organismCheckout({ typescript: false, recipes: false });
        const with_ = yield* organismCheckout({ typescript: false, recipes: true });

        expect(yield* compiler.aliasesReached(without)).toEqual(
          Option.some({ aliases: ["@chernabog/recipes@0"], complete: true }),
        );

        // Uninstalled, what its molecules reach can't be seen.
        yield* (yield* FileSystem.FileSystem).remove(
          `${without}/.chernabog/node_modules/@chernabog/recipes@0`,
        );

        expect(yield* compiler.aliasesReached(without)).toEqual(
          Option.some({ aliases: ["@chernabog/recipes@0"], complete: false }),
        );
        expect(yield* compiler.aliasesReached(with_)).toEqual(
          Option.some({ aliases: ["@chernabog/recipes@0"], complete: true }),
        );

        yield* (yield* FileSystem.FileSystem).writeFileString(
          `${with_}/.chernabog/documents/broken.yaml`,
          "flow: broken\nsteps: [\n",
        );

        expect(yield* compiler.aliasesReached(with_)).toEqual(
          Option.some({ aliases: ["@chernabog/recipes@0"], complete: false }),
        );
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "records each package molecule's contract, and refuses one broken within its major",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* organismCheckout({ typescript: false, recipes: true });
        const compiler = yield* FlowCompilerClient;

        expect(yield* compiler.recordedContracts(root)).toEqual({});

        const first = yield* compiler.compile(root, "implement", {});

        expect(first.problems).toEqual([]);
        expect(Object.keys(first.contracts)).toEqual([
          "@chernabog/recipes/change.check@0",
          "@chernabog/recipes/change.publish@0",
          "@chernabog/recipes/implement.attempt@0",
        ]);

        yield* compiler.writeContracts(root, first.contracts);

        // One line a molecule, beside their modules.
        const written = yield* fs.readFileString(
          `${root}/.chernabog/flows/molecules/contracts.json`,
        );

        expect(written.split("\n").length).toBe(6);
        expect(yield* compiler.recordedContracts(root)).toEqual(first.contracts);

        const recorded = yield* compiler.recordedContracts(root);

        const publish = yield* Schema.decodeUnknownEffect(
          Schema.Struct({
            version: Schema.String,
            contract: Schema.Record(Schema.String, Schema.Json),
          }),
        )(recorded["@chernabog/recipes/change.publish@0"]);

        // As if the version recorded had one more outcome than this one.
        const broken = yield* compiler.compile(root, "implement", {
          ...recorded,
          "@chernabog/recipes/change.publish@0": {
            ...publish,
            contract: {
              ...publish.contract,
              outcomes: { opened: "the pull request", closed: "it was closed" },
            },
          },
        });

        expect(broken.problems.map(({ file, path: at }) => [file, at])).toEqual([
          [
            ".chernabog/node_modules/@chernabog/recipes@0/molecules/change.publish.yaml",
            "molecule",
          ],
        ]);
        expect(broken.problems[0]?.message).toContain("outcome closed removed");

        yield* compiler.writeContracts(root, {});

        expect(yield* fs.exists(`${root}/.chernabog/flows/molecules/contracts.json`)).toBe(false);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "writes a molecule's module beside the flows, lists the generated ones, and removes one",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* checkout({}, { typescript: false });
        const compiler = yield* FlowCompilerClient;

        yield* compiler.writeModule(root, "a.ts", "// Generated from the molecule a; ...\n");
        yield* fs.writeFileString(`${root}/.chernabog/flows/molecules/mine.ts`, "// a person's\n");
        yield* fs.makeDirectory(`${root}/.chernabog/flows/molecules/folder.ts`);

        yield* fs.writeFileString(
          `${root}/.chernabog/flows/review.ts`,
          "import { a } from \"./molecules/a.ts\";\nimport { b } from './molecules/b.ts';\n",
        );

        expect(yield* compiler.flowImports(root)).toEqual([
          { flow: "review", modules: ["a.ts", "b.ts"] },
        ]);

        expect(yield* compiler.writtenModule(root, "a.ts")).toEqual(
          Option.some("// Generated from the molecule a; ...\n"),
        );
        expect(yield* compiler.generatedModules(root)).toEqual(["a.ts"]);

        yield* compiler.removeModule(root, "a.ts");

        expect(yield* compiler.writtenModule(root, "a.ts")).toEqual(Option.none());
        expect(yield* compiler.generatedModules(root)).toEqual([]);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "says a molecule a package lists but doesn't have, at its package.json",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* organismCheckout({ typescript: false, recipes: false });
        // Installed by its alias, as a compile installs a major.
        const pkg = `${root}/.chernabog/node_modules/@acme/molecules@1`;

        yield* fs.makeDirectory(pkg, { recursive: true });

        yield* fs.writeFileString(
          `${pkg}/package.json`,
          printJson({
            name: "@acme/molecules",
            version: "1.0.0",
            chernabog: {
              molecules: { "acme.gone": { description: "gone", file: "molecules/gone.yaml" } },
            },
          }),
        );

        yield* fs.writeFileString(
          `${root}/.chernabog/package.json`,
          printJson({
            name: "demo",
            dependencies: { "@acme/molecules@1": "npm:@acme/molecules@^1" },
          }),
        );

        const compiled = yield* compiledIn(root);

        expect(compiled.problems.map(({ file, path: at }) => [file, at])).toEqual([
          [
            ".chernabog/node_modules/@acme/molecules@1/package.json",
            "chernabog.molecules.acme.gone.file",
          ],
        ]);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );

  atHome(
    "compiles a document alone with an SDK whose Molecules it can't use",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* checkout({ review: REVIEW_DOCUMENT }, { typescript: false });
        const sdk = `${root}/.chernabog/node_modules/@chernabog/sdk`;
        const real = yield* fs.realPath(sdk);

        // The SDK, but for a Molecules of another shape.
        yield* fs.remove(sdk);
        yield* fs.makeDirectory(sdk, { recursive: true });
        yield* fs.writeFileString(`${sdk}/package.json`, printJson({ name: "@chernabog/sdk" }));

        yield* fs.writeFileString(
          `${sdk}/index.ts`,
          `export * from ${printJson(`${real}/index.ts`)};\nexport const Molecules = { compileFlow: "not a function" };\n`,
        );

        const compiled = yield* (yield* FlowCompilerClient).compile(root, "review", {});

        expect(compiled.problems).toEqual([]);
        expect(Option.isSome(compiled.source)).toBe(true);
      }).pipe(Effect.provide(Layer.fresh(FlowCompilerClientLive))),
    TIMEOUT,
  );
});
