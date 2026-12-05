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

import type { Contract } from "./block.ts";
import {
  blockNamed,
  catalogueLines,
  checkMolecule,
  emitMoleculeSteps,
  type FlowDocument,
  generate,
  inCatalogue,
  isForEach,
  isRepeat,
  isReturn,
  isStage,
  isUse,
  type Library,
  type Molecule,
  moleculeImport,
  NO_MOLECULES,
  phaseGaps as composePhaseGaps,
  planOfSteps,
  type Problem,
  problemsOfIssue,
  read,
  remainingOutcome,
  type Step,
  Steps,
  subjectsOfBlock,
  usesOf,
  type UseStep,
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

const decodeMolecule = Schema.decodeUnknownResult(MoleculeDocument);

// A molecule's compile: what its organism's compile uses it by (its
// contract, the atoms it reaches, its module and its plan), its name, and the
// module's source.
export type CompiledMolecule = Molecule & {
  readonly name: string;
  readonly source: string;
};

// The compiled molecules, by name, as an organism's check, plan and generate
// take them.
export const libraryOf = (compiled: ReadonlyArray<CompiledMolecule>): Library =>
  Record.fromEntries(compiled.map((each) => [each.name, each]));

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

const blocksOf = (library: Library, steps: ReadonlyArray<Step>) =>
  usesOf(steps).flatMap((name) =>
    Option.toArray(Option.map(blockNamed(library, name), (block) => [name, block] as const)),
  );

// A molecule document's name, which one that won't read may still say.
const decodeName = Schema.decodeUnknownOption(Schema.Struct({ molecule: Schema.String }));

const unique = (names: ReadonlyArray<string>) => [...new Set(names)];

const without = (names: ReadonlyArray<string>, gone: ReadonlyArray<string>) =>
  unique(names.filter((name) => !gone.includes(name)));

// The subjects a molecule suits: those all its blocks suit.
const suitsOf = (library: Library, steps: ReadonlyArray<Step>): ReadonlyArray<string> => {
  const each = usesOf(steps).map((name) =>
    Option.getOrElse(subjectsOfBlock(library, name), (): ReadonlyArray<string> => []),
  );

  const [first = [], ...rest] = each;

  return first.filter((subject) => rest.every((other) => other.includes(subject)));
};

// A way out of a molecule: the outcome it returns there, what its blocks
// left to do on the way (opened, less what they closed), and what they did
// (closed), as the organism's order check walks a document.
type Exit = {
  readonly outcome: string;
  readonly open: ReadonlyArray<string>;
  readonly closed: ReadonlyArray<string>;
};

const exitsOf = (
  library: Library,
  steps: ReadonlyArray<Step>,
  open: ReadonlyArray<string>,
  closed: ReadonlyArray<string>,
): ReadonlyArray<Exit> => {
  const [step, ...rest] = steps;

  if (steps.length === 0) {
    return [];
  }

  if (isReturn(step)) {
    return [{ outcome: step.return, open, closed }];
  }

  // A stage's branches go out by their own returns or on to the steps after
  // it; it may take none of them.
  if (isStage(step)) {
    return [
      ...Object.values(step.on ?? {}).flatMap((branch) =>
        exitsOf(library, [...branch.steps, ...rest], open, closed),
      ),
      ...exitsOf(library, rest, open, closed),
    ];
  }

  // A body that may run goes out by its returns, or past it as it was: a
  // body's work is done only where it ran.
  if (isRepeat(step)) {
    return [
      ...exitsOf(library, step.repeat.steps, open, closed),
      ...exitsOf(library, rest, open, closed),
    ];
  }

  if (isForEach(step)) {
    return [...exitsOf(library, step.steps, open, closed), ...exitsOf(library, rest, open, closed)];
  }

  if (!isUse(step)) {
    return exitsOf(library, rest, open, closed);
  }

  return Option.match(blockNamed(library, step.use), {
    onNone: () => exitsOf(library, rest, open, closed),
    onSome: (block) => {
      const entered = unique([...without(open, block.closes), ...block.opens]);
      const did = unique([...closed, ...block.closes]);

      const on = (table: Contract["opensOn"], outcome: string) =>
        Option.getOrElse(Record.get(table, outcome), (): ReadonlyArray<string> => []);

      const branches = Object.entries(step.on ?? {}).flatMap(([outcome, branch]) =>
        exitsOf(
          library,
          [...branch.steps, ...rest],
          unique([...without(entered, on(block.closesOn, outcome)), ...on(block.opensOn, outcome)]),
          unique([...did, ...on(block.closesOn, outcome)]),
        ),
      );

      // Each outcome it doesn't route goes on to the steps after it, having
      // done what a molecule's way out by it did; a block that may come to
      // none of its outcomes goes on as it entered.
      const unrouted = Object.keys(block.outcomes).filter((key) => !(key in (step.on ?? {})));

      // The one outcome left unrouted, which the steps after it read, opens
      // what it opens there too.
      const remaining = remainingOutcome(library, step);

      const opensPast = (outcome: string) =>
        Option.getOrElse(
          Option.map(
            Option.filter(remaining, (left) => left === outcome),
            (left) => on(block.opensOn, left),
          ),
          (): ReadonlyArray<string> => [],
        );

      // Once for each different thing those outcomes do, not each outcome.
      const doing = Arr.dedupeWith(
        unrouted.map((outcome) => ({
          closes: on(block.closesOn, outcome),
          opens: opensPast(outcome),
        })),
        (one, other) =>
          [...one.closes.toSorted(), "|", ...one.opens.toSorted()].join("\n") ===
          [...other.closes.toSorted(), "|", ...other.opens.toSorted()].join("\n"),
      );

      const past = [
        ...doing.flatMap(({ closes, opens }) =>
          exitsOf(
            library,
            rest,
            unique([...without(entered, closes), ...opens]),
            unique([...did, ...closes]),
          ),
        ),
        ...Arr.filter([0], () => !block.exhaustive).flatMap(() =>
          exitsOf(library, rest, entered, did),
        ),
      ];

      // A step that may not run leaves the way out as it was.
      const skipped = Option.match(Option.fromUndefinedOr(step.if), {
        onNone: (): ReadonlyArray<Exit> => [],
        onSome: () => exitsOf(library, rest, open, closed),
      });

      return [...branches, ...past, ...skipped];
    },
  });
};

// What all the given ways out did.
const doneOnEvery = (exits: ReadonlyArray<Exit>) =>
  Option.match(Arr.head(exits), {
    onNone: (): ReadonlyArray<string> => [],
    onSome: (first) =>
      first.closed.filter((each) => exits.every((exit) => exit.closed.includes(each))),
  });

// The contract a molecule's body adds up to, as its organism's compile checks
// it. It raises what its blocks raise, passed through it unsettled, and
// decides nothing about them: the step of its organism that uses it says what
// each means (ADR 25, decision 2).
const inferContract = (
  library: Library,
  document: MoleculeDocument,
  outcomes: ReadonlyArray<string>,
): Contract => {
  const inner = blocksOf(library, document.steps);
  const names = inner.map(([name]) => name);
  const blocks = inner.map(([, block]) => block);
  const exits = exitsOf(library, document.steps, [], []);
  const exitsBy = (outcome: string) => exits.filter((exit) => exit.outcome === outcome);

  // What every way out leaves to do, which a caller owes whatever it routes,
  // and what only some outcomes leave, which it owes on those.
  const always = without(
    unique(exits.flatMap((exit) => exit.open)),
    unique(exits.flatMap((exit) => exits.flatMap((other) => without(exit.open, other.open)))),
  );

  const opensOn = Record.fromEntries(
    outcomes.map((outcome) => [
      outcome,
      without(unique(exitsBy(outcome).flatMap((exit) => exit.open)), always),
    ]),
  );

  // What every way out does, and what every way out by an outcome does: a
  // caller counts on it done only where each way there did it.
  const closes = doneOnEvery(exits);

  const closesOn = Record.fromEntries(
    outcomes.map((outcome) => [outcome, without(doneOnEvery(exitsBy(outcome)), closes)]),
  );

  const owing = outcomes.filter((outcome) => (opensOn[outcome] ?? []).length > 0);

  return {
    name: document.molecule,
    about: document.about,
    raises: unique(blocks.flatMap((block) => block.raises)).toSorted(),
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
    opensOn,
    closes,
    closesOn,
    inputs: Record.map(document.input, () => "required"),
    outcomes: Record.fromEntries(outcomes.map((outcome) => [outcome, true] as const)),
    mustRoute: unique([...(document.mustRoute ?? []), ...owing]),
    exhaustive: true,
    waits: blocks.some((block) => block.waits),
    last: false,
    progressOn: outcomes.filter(() => blocks.some((block) => block.waits)),
    progressUnless: Option.none(),
    stepNames: unique(blocks.flatMap((block): ReadonlyArray<string> => block.stepNames)),
    suits: Option.some(suitsOf(library, document.steps)),
    records: blocks.flatMap((block) => block.records),
    recordsInput: Option.none(),
    contributes: {},
  };
};

// The blocks a molecule reaches, through the molecules it uses too.
const atomsOf = (library: Library, steps: ReadonlyArray<Step>): ReadonlyArray<string> =>
  unique(
    usesOf(steps).flatMap((name) =>
      Option.match(Record.get(library, name), {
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

const emitModule = (library: Library, document: MoleculeDocument, types: string, sdk: string) => {
  // A molecule's module sits beside those of the molecules it uses.
  const lines = catalogueLines(
    library,
    usesOf(document.steps),
    (molecule) => `./${molecule.module}`,
  );

  const body = emitMoleculeSteps(document.steps, "    ", library);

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

// One molecule's compile, with the molecules it uses in `library`.
const compileOne = (
  library: Library,
  document: MoleculeDocument,
  sdk: string,
): Result.Result<CompiledMolecule, ReadonlyArray<Problem>> => {
  const outcomes = Object.keys(document.outcomes);

  const checked = [
    ...checkMolecule(document.steps, Object.keys(document.input), library),
    ...useless(document.steps, outcomes),
  ];

  if (checked.length > 0) {
    return Result.fail(checked);
  }

  return Result.map(inputTypes(document), (types) => ({
    name: document.molecule,
    contract: inferContract(library, document, outcomes),
    routeChosen: document.mustRoute ?? [],
    atoms: atomsOf(library, document.steps),
    module: moduleOf(document.molecule),
    plan: planOfSteps(document.steps, library),
    source: emitModule(library, document, types, sdk),
  }));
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
      // Each compiles with those before it usable by name, which, in this
      // order, are all it uses.
      const compiled: Array<CompiledMolecule> = [];
      const problems: Array<Problem> = [];
      const failed = new Set<string>();

      for (const document of inOrder) {
        // One that uses a molecule with problems isn't compiled: those
        // problems are what is wrong, not that it can't find the molecule.
        if (usesOf(document.steps).some((name) => failed.has(name))) {
          failed.add(document.molecule);

          continue;
        }

        Result.match(compileOne(libraryOf(compiled), document, sdk), {
          onFailure: (found) => {
            failed.add(document.molecule);

            for (const problem of named(document.molecule, found)) {
              problems.push(problem);
            }
          },
          onSuccess: (molecule) => {
            compiled.push(molecule);
          },
        });
      }

      return Option.match(
        Option.liftPredicate(problems, (found) => found.length > 0),
        {
          onNone: () => Result.succeed(compiled),
          onSome: Result.fail,
        },
      );
    },
  );

// A molecule's document as a repo has it, and where it is (its file), which
// a problem in it names.
export type MoleculeSource = { readonly origin: string; readonly contents: Schema.Json };

// A problem in a flow's compile: in the organism, or, with an origin, in the
// molecule there.
export type FlowProblem = Problem & { readonly origin?: string };

// What an organism compiles to: its flow file, and the module of each
// molecule it reaches, which the flow file imports from molecules/ beside it.
export type CompiledFlow = {
  readonly flow: string;
  readonly modules: ReadonlyArray<{
    readonly name: string;
    readonly module: string;
    readonly source: string;
  }>;
};

// Each document by name, with where it came from.
type Found = { readonly origin: string; readonly document: MoleculeDocument };

// The molecules `names` reach, through those they use too, from the ones
// there are; or the problems of those it reached: one that won't read, and a
// name two of them have.
const reached = (
  names: ReadonlyArray<string>,
  sources: ReadonlyArray<MoleculeSource>,
): Result.Result<ReadonlyArray<Found>, ReadonlyArray<FlowProblem>> => {
  const decoded = sources.map((source) => ({
    origin: source.origin,
    read: Result.mapError(decodeMolecule(source.contents), (error) => problemsOfIssue(error.issue)),
  }));

  // A molecule is reached by its name, which a document that won't read may
  // still say.
  const nameOf = (source: MoleculeSource) =>
    Option.map(decodeName(source.contents), (each) => each.molecule);

  const sourcesNamed = (name: string) =>
    decoded.filter((_, index) =>
      Option.exists(Option.flatMap(Arr.get(sources, index), nameOf), (each) => each === name),
    );

  const found: Array<Found> = [];
  const problems: Array<FlowProblem> = [];
  const seen = new Set<string>();

  const visit = (name: string): void => {
    if (seen.has(name)) {
      return;
    }

    seen.add(name);

    const each = sourcesNamed(name);

    // Two packages, or a package and the repo, can't both say what a name
    // means until names are scoped by package (#820).
    if (each.length > 1) {
      for (const one of each) {
        problems.push({
          origin: one.origin,
          path: "molecule",
          message: `${name} is a molecule in ${each.map((other) => other.origin).join(" and ")}: keep one`,
        });
      }

      return;
    }

    for (const one of each) {
      Result.match(one.read, {
        onFailure: (wrong) => {
          for (const problem of wrong) {
            problems.push({ ...problem, origin: one.origin });
          }
        },
        onSuccess: (document) => {
          found.push({ origin: one.origin, document });
          usesOf(document.steps).forEach(visit);
        },
      });
    }
  };

  names.forEach(visit);

  return Option.match(
    Option.liftPredicate(problems, (all) => all.length > 0),
    { onNone: () => Result.succeed(found), onSome: Result.fail },
  );
};

// A molecule's problem at the molecule it is in: its path starts with the
// molecule's name (named), or is the name.
const locate = (problem: Problem, found: ReadonlyArray<Found>): FlowProblem =>
  Option.match(
    Arr.findFirst(
      found.toSorted((one, other) => other.document.molecule.length - one.document.molecule.length),
      (each) =>
        problem.path === each.document.molecule ||
        problem.path.startsWith(`${each.document.molecule}: `),
    ),
    {
      onNone: () => problem,
      onSome: (each) => ({
        origin: each.origin,
        path: Option.getOrElse(
          Option.liftPredicate(
            problem.path.slice(each.document.molecule.length + 2),
            (rest) => problem.path.startsWith(`${each.document.molecule}: `) && rest.length > 0,
          ),
          () => "molecule",
        ),
        message: problem.message,
      }),
    },
  );

// An organism's flow file and its molecules' modules, from its document and
// every molecule document the repo can use (its own and its packages'): the
// molecules it reaches compile first, in an order each compiles after those
// it uses, then the organism over them. `sdk` is where the files import the
// SDK from, and `stages` the files in the repo's .chernabog/stages/.
export const compileFlow = (input: {
  readonly document: Schema.Json;
  readonly molecules: ReadonlyArray<MoleculeSource>;
  readonly sdk?: string;
  readonly stages?: ReadonlyArray<string>;
}): Result.Result<CompiledFlow, ReadonlyArray<FlowProblem>> => {
  const sdk = input.sdk ?? "@chernabog/sdk";

  // A molecule document that names no molecule can't be reached, nor told
  // apart from one the organism doesn't use: say so at its file.
  const nameless = input.molecules
    .filter((source) => Option.isNone(decodeName(source.contents)))
    .map((source): FlowProblem => ({
      origin: source.origin,
      path: "molecule",
      message: "names no molecule: give it `molecule: <name>`, the name a flow uses it by",
    }));

  if (nameless.length > 0) {
    return Result.fail(nameless);
  }

  return Result.flatMap(read(input.document), (document) =>
    Result.flatMap(reached(usesOf(document.steps), input.molecules), (found) =>
      Result.flatMap(
        Result.mapError(
          compileMolecules(
            found.map((each) => each.document),
            sdk,
          ),
          (problems) => problems.map((problem) => locate(problem, found)),
        ),
        (compiled) =>
          Result.map(generate(document, sdk, input.stages ?? [], libraryOf(compiled)), (flow) => ({
            flow,
            modules: compiled.map((each) => ({
              name: each.name,
              module: each.module,
              source: each.source,
            })),
          })),
      ),
    ),
  );
};

// The phases a repo's flow documents read and record, as Compose.phaseGaps
// says, with what the molecules they reach record counted at their steps.
// Molecules with problems count for nothing: compiling says what is wrong.
export const phaseGaps = (
  documents: ReadonlyArray<FlowDocument>,
  undeclared: ReadonlyArray<string>,
  molecules: ReadonlyArray<MoleculeSource>,
) => {
  const library = Result.getOrElse(
    Result.flatMap(
      reached(
        documents.flatMap((document) => usesOf(document.steps)),
        molecules,
      ),
      (found) =>
        Result.map(
          Result.mapError(
            compileMolecules(found.map((each) => each.document)),
            (problems): ReadonlyArray<FlowProblem> => problems,
          ),
          libraryOf,
        ),
    ),
    (): Library => NO_MOLECULES,
  );

  return composePhaseGaps(documents, undeclared, library);
};

// What a generated molecule module's code calls.

// A molecule as its callers use it: its run, which passes its blocks' errors
// through, typed, for the organism to settle, and its outcomes' readers,
// which its generated module writes out.
export const define = <Input, Output, E, R, Outcomes>(
  name: string,
  run: (input: Input) => Effect.Effect<Output, E, R>,
  outcomes: Outcomes,
) => ({ name, run, outcomes });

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
