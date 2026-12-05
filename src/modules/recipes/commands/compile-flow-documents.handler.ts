import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import { ChernabogDirClient } from "../domain/ports/clients/chernabog-dir.client.ts";
import {
  type DocumentProblem,
  FlowCompilerClient,
  type PhaseGap,
  type RecordedContracts,
} from "../domain/ports/clients/flow-compiler.client.ts";
import { RecipePackagesClient } from "../domain/ports/clients/recipe-packages.client.ts";
import { RecipeFilesFailed } from "../domain/recipe/recipe.errors.ts";
import { withAliases } from "../domain/recipe/repo-manifest.value-object.ts";
import {
  AliasesChanged,
  CompiledFlow,
  type CompileFlowDocumentsPayload,
  FlowDocumentsCompiled,
} from "./compile-flow-documents.command.ts";

// One document compiled: what became of its flow file, the modules it uses,
// those of them that weren't what they compile to, the contracts of the
// package molecules it reaches, and those that grew.
type Compiled = {
  readonly flow: CompiledFlow;
  readonly used: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
  readonly contracts: RecordedContracts;
  readonly grown: ReadonlyArray<DocumentProblem>;
};

const MANIFEST = ".chernabog/package.json";

// Installing an alias can reach more through its molecules, so the aliases
// are settled again until nothing changes; a chain of majors this long is a
// mistake, not a repo.
const MOST_ROUNDS = 8;

const listed = (aliases: ReadonlyArray<string>) =>
  Option.getOrElse(
    Option.liftPredicate(aliases.join(", "), (each) => each.length > 0),
    () => "none",
  );

const unavailable = (error: { readonly message: string }) =>
  new RecipeFilesFailed({ message: error.message });

// Gives .chernabog/package.json an alias for each package major the flows
// reach, and installs them; what it added and removed. It removes an alias
// nothing reaches only once every document and molecule read, so none it
// couldn't see through is dropped. When checking, it changes and installs
// nothing, and says what it would; what an alias not yet installed reaches
// it can't see, which it says too.
const settleAliases = (root: string, check: boolean, anyDocument: boolean) =>
  Effect.gen(function* () {
    const compiler = yield* FlowCompilerClient;
    const dir = yield* ChernabogDirClient;
    const packages = yield* RecipePackagesClient;
    const added = new Set<string>();
    const removed = new Set<string>();
    let complete = true;

    for (let round = 0; round <= MOST_ROUNDS; round += 1) {
      // With no documents, nothing is reached, whatever the SDK.
      const reached = yield* Option.match(
        Option.liftPredicate(root, () => anyDocument),
        {
          onNone: () => Effect.succeedSome({ aliases: [], complete: true }),
          onSome: (checkout) => compiler.aliasesReached(checkout),
        },
      );

      const text = yield* dir.read(root, MANIFEST);

      const changed = yield* Option.match(Option.all([reached, text]), {
        onNone: () => Effect.succeed(Option.none<never>()),
        onSome: ([{ aliases, complete: seen }, manifest]) =>
          Effect.fromResult(withAliases(manifest, aliases, seen)),
      });

      complete = Option.match(reached, { onNone: () => true, onSome: (each) => each.complete });

      if (Option.isNone(changed)) {
        break;
      }

      if (round === MOST_ROUNDS) {
        return yield* new RecipeFilesFailed({
          message: `installing the aliases of the package majors the flows reach never settled, after ${String(MOST_ROUNDS)} rounds; it last added ${listed(changed.value.added)} and removed ${listed(changed.value.removed)}`,
        });
      }

      for (const alias of changed.value.added) {
        added.add(alias);
      }

      for (const alias of changed.value.removed) {
        removed.add(alias);
      }

      if (check) {
        // What the aliases it would add reach, it can't see uninstalled.
        complete = complete && changed.value.added.length === 0;

        break;
      }

      yield* dir.write(root, MANIFEST, changed.value.text);
      yield* packages.sync(root).pipe(Effect.mapError(unavailable));
    }

    // One added in a round and dropped in a later one changed nothing.
    const both = [...added].filter((alias) => removed.has(alias));

    return Option.liftPredicate(
      new AliasesChanged({
        added: [...added].filter((alias) => !both.includes(alias)).toSorted(),
        removed: [...removed].filter((alias) => !both.includes(alias)).toSorted(),
        outcome: Option.getOrElse(
          Option.liftPredicate("stale" as const, () => check),
          () => "installed" as const,
        ),
        complete,
      }),
      (changes) => changes.added.length + changes.removed.length > 0,
    );
  });

