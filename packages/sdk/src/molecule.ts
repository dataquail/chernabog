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
  type Branch,
  catalogueLines,
  checkMolecule,
  emitMoleculeSteps,
  type FlowDocument,
  generate,
  isForEach,
  isRepeat,
  isReturn,
  isStage,
  isUse,
  type Library,
  type Molecule,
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
import {
  bodyHash,
  contractChanges,
  contractHash,
  type RecordedContract,
  recordOf,
} from "./molecule-contract.ts";
import {
  aliasesNamed,
  isMoleculeName,
  keyOf,
  LOCAL,
  moduleFileOf,
  type MoleculeScope,
  resolveIn,
} from "./molecule-reference.ts";

export { contractChanges, type RecordedContract } from "./molecule-contract.ts";
export {
  aliasesNamed,
  aliasOf,
  keyOf,
  type MoleculeReference,
  type MoleculeScope,
  parseReference,
} from "./molecule-reference.ts";

export const MoleculeDocument = Schema.Struct({
  molecule: Schema.String,
  about: Schema.String,
  // Each input, by name, and a word for what it takes, for a listing. A name
  // ending in `?` is an input a caller needn't wire, which the molecule wires
  // only into inputs its blocks needn't be given either.
  input: Schema.Record(Schema.String, Schema.String),
  // Each outcome it returns, and a word for what that binds.
  outcomes: Schema.Record(Schema.String, Schema.String),
  // The outcomes a caller must route, beside those that leave something to do.
  mustRoute: Schema.optionalKey(Schema.Array(Schema.String)),
  steps: Steps,
});

export type MoleculeDocument = typeof MoleculeDocument.Type;

const decodeMolecule = Schema.decodeUnknownResult(MoleculeDocument);

// A molecule's input: its name, what it takes, and whether a caller needn't
// wire it (its document's `name?`).
type MoleculeInput = { readonly name: string; readonly kind: string; readonly optional: boolean };

const OPTIONAL = /\?$/;

const inputsOf = (document: MoleculeDocument): ReadonlyArray<MoleculeInput> =>
  Object.entries(document.input).map(([written, kind]) => ({
    name: written.replace(OPTIONAL, ""),
    kind,
    optional: OPTIONAL.test(written),
  }));

const optionalInputs = (document: MoleculeDocument) =>
  inputsOf(document)
    .filter((input) => input.optional)
    .map((input) => input.name);

// A molecule's document and where it is from: the repo, or a package at a
// major (ADR 25, decision 7).
export type PlacedMolecule = {
  readonly document: MoleculeDocument;
  readonly scope: MoleculeScope;
};

// One of the repo's own molecules, in .chernabog/molecules/.
export const local = (document: MoleculeDocument): PlacedMolecule => ({ document, scope: LOCAL });

// A molecule's compile: what its organism's compile uses it by (its
// contract, the atoms it reaches, its module, its plan and hashes), the name
// a flow uses it by, where it is from, its contract as a compile records it,
// and the module's source.
export type CompiledMolecule = Molecule & {
  readonly name: string;
  readonly scope: MoleculeScope;
  readonly record: RecordedContract;
  readonly source: string;
};

// The steps with each use of a sibling (`./name`) named as a flow names it:
// in a package's molecule, the package's at its major.
const resolveSteps = (scope: MoleculeScope, steps: ReadonlyArray<Step>): ReadonlyArray<Step> =>
  steps.map((step): Step => {
    const branched = <S extends { readonly on?: { readonly [outcome: string]: Branch } }>(
      call: S,
    ): S =>
      Option.match(Option.fromUndefinedOr(call.on), {
        onNone: () => call,
        onSome: (on) => ({
          ...call,
          on: Record.map(on, (branch) => ({ ...branch, steps: resolveSteps(scope, branch.steps) })),
        }),
      });

    if (isUse(step)) {
      return branched({ ...step, use: resolveIn(scope, step.use) });
    }

    if (isStage(step)) {
      return branched(step);
    }

    if (isRepeat(step)) {
      return { ...step, repeat: { ...step.repeat, steps: resolveSteps(scope, step.repeat.steps) } };
    }

    if (isForEach(step)) {
      return { ...step, steps: resolveSteps(scope, step.steps) };
    }

    return step;
  });

