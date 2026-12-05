// Molecules, the middle layer of a recipe (ADR 25). A molecule is
// YAML that composes the SDK's blocks (the atoms) and other molecules into a
// widget with a small responsibility, and comes back with an outcome its
// caller routes. It never ends a run, parks, or loops; an organism, the flow
// document that uses it, decides those.
//
// A molecule compiles to a generated module whose default export is a block
// the organism's compile uses by name, like any of the catalogue's. What the
// organism's checks need of it (its inputs, outcomes, failures, step names,
// the subjects it suits and what it leaves to do) is worked out here from its
// body, not declared.

import { CurrentNode, PlanNodes, printJson } from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  blockNamed,
  catalogueLines,
  checkMolecule,
  emitMoleculeSteps,
  inCatalogue,
  isReturn,
  isStage,
  isUse,
  type MoleculeBlock,
  moleculeImport,
  type PlanNode,
  planOfSteps,
  type Problem,
  type Step,
  Steps,
  subjectsOfBlock,
  usesOf,
  type UseStep,
  withMolecules,
} from "./compose.ts";

export const MoleculeDocument = Schema.Struct({
  molecule: Schema.String,
  about: Schema.String,
  // Each input, by name, and a word for what it takes, for a listing.
  input: Schema.Record(Schema.String, Schema.String),
  // Each outcome it returns, and a word for what that binds.
  outcomes: Schema.Record(Schema.String, Schema.String),
  // The outcomes a caller must route, beside those that leave something to do.
  mustRoute: Schema.optionalKey(Schema.Array(Schema.String)),
  steps: Steps,
});

export type MoleculeDocument = typeof MoleculeDocument.Type;

// A molecule's compile: the module it generates, the block its organism's
// compile checks it as, and its plan, which a chart expands its calls into.
export type CompiledMolecule = {
  readonly name: string;
  readonly module: string;
  readonly source: string;
  readonly molecule: MoleculeBlock;
  readonly plan: ReadonlyArray<PlanNode>;
};

type Contract = MoleculeBlock["block"];

// What is wrong with the molecules' names: an organism uses a molecule by its
// name, as it does a block, and its module and import are named from it, so
// a name is one no block or other molecule has, makes a file name, and stays
// apart from the rest once spelled as an import.
const misnamed = (documents: ReadonlyArray<MoleculeDocument>): ReadonlyArray<Problem> =>
  documents.flatMap((document, index) => {
    const name = document.molecule;
    const earlier = documents.slice(0, index).map((each) => each.molecule);

    const clash = earlier.find(
      (each) => each !== name && moleculeImport(each) === moleculeImport(name),
    );

    return [
      ...Arr.filter(["is a block's name: name the molecule another way"], () => inCatalogue(name)),
      ...Arr.filter(["is another molecule's name too"], () => earlier.includes(name)),
      ...Arr.filter(["names a file, so it can't hold a /"], () => name.includes("/")),
      ...Option.toArray(
        Option.map(
          Option.fromUndefinedOr(clash),
          (other) => `reads as ${other} once it is a name in code: name one of them another way`,
        ),
      ),
    ].map((message) => ({ path: name, message }));
  });

// The molecules a molecule uses, and so must compile first.
const molecularUses = (
  document: MoleculeDocument,
  named: ReadonlySet<string>,
): ReadonlyArray<string> => usesOf(document.steps).filter((name) => named.has(name));

// The molecules in an order each compiles after those it uses, or the cycle
// that makes that impossible: molecules are a DAG (ADR 25, decision 3).
const ordered = (
  documents: ReadonlyArray<MoleculeDocument>,
): Result.Result<ReadonlyArray<MoleculeDocument>, ReadonlyArray<Problem>> => {
  const byName = new Map(documents.map((document) => [document.molecule, document]));
  const names = new Set(byName.keys());
  const done: Array<MoleculeDocument> = [];
  const placed = new Set<string>();

  const visit = (name: string, path: ReadonlyArray<string>): Option.Option<Problem> => {
    if (placed.has(name)) {
      return Option.none();
    }

    if (path.includes(name)) {
      return Option.some({
        path: name,
        message: `molecules can't use themselves: ${[...path, name].join(" → ")}`,
      });
    }

    return Option.flatMap(Option.fromUndefinedOr(byName.get(name)), (document) => {
      for (const used of molecularUses(document, names)) {
        const problem = visit(used, [...path, name]);

        if (Option.isSome(problem)) {
          return problem;
        }
      }

      placed.add(name);
      done.push(document);

      return Option.none<Problem>();
    });
  };

  const problems = documents.flatMap((document) => Option.toArray(visit(document.molecule, [])));

  return Option.match(
    Option.liftPredicate(problems, (found) => found.length > 0),
    {
      onNone: () => Result.succeed(done),
      onSome: Result.fail,
    },
  );
};