// What became of the record of contracts: as it was, left to write when
// checking, or written.
const contractsOutcomeOf = (same: boolean, check: boolean) => {
  if (same) {
    return "unchanged" as const;
  }

  if (check) {
    return "stale" as const;
  }

  return "wrote" as const;
};

const ContractsText = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

// Contracts as text, to compare one record with another.
const encodeContracts = (contracts: RecordedContracts) =>
  Schema.encodeEffect(ContractsText)(contracts).pipe(Effect.orDie);

const sortedContracts = (contracts: RecordedContracts) =>
  Object.fromEntries(
    Object.entries(contracts).toSorted(([one], [other]) => Order.String(one, other)),
  );

export const compileFlowDocumentsHandler = Effect.fn("compileFlowDocumentsHandler")(
  function* ({ check, names, root }: CompileFlowDocumentsPayload) {
    const compiler = yield* FlowCompilerClient;
    const packages = yield* RecipePackagesClient;
    const documents = yield* compiler.documents(root);
    const unknown = names.filter((name) => !documents.includes(name));

    const chosen = documents.filter((flow) => names.length === 0 || names.includes(flow));

    // What a fresh clone hasn't installed yet, its aliases included; a check
    // installs nothing.
    if (documents.length > 0 && !check) {
      yield* packages.restore(root).pipe(Effect.mapError(unavailable));
    }

    const aliases = yield* settleAliases(root, check, documents.length > 0);

    const recorded = yield* compiler.recordedContracts(root);

    // What each flow file imports, before anything is written.
    const imports = yield* compiler.flowImports(root);

    const compileOne = (flow: string, because: Option.Option<string>) =>
      Effect.gen(function* () {
        const compiled = yield* compiler.compile(root, flow, recorded);
        const { contracts, grown, modules, problems, typeChecked } = compiled;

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
          contracts,
          grown,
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

    // The contracts the next compile holds each major to: those these flows
    // reach, over what was recorded, which only a compile of every document
    // without problems may drop.
    const reachedContracts: RecordedContracts = Object.fromEntries(
      results.flatMap((each) => Object.entries(each.contracts)),
    );

    const contracts = sortedContracts(
      Option.match(
        Option.liftPredicate(reachedContracts, () => everyUse),
        {
          onNone: () => ({ ...recorded, ...reachedContracts }),
          onSome: (every) => every,
        },
      ),
    );

    const contractsSame =
      (yield* encodeContracts(contracts)) === (yield* encodeContracts(sortedContracts(recorded)));

    const contractsOutcome = Option.liftPredicate(
      contractsOutcomeOf(contractsSame, check),
      () => !(Record.isEmptyRecord(contracts) && Record.isEmptyRecord(recorded)),
    );

    if (!check && !contractsSame) {
      yield* compiler.writeContracts(root, contracts);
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
      grown: results.flatMap((each) => each.grown),
      ...Option.match(gaps, {
        onNone: () => ({}),
        onSome: (phaseGaps) => ({ phaseGaps }),
      }),
      ...Option.match(aliases, { onNone: () => ({}), onSome: (settled) => ({ aliases: settled }) }),
      ...Option.match(contractsOutcome, {
        onNone: () => ({}),
        onSome: (outcome) => ({ contracts: outcome }),
      }),
    });
  },
  withUnitOfWork,
  // Its stores are files on this machine: they have no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);