// A molecule as a compile goes by it: the name a flow uses it by, and its
// document with each use of a sibling named so too.
type Keyed = PlacedMolecule & { readonly key: string };

const keyed = (placed: PlacedMolecule): Keyed => ({
  key: keyOf(placed.scope, placed.document.molecule),
  scope: placed.scope,
  document: {
    ...placed.document,
    steps: resolveSteps(placed.scope, placed.document.steps),
  },
});

// The compiled molecules, by name, as an organism's check, plan and generate
// take them.
export const libraryOf = (compiled: ReadonlyArray<CompiledMolecule>): Library =>
  Record.fromEntries(compiled.map((each) => [each.name, each]));

// What is wrong with the molecules' names: a flow uses a molecule by its
// package, its name and its major, and its module is named from that, so a
// name is one a reference can hold, and no two molecules of one scope share
// one.
const misnamed = (molecules: ReadonlyArray<Keyed>): ReadonlyArray<Problem> =>
  molecules.flatMap((molecule, index) => {
    const earlier = molecules.slice(0, index).map((each) => each.key);

    return [
      ...Arr.filter(
        [
          "must be a molecule name: a lowercase letter or digit, then lowercase letters, digits, ., _ and -",
        ],
        () => !isMoleculeName(molecule.document.molecule),
      ),
      ...Arr.filter(["is another molecule's name too"], () => earlier.includes(molecule.key)),
    ].map((message) => ({ path: molecule.key, message }));
  });

// The molecules a molecule uses, and so must compile first.
const molecularUses = (molecule: Keyed, named: ReadonlySet<string>): ReadonlyArray<string> =>
  usesOf(molecule.document.steps).filter((name) => named.has(name));

// The molecules in an order each compiles after those it uses, or the cycle
// that makes that impossible: molecules are a DAG (ADR 25, decision 3).
const ordered = (
  molecules: ReadonlyArray<Keyed>,
): Result.Result<ReadonlyArray<Keyed>, ReadonlyArray<Problem>> => {
  const byName = new Map(molecules.map((molecule) => [molecule.key, molecule]));
  const names = new Set(byName.keys());
  const done: Array<Keyed> = [];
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

    return Option.flatMap(Option.fromUndefinedOr(byName.get(name)), (molecule) => {
      for (const used of molecularUses(molecule, names)) {
        const problem = visit(used, [...path, name]);

        if (Option.isSome(problem)) {
          return problem;
        }
      }

      placed.add(name);
      done.push(molecule);

      return Option.none<Problem>();
    });
  };

  const problems = molecules.flatMap((molecule) => Option.toArray(visit(molecule.key, [])));

  return Option.match(
    Option.liftPredicate(problems, (found) => found.length > 0),
    {
      onNone: () => Result.succeed(done),
      onSome: Result.fail,
    },
  );
};

// Every step in the steps, at any depth: its branches', rounds' and lanes'
// included.
const allSteps = (steps: ReadonlyArray<Step>): ReadonlyArray<Step> =>
  steps.flatMap((step): ReadonlyArray<Step> => {
    if (isUse(step) || isStage(step)) {
      return [step, ...Object.values(step.on ?? {}).flatMap((branch) => allSteps(branch.steps))];
    }

    if (isRepeat(step)) {
      return [step, ...allSteps(step.repeat.steps)];
    }

    if (isForEach(step)) {
      return [step, ...allSteps(step.steps)];
    }

    return [step];
  });

// Every use step in the steps, at any depth.
const useSteps = (steps: ReadonlyArray<Step>): ReadonlyArray<UseStep> =>
  allSteps(steps).filter(isUse);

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
  key: string,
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
    name: key,
    about: document.about,
    raises: unique(blocks.flatMap((block) => block.raises)).toSorted(),
    inputKinds: Record.fromEntries(inputsOf(document).map((input) => [input.name, input.kind])),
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
    inputs: Record.fromEntries(
      inputsOf(document).map((input) => [
        input.name,
        Option.match(
          Option.liftPredicate(input, (each) => each.optional),
          {
            onNone: () => "required" as const,
            onSome: () => "optional" as const,
          },
        ),
      ]),
    ),
    outcomes: Record.fromEntries(outcomes.map((outcome) => [outcome, true] as const)),
    mustRoute: unique([...(document.mustRoute ?? []), ...owing]),
    exhaustive: true,
    waits: blocks.some((block) => block.waits),
    boundsRounds: Option.none(),
    // A molecule that claims its run's item claims it as its claiming block.
    claims: Option.firstSomeOf(blocks.map((block) => block.claims)),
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