// Every use step in the steps, its branches' included.
const useSteps = (steps: ReadonlyArray<Step>): ReadonlyArray<UseStep> =>
  steps.flatMap((step) => {
    if (isUse(step)) {
      return [step, ...Object.values(step.on ?? {}).flatMap((branch) => useSteps(branch.steps))];
    }

    if (isStage(step)) {
      return Object.values(step.on ?? {}).flatMap((branch) => useSteps(branch.steps));
    }

    return [];
  });

const blocksOf = (steps: ReadonlyArray<Step>) =>
  usesOf(steps).flatMap((name) =>
    Option.toArray(Option.map(blockNamed(name), (block) => [name, block] as const)),
  );

const unique = (names: ReadonlyArray<string>) => [...new Set(names)];

const without = (names: ReadonlyArray<string>, gone: ReadonlyArray<string>) =>
  unique(names.filter((name) => !gone.includes(name)));

// What is left to do at each of the molecule's ways out, by the outcome it
// returns there: what its blocks opened on the way, less what they closed,
// as the organism's order check walks a document.
const openAtReturns = (
  steps: ReadonlyArray<Step>,
  open: ReadonlyArray<string>,
): ReadonlyArray<readonly [string, ReadonlyArray<string>]> => {
  const [step, ...rest] = steps;

  if (steps.length === 0) {
    return [];
  }

  if (isReturn(step)) {
    return [[step.return, open]];
  }

  if (!isUse(step)) {
    return openAtReturns(rest, open);
  }

  return Option.match(blockNamed(step.use), {
    onNone: () => openAtReturns(rest, open),
    onSome: (block) => {
      const closes: ReadonlyArray<string> = block.closes;
      const opens: ReadonlyArray<string> = block.opens;
      const entered = unique([...without(open, closes), ...opens]);
      const routed = Object.entries(step.on ?? {});

      const branches = routed.flatMap(([outcome, branch]) =>
        openAtReturns(
          [...branch.steps, ...rest],
          unique([
            ...entered,
            ...Option.getOrElse(
              Record.get(block.opensOn, outcome),
              (): ReadonlyArray<string> => [],
            ),
          ]),
        ),
      );

      const everyOutcome = Object.keys(block.outcomes).every((key) => key in (step.on ?? {}));

      const past = Option.match(
        Option.liftPredicate(block, () => block.exhaustive && everyOutcome),
        { onNone: () => openAtReturns(rest, entered), onSome: () => [] },
      );

      return [...branches, ...past];
    },
  });
};

// The contract a molecule's body adds up to, as the block its organism's
// compile checks it as. Its failures pass through it, typed as its blocks
// settled them; it decides nothing about them (ADR 25, decision 2).
const inferBlock = (document: MoleculeDocument, outcomes: ReadonlyArray<string>): Contract => {
  const inner = blocksOf(document.steps);
  const names = inner.map(([name]) => name);
  const blocks = inner.map(([, block]) => block);
  const exits = openAtReturns(document.steps, []);

  // What every way out leaves to do, which a caller owes whatever it routes,
  // and what only some outcomes leave, which it owes on those.
  const always = without(
    unique(exits.flatMap(([, open]) => open)),
    unique(exits.flatMap(([, open]) => exits.flatMap(([, other]) => without(open, other)))),
  );

  const opensOn = Record.fromEntries(
    outcomes.map((outcome) => [
      outcome,
      without(
        unique(exits.filter(([name]) => name === outcome).flatMap(([, open]) => open)),
        always,
      ),
    ]),
  );

  const owing = outcomes.filter((outcome) => (opensOn[outcome] ?? []).length > 0);

  return {
    name: document.molecule,
    about: document.about,
    failures: Object.fromEntries(blocks.flatMap((block) => Object.entries(block.failures))),
    inputKinds: document.input,
    outputKinds: "the outcome it returned, and what that binds",
    outcomeKinds: document.outcomes,
    fixed: [],
    either: [],
    before: without(
      blocks.flatMap((block): ReadonlyArray<string> => block.before),
      names,
    ),
    needs: without(
      blocks.flatMap((block): ReadonlyArray<string> => block.needs),
      names,
    ),
    opens: always,
    closes: unique(blocks.flatMap((block): ReadonlyArray<string> => block.closes)),
    opensOn,
    inputs: Record.map(document.input, () => "required"),
    outcomes: Record.fromEntries(outcomes.map((outcome) => [outcome, true] as const)),
    mustRoute: unique([...(document.mustRoute ?? []), ...owing]),
    exhaustive: true,
    waits: blocks.some((block) => block.waits),
    last: false,
    progressOn: outcomes.filter(() => blocks.some((block) => block.waits)),
    progressUnless: Option.none(),
    stepNames: unique(blocks.flatMap((block): ReadonlyArray<string> => block.stepNames)),
    suits: Option.none(),
    records: blocks.flatMap((block) => block.records),
    recordsInput: Option.none(),
    contributes: {},
  };
};

