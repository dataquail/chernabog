import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

import {
  type CompiledDocument,
  FlowCompilerClient,
  type AliasesReached,
  type PhaseGap,
  type RecordedContracts,
} from "../../domain/ports/clients/flow-compiler.client.ts";
import { type RecipeFilesFailed } from "../../domain/recipe/recipe.errors.ts";

// A checkout whose documents compile as `compiled` says, keeping what it
// writes in `files`, by flow, and its molecules' modules as
// `molecules/<module>`, and whose SDK finds these gaps across its flows,
// none from before phases, or fails to. `molecules` holds the package majors
// its documents reach (none from an SDK before majors), and the contracts
// its last compile recorded, which a compile replaces; `compiledWith` is
// each compile's recorded contracts, by flow.
export const FlowCompilerClientFake = (
  compiled: { readonly [flow: string]: CompiledDocument },
  files = new Map<string, string>(),
  gaps: Effect.Effect<
    Option.Option<ReadonlyArray<PhaseGap>>,
    RecipeFilesFailed
  > = Effect.succeedSome([]),
  molecules: {
    readonly aliases?: () => Option.Option<AliasesReached>;
    readonly recorded?: { current: RecordedContracts };
    readonly compiledWith?: Map<string, RecordedContracts>;
  } = {},
) =>
  Layer.succeed(
    FlowCompilerClient,
    FlowCompilerClient.of({
      catalogue: () =>
        Effect.succeed({
          format: "",
          subjects: [],
          sources: [],
          loopStates: [],
          laneScopes: [],
          blocks: [],
        }),
      documents: () => Effect.succeed(Object.keys(compiled).toSorted()),
      compile: (_, flow, recorded) =>
        Effect.sync(() => {
          molecules.compiledWith?.set(flow, recorded);

          return Option.getOrElse(Record.get(compiled, flow), (): CompiledDocument => ({
            source: Option.none<string>(),
            modules: [],
            problems: [],
            typeChecked: false,
            contracts: {},
            grown: [],
          }));
        }),
      aliasesReached: () =>
        Effect.sync(() =>
          Option.getOrElse(Option.fromUndefinedOr(molecules.aliases), () => () => Option.none())(),
        ),
      recordedContracts: () => Effect.succeed(molecules.recorded?.current ?? {}),
      writeContracts: (_, contracts) =>
        Effect.sync(() => {
          for (const store of Option.toArray(Option.fromUndefinedOr(molecules.recorded))) {
            store.current = contracts;
          }
        }),
      phaseGaps: () => gaps,
      written: (_, flow) => Effect.succeed(Option.fromUndefinedOr(files.get(flow))),
      write: (_, flow, source) =>
        Effect.sync(() => {
          files.set(flow, source);
        }),
      writtenModule: (_, module) =>
        Effect.succeed(Option.fromUndefinedOr(files.get(`molecules/${module}`))),
      writeModule: (_, module, source) =>
        Effect.sync(() => {
          files.set(`molecules/${module}`, source);
        }),
      generatedModules: () =>
        Effect.succeed(
          [...files.keys()].flatMap((key) =>
            Option.toArray(
              Option.map(
                Option.liftPredicate(key, (each) => each.startsWith("molecules/")),
                (each) => each.slice("molecules/".length),
              ),
            ),
          ),
        ),
      removeModule: (_, module) =>
        Effect.sync(() => {
          files.delete(`molecules/${module}`);
        }),
      flowImports: () =>
        Effect.sync(() =>
          [...files.entries()].flatMap(([flow, source]) =>
            Arr.filter(
              [
                {
                  flow,
                  modules: [...source.matchAll(/["']\.\/molecules\/([^"']+)["']/g)].flatMap(
                    (match) => Option.toArray(Option.fromUndefinedOr(match[1])),
                  ),
                },
              ],
              () => !flow.startsWith("molecules/"),
            ),
          ),
        ),
    }),
  );
