import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { FlowCompilerClient, type PhaseGap } from "../domain/ports/clients/flow-compiler.client.ts";
import {
  CompiledFlow,
  type CompileFlowDocumentsPayload,
  FlowDocumentsCompiled,
} from "./compile-flow-documents.command.ts";

export const compileFlowDocumentsHandler = Effect.fn("compileFlowDocumentsHandler")(
  function* ({ check, names, root }: CompileFlowDocumentsPayload) {
    const compiler = yield* FlowCompilerClient;
    const documents = yield* compiler.documents(root);
    const unknown = names.filter((name) => !documents.includes(name));

    const chosen = documents.filter((flow) => names.length === 0 || names.includes(flow));

    const results = yield* Effect.forEach(chosen, (flow) =>
      Effect.gen(function* () {
        const compiled = yield* compiler.compile(root, flow);
        const { modules, problems, typeChecked } = compiled;

        if (Option.isNone(compiled.source)) {
          return {
            flow: new CompiledFlow({ flow, outcome: "problems", problems, typeChecked }),
            modules: [],
          };
        }

        const source = compiled.source.value;
        const flowSame = Option.contains(yield* compiler.written(root, flow), source);

        const modulesSame = yield* Effect.forEach(modules, (each) =>
          Effect.map(compiler.writtenModule(root, each.module), (written) =>
            Option.contains(written, each.source),
          ),
        );

        const used = modules.map((each) => each.module);

        if (flowSame && modulesSame.every(Boolean)) {
          return {
            flow: new CompiledFlow({ flow, outcome: "unchanged", problems, typeChecked }),
            modules: used,
          };
        }

        if (check) {
          return {
            flow: new CompiledFlow({ flow, outcome: "stale", problems, typeChecked }),
            modules: used,
          };
        }

        yield* compiler.write(root, flow, source);

        for (const each of modules) {
          yield* compiler.writeModule(root, each.module, each.source);
        }

        return {
          flow: new CompiledFlow({ flow, outcome: "wrote", problems, typeChecked }),
          modules: used,
        };
      }),
    );

    const flows = results.map((each) => each.flow);

    // A module no flow uses is a molecule a document stopped using. Only a
    // compile of every document, each without problems, knows every use.
    const everyUse = names.length === 0 && flows.every((each) => each.outcome !== "problems");

    const used = new Set(results.flatMap((each) => each.modules));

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