// The subjects a molecule suits: those all its blocks suit.
const suitsOf = (steps: ReadonlyArray<Step>): ReadonlyArray<string> => {
  const each = usesOf(steps).map((name) =>
    Option.getOrElse(subjectsOfBlock(name), (): ReadonlyArray<string> => []),
  );

  const [first = [], ...rest] = each;

  return first.filter((subject) => rest.every((other) => other.includes(subject)));
};

// The blocks a molecule reaches, through the molecules it uses too.
const atomsOf = (
  steps: ReadonlyArray<Step>,
  compiled: { readonly [name: string]: MoleculeBlock },
): ReadonlyArray<string> =>
  unique(
    usesOf(steps).flatMap((name) =>
      Option.match(Record.get(compiled, name), {
        onNone: () => [name],
        onSome: (molecule) => molecule.atoms,
      }),
    ),
  );

// The type of each input, from the inputs of the blocks it is wired into: a
// molecule declares no types, and `tsc` holds every use of it to agree.
const inputTypes = (document: MoleculeDocument): Result.Result<string, ReadonlyArray<Problem>> => {
  const wired = useSteps(document.steps).flatMap((step) =>
    Object.entries(step.in ?? {}).flatMap(([key, reference]) =>
      Option.toArray(
        Option.map(Option.liftPredicate(reference, Predicate.isString), (each) => ({
          use: step.use,
          key,
          reference: each,
        })),
      ),
    ),
  );

  const fields = Object.keys(document.input).map((name) => {
    const sites = wired.filter((site) => site.reference === `input.${name}`);

    return {
      name,
      type: sites.map((site) => `In<${printJson(site.use)}>[${printJson(site.key)}]`).join(" & "),
    };
  });

  const unused = fields.filter((field) => field.type.length === 0);

  return Option.match(
    Option.liftPredicate(unused, (found) => found.length > 0),
    {
      onNone: () =>
        Result.succeed(
          `{ ${fields.map((field) => `readonly ${printJson(field.name)}: ${field.type}`).join("; ")} }`,
        ),
      onSome: (found) =>
        Result.fail(
          found.map((field) => ({
            path: `input.${field.name}`,
            message:
              "is wired into no block, so nothing says its type: wire it whole into a block's input",
          })),
        ),
    },
  );
};

const moduleOf = (name: string) => `${name}.ts`;

const emitModule = (document: MoleculeDocument, types: string, sdk: string) => {
  const lines = catalogueLines(usesOf(document.steps), (molecule) => `./${molecule.module}`);

  const body = emitMoleculeSteps(document.steps, "    ");

  return [
    `// Generated from the molecule ${document.molecule}; change the molecule, not this file.`,
    `import { Blocks, Molecules } from ${printJson(sdk)};`,
    `import * as Effect from "effect/Effect";`,
    `import * as Option from "effect/Option";`,
    ...lines.imports,
    "",
    `const { ${lines.named} } = Blocks;`,
    "",
    "// Its nodes are the call's own, each under the node the organism ran it at.",
    "const PlanNodes = { at: Molecules.at, branched: Molecules.branched };",
    ...lines.catalogue,
    "",
    'type In<B extends keyof typeof catalogue> = Parameters<(typeof catalogue)[B]["run"]>[0];',
    "",
    `const run = (input: ${types}) =>`,
    "  Effect.gen(function* () {",
    ...body,
    "  });",
    "",
    "type Out = Effect.Success<ReturnType<typeof run>>;",
    "",
    "// Each outcome's reader: the value its return bound, or none.",
    `export default Molecules.define(${printJson(document.molecule)}, run, {`,
    ...Object.keys(document.outcomes).map(
      (outcome) =>
        `  ${printJson(outcome)}: (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: ${printJson(outcome)} }> => each.$outcome === ${printJson(outcome)}),`,
    ),
    "});",
    "",
  ].join("\n");
};

const named = (molecule: string, problems: ReadonlyArray<Problem>) =>
  problems.map((problem) => ({ ...problem, path: `${molecule}: ${problem.path}` }));