// How a field that needn't be given is written.
const optionalMark = (optional: boolean) => {
  if (optional) {
    return "?";
  }

  return "";
};

// An optional input may be wired only into inputs that needn't be given
// either, and never returned, since a caller may leave it out; and an input is
// declared once, optional or not.
const optionalWiring = (document: MoleculeDocument, library: Library): ReadonlyArray<Problem> => {
  const optional = optionalInputs(document);

  const isOptional = (reference: Schema.Json) =>
    Predicate.isString(reference) && optional.some((name) => reference === `input.${name}`);

  const at = (reference: Schema.Json) => `input.${String(reference).replace(/^input\./, "")}`;

  const wired = useSteps(document.steps).flatMap((step) =>
    Object.entries(step.in ?? {}).flatMap(([key, reference]) =>
      Arr.filter(
        [
          {
            path: at(reference),
            message: `is optional, so ${step.use}'s ${key}, which it must be given, can't take it: make the input required, or wire it where it needn't be given`,
          },
        ],
        () =>
          isOptional(reference) &&
          Option.exists(blockNamed(library, step.use), (block) => block.inputs[key] === "required"),
      ),
    ),
  );

  const returned = allSteps(document.steps)
    .filter(isReturn)
    .flatMap((step) =>
      Object.entries(step.with ?? {}).flatMap(([field, reference]) =>
        Arr.filter(
          [
            {
              path: at(reference),
              message: `is optional, so return ${step.return} can't give it as ${field}: a caller may leave it out, and the molecule's caller reads the field`,
            },
          ],
          () => isOptional(reference),
        ),
      ),
    );

  const twice = optional
    .filter((name) => Object.hasOwn(document.input, name))
    .map((name) => ({
      path: `input.${name}?`,
      message: `${name} is declared twice, optional and not: keep one`,
    }));

  return [...twice, ...wired, ...returned];
};

// The type of each input as a contract records it: the inputs of the blocks
// it reaches, through the molecules it is wired into, so a body that moves
// its blocks into a molecule of its own (change.publish into change.check)
// records the same type.
const resolvedTypes = (
  document: MoleculeDocument,
  library: Library,
): { readonly [input: string]: string } => {
  const recorded = (use: string, key: string) =>
    Option.flatMap(
      Option.filter(Record.get(library, use), (entry): entry is CompiledMolecule =>
        Predicate.hasProperty(entry, "record"),
      ),
      (molecule) => Option.fromUndefinedOr(molecule.record.inputs[key]?.type),
    );

  return Record.fromEntries(
    inputsOf(document).map(({ name }) => {
      const parts = useSteps(document.steps).flatMap((step) =>
        Object.entries(step.in ?? {})
          .filter(([, reference]) => reference === `input.${name}`)
          .flatMap(([key]) =>
            Option.match(recorded(step.use, key), {
              onNone: () => [`In<${printJson(step.use)}>[${printJson(key)}]`],
              onSome: (type) => type.split(" & "),
            }),
          ),
      );

      return [name, [...new Set(parts)].toSorted().join(" & ")];
    }),
  );
};

// The type of each input, from the inputs of the blocks it is wired into: a
// molecule declares no types, and `tsc` holds every use of it to agree.
const inputTypes = (
  document: MoleculeDocument,
): Result.Result<
  { readonly type: string; readonly fields: { readonly [input: string]: string } },
  ReadonlyArray<Problem>
