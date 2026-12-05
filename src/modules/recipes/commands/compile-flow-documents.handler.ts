import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { FlowCompilerClient, type PhaseGap } from "../domain/ports/clients/flow-compiler.client.ts";
import {
  CompiledFlow,
  type CompileFlowDocumentsPayload,
  FlowDocumentsCompiled,
} from "./compile-flow-documents.command.ts";

// One document compiled: what became of its flow file, the modules it uses,
// and those of them that weren't what they compile to.
type Compiled = {
  readonly flow: CompiledFlow;
  readonly used: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
};

export const compileFlowDocumentsHandler = Effect.fn("compileFlowDocumentsHandler")(
  function* ({ check, names, root }: CompileFlowDocumentsPayload) {
    const compiler = yield* FlowCompilerClient;
    const documents = yield* compiler.documents(root);
    const unknown = names.filter((name) => !documents.includes(name));

    const chosen = documents.filter((flow) => names.length === 0 || names.includes(flow));

    // What each flow file imports, before anything is written.
    const imports = yield* compiler.flowImports(root);

    const compileOne = (flow: string, because: Option.Option<string>) =>
      Effect.gen(function* () {
        const compiled = yield* compiler.compile(root, flow);
        const { modules, problems, typeChecked } = compiled;

        const result = (
          outcome: CompiledFlow["outcome"],
          changed: ReadonlyArray<string>,
        ): Compiled => ({
          flow: new CompiledFlow({
            flow,
            outcome,
            problems,
            typeChecked,
            ...Option.match(
              Option.liftPredicate(changed, (each) => each.length > 0),
              {
                onNone: () => ({}),
                onSome: (differ) => ({ modules: differ }),
              },
            ),
            ...Option.match(because, { onNone: () => ({}), onSome: (why) => ({ because: why }) }),
          }),
          used: modules.map((each) => each.module),
          changed,
        });

        if (Option.isNone(compiled.source)) {
          return result("problems", []);
        }

        const source = compiled.source.value;
        const flowSame = Option.contains(yield* compiler.written(root, flow), source);

        const changed = yield* Effect.filter(modules, (each) =>
          Effect.map(
            compiler.writtenModule(root, each.module),
            (written) => !Option.contains(written, each.source),
          ),
        );

        const differ = changed.map((each) => each.module);

        if (flowSame && differ.length === 0) {
          return result("unchanged", []);
        }

        if (check) {
          return result("stale", differ);
        }

        // The modules first, which the flow imports, so a flow file is never
        // there before what it needs.
        for (const each of changed) {
          yield* compiler.writeModule(root, each.module, each.source);
        }

        yield* compiler.write(root, flow, source);

        return result("wrote", differ);
      });

    const named = yield* Effect.forEach(chosen, (flow) => compileOne(flow, Option.none()));

    // A module a named document's compile changed is in every flow that
    // imports it, whose documents compile again, as theirs changed too.
    const changed = new Set(named.flatMap((each) => each.changed));

    const dependents = documents.filter(
      (flow) =>
        !chosen.includes(flow) &&
        imports.some(
          (each) => each.flow === flow && each.modules.some((module) => changed.has(module)),
        ),
    );

    const followed = yield* Effect.forEach(dependents, (flow) =>
      compileOne(
        flow,
        Option.some(
          `its flow imports ${[...changed]
            .filter((module) =>
              imports.some((each) => each.flow === flow && each.modules.includes(module)),
            )
            .join(", ")}, which changed`,
        ),
      ),
    );

    const results = [...named, ...followed];
    const flows = results.map((each) => each.flow);

    // A module no flow uses is a molecule a document stopped using. Only a
    // compile of every document, each without problems, knows every use; a
    // flow with no document uses what its file imports.
    const everyUse = names.length === 0 && flows.every((each) => each.outcome !== "problems");

    const used = new Set([
      ...results.flatMap((each) => each.used),
      ...imports.filter((each) => !documents.includes(each.flow)).flatMap((each) => each.modules),
    ]);

    const unusedModules = yield* Option.match(
      Option.liftPredicate(root, () => everyUse),
      {
        onNone: () => Effect.succeed<ReadonlyArray<string>>([]),
        onSome: (checkout) =>
          Effect.map(compiler.generatedModules(checkout), (modules) =>
            modules.filter((module) => !used.has(module)),
          ),
      },
    );

    if (!check) {
      for (const module of unusedModules) {
        yield* compiler.removeModule(root, module);
      }
    }

    // Across every flow, whichever documents were named: a phase is written
    // by one flow and read by another. The check only advises, so a failure
    // of it says nothing of phases rather than failing the compile.
    const gaps = yield* compiler
      .phaseGaps(root)
      .pipe(Effect.orElseSucceed(() => Option.none<ReadonlyArray<PhaseGap>>()));

    return new FlowDocumentsCompiled({
      flows,
      unknown,
      unusedModules,
      ...Option.match(gaps, {
        onNone: () => ({}),
        onSome: (phaseGaps) => ({ phaseGaps }),
      }),
    });
  },
  withUnitOfWork,
  // Its stores are files on this machine: they have no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);