// Each return names an outcome the molecule declares, and each declared one
// is returned somewhere.
const useless = (steps: ReadonlyArray<Step>, outcomes: ReadonlyArray<string>) => {
  const returns = (inner: ReadonlyArray<Step>): ReadonlyArray<string> =>
    inner.flatMap((step) => {
      if (isReturn(step)) {
        return [step.return];
      }

      if (isUse(step) || isStage(step)) {
        return Object.values(step.on ?? {}).flatMap((branch) => returns(branch.steps));
      }

      return [];
    });

  const found = returns(steps);

  return [
    ...found.flatMap((outcome) =>
      Option.toArray(
        Option.map(
          Option.liftPredicate(outcome, (each) => !outcomes.includes(each)),
          (each) => ({ path: "steps", message: `returns ${each}, which outcomes doesn't list` }),
        ),
      ),
    ),
    ...outcomes.flatMap((outcome) =>
      Option.toArray(
        Option.map(
          Option.liftPredicate(outcome, (each) => !found.includes(each)),
          (each) => ({ path: `outcomes.${each}`, message: "is never returned" }),
        ),
      ),
    ),
  ];
};

// Each molecule's module and the block it is, in an order each compiles
// after those it uses, or what is wrong with them.
export const compileMolecules = (
  documents: ReadonlyArray<MoleculeDocument>,
  sdk = "@chernabog/sdk",
): Result.Result<ReadonlyArray<CompiledMolecule>, ReadonlyArray<Problem>> =>
  Result.flatMap(
    Option.match(
      Option.liftPredicate(misnamed(documents), (found) => found.length > 0),
      { onNone: () => ordered(documents), onSome: Result.fail },
    ),
    (inOrder) => {
      const compiled: { [name: string]: MoleculeBlock } = {};
      const out: Array<CompiledMolecule> = [];
      const problems: Array<Problem> = [];

      for (const document of inOrder) {
        withMolecules(compiled, () => {
          const outcomes = Object.keys(document.outcomes);

          const returned = useless(document.steps, outcomes);

          const checked = [
            ...checkMolecule(document.steps, Object.keys(document.input)),
            ...returned,
          ];

          if (checked.length > 0) {
            for (const problem of named(document.molecule, checked)) {
              problems.push(problem);
            }

            return;
          }

          Result.match(inputTypes(document), {
            onFailure: (found) => {
              for (const problem of named(document.molecule, found)) {
                problems.push(problem);
              }
            },
            onSuccess: (types) => {
              const molecule: MoleculeBlock = {
                block: inferBlock(document, outcomes),
                suits: suitsOf(document.steps),
                atoms: atomsOf(document.steps, compiled),
                module: moduleOf(document.molecule),
              };

              compiled[document.molecule] = molecule;

              out.push({
                name: document.molecule,
                module: molecule.module,
                source: emitModule(document, types, sdk),
                molecule,
                plan: planOfSteps(document.steps),
              });
            },
          });
        });
      }

      return Option.match(
        Option.liftPredicate(problems, (found) => found.length > 0),
        {
          onNone: () => Result.succeed(out),
          onSome: Result.fail,
        },
      );
    },
  );

// An organism's compile, with the molecules usable by name.
export const withCompiled = <A>(compiled: ReadonlyArray<CompiledMolecule>, compile: () => A): A =>
  withMolecules(Record.fromEntries(compiled.map((each) => [each.name, each.molecule])), compile);

// What a generated molecule module's code calls.

// A molecule as its callers use it: its run, which passes its blocks'
// failures through as they settled them, ignoring a caller's own meaning for
// them, and its outcomes' readers, which its generated module writes out.
export const define = <Input, Output, E, R, Outcomes>(
  name: string,
  run: (input: Input) => Effect.Effect<Output, E, R>,
  outcomes: Outcomes,
) => ({
  name,
  run: (input: Input, _overrides: { readonly [tag: string]: string } = {}) => run(input),
  outcomes,
});

// The node `id` of a molecule's step, under the node its caller ran it at:
// `attempt/worktree`, in the caller's round when it has none of its own.
const under = (id: string, round: Option.Option<number>) =>
  Effect.map(CurrentNode, (outer) => ({
    id: Option.match(outer, { onNone: () => id, onSome: (node) => `${node.id}/${id}` }),
    round: Option.orElse(round, () => Option.flatMap(outer, (node) => node.round)),
  }));

export const at =
  (id: string, round: Option.Option<number>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(under(id, round), (node) => PlanNodes.at(node.id, node.round)(effect));

export const branched = (id: string, round: Option.Option<number>, outcome: string) =>
  Effect.flatMap(under(id, round), (node) => PlanNodes.branched(node.id, node.round, outcome));