> => {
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

  const fields = inputsOf(document).map(({ name, optional }) => {
    const sites = wired.filter((site) => site.reference === `input.${name}`);

    return {
      name,
      optional,
      type: sites.map((site) => `In<${printJson(site.use)}>[${printJson(site.key)}]`).join(" & "),
    };
  });

  const unused = fields.filter((field) => field.type.length === 0);

  return Option.match(
    Option.liftPredicate(unused, (found) => found.length > 0),
    {
      onNone: () =>
        Result.succeed({
          type: `{ ${fields.map((field) => `readonly ${printJson(field.name)}${optionalMark(field.optional)}: ${field.type}`).join("; ")} }`,
          fields: Record.fromEntries(fields.map((field) => [field.name, field.type])),
        }),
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

const emitModule = (
  library: Library,
  key: string,
  document: MoleculeDocument,
  types: string,
  sdk: string,
) => {
  // A molecule's module sits beside those of the molecules it uses.
  const lines = catalogueLines(
    library,
    usesOf(document.steps),
    (molecule) => `./${molecule.module}`,
  );

  const body = emitMoleculeSteps(document.steps, "    ", library);

  return [
    `// Generated from the molecule ${key}; change the molecule, not this file.`,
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
    `export default Molecules.define(${printJson(key)}, run, {`,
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

// The version a scope's molecules are at, as a plan records it.
const versionOf = (scope: MoleculeScope) => {
  switch (scope.kind) {
    case "local":
      return "local";
    case "package":
      return scope.version;
  }
};

// One molecule's compile, with the molecules it uses in `library`.
const compileOne = (
  library: Library,
  { document, key, scope }: Keyed,
  sdk: string,
): Result.Result<CompiledMolecule, ReadonlyArray<Problem>> => {
  const outcomes = Object.keys(document.outcomes);

  const checked = [
    ...checkMolecule(
      document.steps,
      inputsOf(document).map((input) => input.name),
      library,
    ),
    ...optionalWiring(document, library),
    ...useless(document.steps, outcomes),
  ];

  if (checked.length > 0) {
    return Result.fail(checked);
  }

  return Result.map(inputTypes(document), (types) => {
    const contract = inferContract(library, key, document, outcomes);
    const record = recordOf(contract, resolvedTypes(document, library));
    const plan = planOfSteps(document.steps, library);

    // The body hash of each molecule it uses, which its own covers.
    const uses = Record.fromEntries(
      usesOf(document.steps).flatMap((name) =>
        Option.toArray(
          Option.map(Record.get(library, name), (used) => [name, used.hashes.body] as const),
        ),
      ),
    );

    return {
      name: key,
      scope,
      record,
      contract,
      routeChosen: document.mustRoute ?? [],
      atoms: atomsOf(library, document.steps),
      module: moduleFileOf(key),
      plan,
      version: versionOf(scope),
      hashes: { contract: contractHash(record), body: bodyHash(plan, uses) },
      source: emitModule(library, key, document, types.type, sdk),
    };
  });
};

// Each molecule's module and the block it is, in an order each compiles
// after those it uses, or what is wrong with them.
export const compileMolecules = (
  placed: ReadonlyArray<PlacedMolecule>,
  sdk = "@chernabog/sdk",
): Result.Result<ReadonlyArray<CompiledMolecule>, ReadonlyArray<Problem>> =>
  Result.flatMap(
    Option.match(
      Option.liftPredicate(misnamed(placed.map(keyed)), (found) => found.length > 0),
      { onNone: () => ordered(placed.map(keyed)), onSome: Result.fail },
    ),
    (inOrder) => {
      // Each compiles with those before it usable by name, which, in this
      // order, are all it uses.
      const compiled: Array<CompiledMolecule> = [];
      const problems: Array<Problem> = [];
      const failed = new Set<string>();

      for (const molecule of inOrder) {
        // One that uses a molecule with problems isn't compiled: those
        // problems are what is wrong, not that it can't find the molecule.
        if (usesOf(molecule.document.steps).some((name) => failed.has(name))) {
          failed.add(molecule.key);

          continue;
        }

        Result.match(compileOne(libraryOf(compiled), molecule, sdk), {
          onFailure: (found) => {
            failed.add(molecule.key);

            for (const problem of named(molecule.key, found)) {
              problems.push(problem);
            }
          },
          onSuccess: (done) => {
            compiled.push(done);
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

// A molecule's document as a repo has it, where it is (its file), which a
// problem in it names, and where it is from: the repo's own, unless it says
// a package and the major a flow names it by.
export type MoleculeSource = {
  readonly origin: string;
  readonly contents: Schema.Json;
  readonly scope?: MoleculeScope;
};

// A problem in a flow's compile: in the organism, or, with an origin, in the
// molecule there.
export type FlowProblem = Problem & { readonly origin?: string };

// The contract each package's molecule had when a compile last recorded it,
// by the name a flow uses it by, with the version it was at.
export type RecordedContracts = {
  readonly [name: string]: { readonly version: string; readonly contract: RecordedContract };
};

// What an organism compiles to: its flow file; the module of each molecule
// it reaches, which the flow file imports from molecules/ beside it; the
// contract of each package's molecule it reaches, for the next compile to
// hold the major to; and what changed in one that only grew it.
export type CompiledFlow = {
  readonly flow: string;
  readonly modules: ReadonlyArray<{
    readonly name: string;
    readonly module: string;
    readonly source: string;
    // The molecule's file, where a problem in its module is.
    readonly origin: string;
  }>;
  readonly contracts: RecordedContracts;
  readonly notices: ReadonlyArray<FlowProblem>;
};

// Each molecule by the name a flow uses it by, with where it came from.
type Found = Keyed & { readonly origin: string };

const scopeOf = (source: MoleculeSource) => source.scope ?? LOCAL;

// The molecules `names` reach, through those they use too, from the ones
// there are; or the problems of those it reached: one that won't read, and
// two that a flow would use by one name.
const reached = (
  names: ReadonlyArray<string>,
  sources: ReadonlyArray<MoleculeSource>,
): Result.Result<ReadonlyArray<Found>, ReadonlyArray<FlowProblem>> => {
  const decoded = sources.map((source) => ({
    origin: source.origin,
    scope: scopeOf(source),
    // A molecule is reached by its name, which a document that won't read
    // may still say.
    key: Option.map(decodeName(source.contents), (each) => keyOf(scopeOf(source), each.molecule)),
    read: Result.mapError(decodeMolecule(source.contents), (error) => problemsOfIssue(error.issue)),
  }));

  const found: Array<Found> = [];
  const problems: Array<FlowProblem> = [];
  const seen = new Set<string>();

  const visit = (name: string): void => {
    if (seen.has(name)) {
      return;
    }

    seen.add(name);

    const each = decoded.filter((one) => Option.contains(one.key, name));

    // Two files a flow would use by one name: two of the repo's own, or a
    // package that lists one twice.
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
          const molecule = keyed({ document, scope: one.scope });

          found.push({ ...molecule, origin: one.origin });
          usesOf(molecule.document.steps).forEach(visit);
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
      found.toSorted((one, other) => other.key.length - one.key.length),
      (each) => problem.path === each.key || problem.path.startsWith(`${each.key}: `),
    ),
    {
      onNone: () => problem,
      onSome: (each) => ({
        origin: each.origin,
        path: Option.getOrElse(
          Option.liftPredicate(
            problem.path.slice(each.key.length + 2),
            (rest) => problem.path.startsWith(`${each.key}: `) && rest.length > 0,
          ),
          () => "molecule",
        ),
        message: problem.message,
      }),
    },
  );

// What a package's molecule did to the contract it had at its major, as a
// compile last recorded it: what breaks a caller refuses the compile, since
// that takes a new major (ADR 25, decision 7); what only grows it is said.
const heldToMajor = (
  compiled: ReadonlyArray<CompiledMolecule>,
  found: ReadonlyArray<Found>,
  recorded: RecordedContracts,
) => {
  const origins = new Map(found.map((each) => [each.key, each.origin]));

  const changes = compiled.flatMap((molecule) => {
    if (molecule.scope.kind !== "package") {
      return [];
    }

    const { major, version } = molecule.scope;

    return Option.toArray(
      Option.map(Record.get(recorded, molecule.name), (was) => {
        const changed = contractChanges(was.contract, molecule.record);
        const origin = origins.get(molecule.name) ?? molecule.name;
        const moved = `from ${was.version} to ${version}`;

        return {
          breaking: Arr.filter(
            [
              {
                origin,
                path: "molecule",
                message: `${molecule.name} changed its contract within major ${major}, ${moved}: ${changed.breaking.join("; ")}. A change like this is released as major ${major + 1}`,
              },
            ],
            () => changed.breaking.length > 0,
          ),
          growth: Arr.filter(
            [
              {
                origin,
                path: "molecule",
                message: `${molecule.name} grew its contract, ${moved}: ${changed.growth.join("; ")}`,
              },
            ],
            () => changed.growth.length > 0,
          ),
        };
      }),
    );
  });

  return {
    breaking: changes.flatMap((each) => each.breaking),
    notices: changes.flatMap((each) => each.growth),
  };
};

// The contracts of a compile's package molecules, as the next compile holds
// each major to them.
const contractsOf = (compiled: ReadonlyArray<CompiledMolecule>): RecordedContracts =>
  Record.fromEntries(
    compiled.flatMap((molecule) =>
      Arr.filter(
        [[molecule.name, { version: molecule.version, contract: molecule.record }] as const],
        () => molecule.scope.kind === "package",
      ),
    ),
  );

// An organism's flow file and its molecules' modules, from its document and
// every molecule document the repo can use (its own and its packages'): the
// molecules it reaches compile first, in an order each compiles after those
// it uses, then the organism over them. A package's molecule whose contract
// broke within its major since `recorded` is refused. `sdk` is where the
// files import the SDK from, and `stages` the files in the repo's
// .chernabog/stages/.
export const compileFlow = (input: {
  readonly document: Schema.Json;
  readonly molecules: ReadonlyArray<MoleculeSource>;
  readonly recorded?: RecordedContracts;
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
        Result.mapError(compileMolecules(found, sdk), (problems) =>
          problems.map((problem) => locate(problem, found)),
        ),
        (compiled) => {
          const held = heldToMajor(compiled, found, input.recorded ?? {});
          const origins = new Map(found.map((each) => [each.key, each.origin]));

          if (held.breaking.length > 0) {
            return Result.fail(held.breaking);
          }

          return Result.map(
            generate(document, sdk, input.stages ?? [], libraryOf(compiled)),
            (flow) => ({
              flow,
              modules: compiled.map((each) => ({
                name: each.name,
                module: each.module,
                source: each.source,
                origin: origins.get(each.name) ?? each.name,
              })),
              contracts: contractsOf(compiled),
              notices: held.notices,
            }),
          );
        },
      ),
    ),
  );
};

// The names a document's steps use; none for one whose steps won't read.
const usesIn = (contents: Schema.Json): ReadonlyArray<string> =>
  Option.match(Schema.decodeUnknownOption(Schema.Struct({ steps: Steps }))(contents), {
    onNone: () => [],
    onSome: (document) => usesOf(document.steps),
  });

// The package majors a flow or molecule document names, as the aliases
// .chernabog/package.json installs them by (`acme-ci@2`).
export const aliasesOf = (contents: Schema.Json): ReadonlyArray<string> =>
  aliasesNamed(usesIn(contents));

// The package majors the flow documents reach, through the molecules there
// are, as the aliases .chernabog/package.json installs them by: what a
// compile must have installed. A major whose package isn't installed yet is
// reached, but nothing through it, so a caller installs and asks again.
export const aliasesReached = (
  documents: ReadonlyArray<Schema.Json>,
  molecules: ReadonlyArray<MoleculeSource>,
): ReadonlyArray<string> => {
  const sources = molecules.flatMap((source) =>
    Option.toArray(
      Option.map(decodeName(source.contents), (declared) => ({
        key: keyOf(scopeOf(source), declared.molecule),
        scope: scopeOf(source),
        contents: source.contents,
      })),
    ),
  );

  const seen = new Set<string>();

  const visit = (use: string): void => {
    if (seen.has(use)) {
      return;
    }

    seen.add(use);

    for (const source of sources.filter((each) => each.key === use)) {
      for (const inner of usesIn(source.contents)) {
        visit(resolveIn(source.scope, inner));
      }
    }
  };

  documents.flatMap(usesIn).forEach(visit);

  return aliasesNamed([...seen]);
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
            compileMolecules(found),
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
