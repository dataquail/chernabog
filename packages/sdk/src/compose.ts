// Flow documents: a flow as data, which compiles to an ordinary flow file, so
// the engine, a rehearsal and `tsc` see nothing new. Every value a step takes
// names the step it came from, so nothing accumulates: remove a step, and what
// used it no longer compiles. Branches are on what a block declares it can come
// to, and there are no expressions.
//
// Experimental: this and the blocks cover implement, review, re-review,
// address-review, resolve-conflicts, post-merge, human-initiated, plan and
// epic, and their shape may change until they cover more of the recipes.
//
// `read` takes a document's shape, `check` what can be said of it without a
// compiler, with where in the document it is. Whether each wire's type fits is
// left to `tsc` on what `generate` writes.

import { createHash } from "node:crypto";

import { printJson } from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type * as SchemaIssue from "effect/SchemaIssue";

import type { Claims, Contract } from "./block.ts";
import {
  blockSubjects,
  catalogue,
  laneScopes,
  loopStates,
  parkingSubjects,
  parkSites,
  sourceDescriptions,
  sources,
  startOf,
  subjects,
} from "./blocks.ts";
import { type FlowEvents, type WakingEvent } from "./events.ts";
import { aliasOf, namesMolecule, parseReference, REFERENCE_FORM } from "./molecule-reference.ts";
import {
  expiredPhase,
  type ItemKind,
  misplacedOn,
  NO_RECORD,
  PARKS,
  PHASE_NAME,
  phasesOf,
  type Reading,
  type Reconciling,
  SUBJECT_ITEMS,
} from "./phases.ts";

export type Problem = { readonly path: string; readonly message: string };

export type EndStep =
  | { readonly end: "done"; readonly summary?: string }
  | { readonly end: "needs-human"; readonly reason: string };

// What each error a step can raise means for the flow, by its tag: person,
// told, skip or fail (ADR 25, decision 2). An organism says it on a step, or
// on a scope of steps (a branch, a repeat, a forEach, or the whole flow), and
// the innermost that names an error wins.
export type FailureSaid = { readonly [tag: string]: Schema.Json };

export type Branch = {
  readonly as?: string;
  readonly failure?: FailureSaid;
  readonly steps: ReadonlyArray<Step>;
};

export type UseStep = {
  readonly id: string;
  readonly use: string;
  // Runs only when the named boolean output is true, which `tsc` holds it to. Its output is then
  // optional, and `first` joins it with what stands in for it.
  readonly if?: string;
  readonly in?: { readonly [input: string]: Schema.Json };
  readonly with?: { readonly [input: string]: Schema.Json };
  readonly failure?: FailureSaid;
  readonly on?: { readonly [outcome: string]: Branch };
};

// Runs a step of the repo's own, from .chernabog/stages/: an Effect stage, whose
// input and output schemas type its wires as a block's types are. It comes to
// no outcomes, and raises Skip and StepFailed, whose meaning the step or a
// scope around it says, as a block's errors are. Under `in`, `round` and `lane` name its step, as a block's
// do, rather than going into its input.
export type StageStep = {
  readonly id: string;
  readonly stage: string;
  readonly if?: string;
  readonly in?: { readonly [input: string]: Schema.Json };
  readonly with?: { readonly [input: string]: Schema.Json };
  readonly failure?: FailureSaid;
  readonly on?: { readonly [outcome: string]: Branch };
};

// Runs its steps over and over, each round with `round` and the `state` as the
// last `next` left it, until one of them ends or leaves it by an `exit`
// (ADR 25, decision 12). `on` routes each exit, as a block's outcomes are
// routed, binding its value with `as`; an exit it doesn't route goes on to
// the step after the repeat.
export type RepeatStep = {
  readonly id: string;
  readonly failure?: FailureSaid;
  readonly repeat: {
    readonly state: { readonly [name: string]: string };
    readonly steps: ReadonlyArray<Step>;
  };
  readonly on?: { readonly [exit: string]: Branch };
};

// Goes on to the next round, with what changed of the state.
export type NextStep = { readonly next: { readonly [name: string]: string } };

// Leaves the innermost repeat by the exit it names, with what `with` gives,
// each field a reference, as a molecule's return does.
export type ExitStep = {
  readonly exit: string;
  readonly with?: { readonly [field: string]: string };
};

// Ends the run at a phase boundary (ADR 25, decision 11): records `park`, the
// phase, on the run's item with what `carry` lists, and ends the run there.
// A later run takes the item up once `until`, a reader wired only from what
// is carried and the trigger, says it settled: it starts at `resume`, with
// each carried value bound at its own name. Past `within` from the first
// park on the phase, it runs `expired`'s steps instead, which leave the
// phase. Only an organism parks.
export type ParkStep = {
  readonly park: string;
  readonly until: {
    readonly use: string;
    readonly in?: { readonly [input: string]: Schema.Json };
    readonly with?: { readonly [input: string]: Schema.Json };
  };
  readonly within: string;
  readonly carry: ReadonlyArray<string>;
  readonly resume: string;
  readonly expired: ReadonlyArray<Step>;
};

// Runs its steps once for each item, as lines of work beside each other, `as`
// naming the item. Each ends for itself, in `scope`, and its output is how
// each one ended.
export type ForEachStep = {
  readonly id: string;
  readonly forEach: string;
  readonly as: string;
  readonly scope: string;
  readonly atOnce: string;
  readonly failureContext?: { readonly [field: string]: ReadonlyArray<string> };
  readonly failure?: FailureSaid;
  readonly steps: ReadonlyArray<Step>;
};

// The first of these that ran: a conditional step's output, or what stands in for it.
export type FirstStep = { readonly id: string; readonly first: ReadonlyArray<string> };

// A molecule's way out (ADR 25), with the outcome it comes to and
// what that binds for its caller, each field a reference. Only a molecule
// returns; an organism ends.
export type ReturnStep = {
  readonly return: string;
  readonly with?: { readonly [field: string]: string };
};

export type Step =
  | UseStep
  | StageStep
  | EndStep
  | RepeatStep
  | NextStep
  | ExitStep
  | ParkStep
  | ForEachStep
  | FirstStep
  | ReturnStep;

const EndStep = Schema.Union([
  Schema.Struct({ end: Schema.Literal("done"), summary: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ end: Schema.Literal("needs-human"), reason: Schema.String }),
]);

export const Steps = Schema.Array(Schema.suspend((): Schema.Codec<Step> => Step));

const Failure = Schema.Record(Schema.String, Schema.Json);

const Branches = Schema.Record(
  Schema.String,
  Schema.Struct({
    as: Schema.optionalKey(Schema.String),
    failure: Schema.optionalKey(Failure),
    steps: Steps,
  }),
);

const Step: Schema.Codec<Step> = Schema.Union([
  EndStep,
  Schema.Struct({
    return: Schema.String,
    with: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
  Schema.Struct({ next: Schema.Record(Schema.String, Schema.String) }),
  Schema.Struct({
    exit: Schema.String,
    with: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
  Schema.Struct({
    park: Schema.String,
    until: Schema.Struct({
      use: Schema.String,
      in: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
      with: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    }),
    within: Schema.String,
    carry: Schema.Array(Schema.String),
    resume: Schema.String,
    expired: Steps,
  }),
  Schema.Struct({ id: Schema.String, first: Schema.Array(Schema.String) }),
  Schema.Struct({
    id: Schema.String,
    failure: Schema.optionalKey(Failure),
    repeat: Schema.Struct({
      state: Schema.Record(Schema.String, Schema.String),
      steps: Steps,
    }),
    on: Schema.optionalKey(Branches),
  }),
  Schema.Struct({
    id: Schema.String,
    forEach: Schema.String,
    as: Schema.String,
    scope: Schema.String,
    atOnce: Schema.String,
    failureContext: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
    failure: Schema.optionalKey(Failure),
    steps: Steps,
  }),
  Schema.Struct({
    id: Schema.String,
    use: Schema.String,
    if: Schema.optionalKey(Schema.String),
    in: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    with: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    failure: Schema.optionalKey(Failure),
    on: Schema.optionalKey(Branches),
  }),
  Schema.Struct({
    id: Schema.String,
    stage: Schema.String,
    if: Schema.optionalKey(Schema.String),
    in: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    with: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    failure: Schema.optionalKey(Failure),
    on: Schema.optionalKey(Branches),
  }),
]);

export const FlowDocument = Schema.Struct({
  flow: Schema.String,
  subject: Schema.String,
  gate: Schema.optionalKey(Schema.Literal("usage")),
  concurrency: Schema.optionalKey(Schema.Int),
  // A flow a person starts, with `chernabog start <issue>`, says so here and
  // has no trigger, which reads as none.
  start: Schema.optionalKey(Schema.Literal(true)),
  trigger: Schema.Array(
    Schema.Struct({
      use: Schema.String,
      with: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  // What each scope keeps for a failure to tell a person, and the outputs that set it.
  failureContext: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  // What each error means wherever no step or scope inside says otherwise.
  failure: Schema.optionalKey(Failure),
  steps: Schema.Array(Step),
});

export type FlowDocument = typeof FlowDocument.Type;

type JsonObject = { readonly [key: string]: Schema.Json };

const isObject = (value: Schema.Json): value is JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

const FORMAT_HINT = "chernabog recipes blocks shows the format.";

const TRIGGER_OR_START =
  "name where the flow's work comes from, or say start: true for a flow a person starts with chernabog start <issue>";

const STEP_KINDS =
  "use (a block, with an id), stage (a step of the repo's own, with an id), end, next, exit, first, repeat, forEach, park or, in a molecule, return";

type StepsAt = (value: Option.Option<Schema.Json>, path: string) => ReadonlyArray<Problem>;

const fieldOf = (object: JsonObject, key: string) => Record.get(object, key);

// The steps nested in a step: its lanes', its rounds' and its branches'.
const nestedProblems = (step: JsonObject, at: string, stepsAt: StepsAt): ReadonlyArray<Problem> => {
  const lanes = Option.match(fieldOf(step, "forEach"), {
    onNone: () => [],
    onSome: () => stepsAt(fieldOf(step, "steps"), `${at}.steps`),
  });

  const rounds = Option.match(Option.filter(fieldOf(step, "repeat"), isObject), {
    onNone: () => [],
    onSome: (repeat) => stepsAt(fieldOf(repeat, "steps"), `${at}.repeat.steps`),
  });

  const branches = Option.match(Option.filter(fieldOf(step, "on"), isObject), {
    onNone: () => [],
    onSome: (on) =>
      Object.entries(on).flatMap(([outcome, branch]): ReadonlyArray<Problem> => {
        if (!isObject(branch)) {
          return [{ path: `${at}.on.${outcome}`, message: "must have steps, and may have as" }];
        }

        return stepsAt(fieldOf(branch, "steps"), `${at}.on.${outcome}.steps`);
      }),
  });

  const expired = Option.match(fieldOf(step, "park"), {
    onNone: () => [],
    onSome: () => stepsAt(fieldOf(step, "expired"), `${at}.expired`),
  });

  return [...lanes, ...rounds, ...branches, ...expired];
};

const stepProblems = (step: JsonObject, at: string, stepsAt: StepsAt): ReadonlyArray<Problem> => {
  const kinds = [
    "use",
    "stage",
    "end",
    "next",
    "exit",
    "first",
    "repeat",
    "forEach",
    "park",
    "return",
  ].filter((key) => key in step);

  if (kinds.length === 0) {
    return [{ path: at, message: `must be a step: ${STEP_KINDS}` }];
  }

  if ("use" in step && "stage" in step) {
    return [{ path: at, message: "uses a block or runs a stage, not both" }];
  }

  if (
    !("end" in step || "next" in step || "exit" in step || "park" in step || "return" in step) &&
    !Predicate.isString(step.id)
  ) {
    return [{ path: at, message: `a ${kinds[0]} step needs an id, which later steps name it by` }];
  }

  return nestedProblems(step, at, stepsAt);
};

const stepsAt: StepsAt = (value, path) => {
  const steps = Option.filter(value, (found) => Array.isArray(found));

  if (Option.isNone(steps) || !Array.isArray(steps.value)) {
    return [{ path, message: "must be a list of steps" }];
  }

  return steps.value.flatMap((step: Schema.Json, index): ReadonlyArray<Problem> => {
    const at = `${path}[${index}]`;

    if (!isObject(step)) {
      return [{ path: at, message: `must be a step: ${STEP_KINDS}` }];
    }

    return stepProblems(step, at, stepsAt);
  });
};

const documentProblems = (value: Schema.Json): ReadonlyArray<Problem> => {
  if (!isObject(value)) {
    return [{ path: "", message: `must be a flow document. ${FORMAT_HINT}` }];
  }

  // A flow a person starts has no trigger.
  const missing = ["flow", "subject", "trigger", "steps"].flatMap((key): ReadonlyArray<Problem> => {
    if (key in value || (key === "trigger" && "start" in value)) {
      return [];
    }

    if (key === "trigger") {
      return [{ path: key, message: `is missing: ${TRIGGER_OR_START}. ${FORMAT_HINT}` }];
    }

    return [{ path: key, message: `is missing. ${FORMAT_HINT}` }];
  });

  return [
    ...missing,
    ...Option.match(fieldOf(value, "steps"), {
      onNone: () => [],
      onSome: (steps) => stepsAt(Option.some(steps), "steps"),
    }),
  ];
};

const pathTo = (keys: ReadonlyArray<PropertyKey>) =>
  keys.reduce<string>((path, key) => {
    if (Predicate.isNumber(key)) {
      return `${path}[${key}]`;
    }

    if (path === "") {
      return String(key);
    }

    return `${path}.${String(key)}`;
  }, "");

// One thing a document's form got wrong, with how far into the document it got.
type Mismatch = {
  readonly keys: ReadonlyArray<PropertyKey>;
  readonly message: string;
  readonly missing: boolean;
};

const saysMoreThan = (each: Mismatch, other: Mismatch) =>
  each.keys.length > other.keys.length ||
  (each.keys.length === other.keys.length && other.missing && !each.missing);

// The one that says the most: the one furthest in, and of those, a value that's
// wrong rather than a key that isn't there.
const furthest = (mismatches: ReadonlyArray<Mismatch>) =>
  mismatches.reduce<Option.Option<Mismatch>>(
    (best, each) =>
      Option.some(
        Option.match(best, {
          onNone: () => each,
          onSome: (other) => {
            if (saysMoreThan(each, other)) {
              return each;
            }

            return other;
          },
        }),
      ),
    Option.none(),
  );

// A step can take several forms, so a mismatch has one account for each. The
// form it got furthest into is the one it was meant to be. When it got no further
// than lacking a key of each, it's none of them, and saying which key would
// send its author after the first form that happened to be listed.
const mismatchOf = (
  issue: SchemaIssue.Issue,
  keys: ReadonlyArray<PropertyKey>,
): Option.Option<Mismatch> => {
  const furthestOf = (issues: ReadonlyArray<SchemaIssue.Issue>) =>
    furthest(issues.flatMap((each) => Option.toArray(mismatchOf(each, keys))));

  return Match.value(issue).pipe(
    Match.tag("Pointer", (pointer) => mismatchOf(pointer.issue, [...keys, ...pointer.path])),
    Match.tag("Composite", (composite) => furthestOf(composite.issues)),
    Match.tag("AnyOf", (anyOf) => {
      const none = { keys, message: "isn't any of the forms this can take", missing: false };

      return Option.some(
        Option.match(furthestOf(anyOf.issues), {
          onNone: () => none,
          onSome: (best) => {
            if (best.missing && best.keys.length <= keys.length + 1) {
              return none;
            }

            return best;
          },
        }),
      );
    }),
    Match.tag("MissingKey", () => Option.some({ keys, message: "is missing", missing: true })),
    Match.orElse((other) =>
      Option.some({ keys, message: new Schema.SchemaError(other).message, missing: false }),
    ),
  );
};

// What a decode found wrong, each problem at its path, as a flow document's
// problems are said.
export const problemsOfIssue = (issue: SchemaIssue.Issue): ReadonlyArray<Problem> =>
  Option.toArray(mismatchOf(issue, [])).map(({ keys, message }) => ({
    path: pathTo(keys),
    message,
  }));

const decodeDocument = Schema.decodeUnknownResult(FlowDocument);

// A document's shape: whatever a parser made of its text, or what is wrong with
// its form and where. What an author most often gets wrong is checked by hand,
// for a plainer account; the schema has the last word, at the place in the
// document it got furthest into.
export const read = (value: Schema.Json): Result.Result<FlowDocument, ReadonlyArray<Problem>> => {
  const problems = documentProblems(value);

  if (problems.length > 0) {
    return Result.fail(problems);
  }

  return Result.mapError(decodeDocument(value), (error) =>
    Option.toArray(mismatchOf(error.issue, [])).map(({ keys, message }) => ({
      path: pathTo(keys),
      message,
    })),
  );
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const REFERENCE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

// As a flow's name is anywhere else.
const FLOW_NAME = /^[a-z0-9][\w.-]*$/;

// The names a generated flow uses itself.
const RESERVED = new Set([
  "Blocks",
  "Effect",
  "NeedsHuman",
  "Option",
  "Resume",
  "assemble",
  "runStage",
  "settle",
  "catalogue",
  "failureContext",
  "item",
  "sources",
  "subjects",
  "lanes",
  "loopStates",
  "round",
  "state",
  "trigger",
]);

// A list as a sentence names it, or "nothing" for an empty one.
const listed = (names: ReadonlyArray<string>, nothing: string) =>
  Option.getOrElse(
    Option.liftPredicate(names.join(", "), () => names.length > 0),
    () => nothing,
  );

// A list as a sentence gives all of it: "a, b and c".
const allOf = (names: ReadonlyArray<string>) =>
  [names.slice(0, -1).join(", "), ...names.slice(-1)]
    .filter((part) => part.length > 0)
    .join(" and ");

// A list as a sentence gives a choice of it: "a, b or c".
const oneOf = (names: ReadonlyArray<string>) =>
  [names.slice(0, -1).join(", "), ...names.slice(-1)]
    .filter((part) => part.length > 0)
    .join(" or ");

// How many single-character edits turn one name into the other.
const editDistance = (from: string, to: string) => {
  const first: ReadonlyArray<number> = Arr.range(0, to.length);

  const last = Arr.reduce(Array.from(from), first, (above, char, row) =>
    Arr.reduce(Array.from(to), [row + 1], (left: ReadonlyArray<number>, other, column) => [
      ...left,
      Math.min(
        (above[column + 1] ?? 0) + 1,
        (left[column] ?? 0) + 1,
        (above[column] ?? 0) + Number(char !== other),
      ),
    ]),
  );

  return last[to.length] ?? 0;
};

// A dotted name's prefix and last segment: gate and local of gate.local.
const segmentsOf = (name: string) => {
  const dot = name.lastIndexOf(".");

  return { prefix: name.slice(0, Math.max(dot, 0)), last: name.slice(dot + 1) };
};

type Near = { readonly name: string; readonly distance: number };

const byNearness = Order.combine(
  Order.mapInput(Order.Number, (near: Near) => near.distance),
  Order.mapInput(Order.String, (near: Near) => near.name),
);

// At most three of the names nearest to one that isn't among them, a long
// list burying the answer: those a few edits away; failing those, the same
// last segment under another prefix (author.localGate for review.localGate);
// failing those, the names of its prefix when there are no more than three
// (gate.local for gate.lint).
const nearest = (name: string, names: ReadonlyArray<string>) => {
  const wanted = segmentsOf(name);
  const within = Math.max(2, Math.floor(name.length / 4));
  const dotted = (each: string) => wanted.prefix !== "" && segmentsOf(each).prefix !== "";

  const close = Arr.sort(
    names.flatMap((each) =>
      Option.toArray(
        Option.liftPredicate(
          { name: each, distance: editDistance(name, each) },
          (near) => near.distance <= within,
        ),
      ),
    ),
    byNearness,
  ).map((near) => near.name);

  const relabelled = Arr.sort(
    names.filter((each) => dotted(each) && segmentsOf(each).last === wanted.last),
    Order.String,
  );

  const samePrefix = Arr.sort(
    names.filter((each) => dotted(each) && segmentsOf(each).prefix === wanted.prefix),
    Order.String,
  );

  const tiers = [close, relabelled, Arr.filter([samePrefix], (all) => all.length <= 3).flat()];

  return Option.getOrElse(
    Arr.findFirst(tiers, (tier) => tier.length > 0),
    () => [],
  ).slice(0, 3);
};

// "did you mean a, b or c?" for the nearest names, when there are any.
const suggesting = (name: string, names: ReadonlyArray<string>) =>
  Option.liftPredicate(nearest(name, names), (near) => near.length > 0).pipe(
    Option.map((near) => {
      const tail = near.at(-1) ?? "";

      return `did you mean ${[near.slice(0, -1).join(", "), tail].filter((part) => part !== "").join(" or ")}?`;
    }),
  );

// The nearest names, then where to find them all.
const pointing = (name: string, names: ReadonlyArray<string>, all: string) =>
  [...Option.toArray(suggesting(name, names)), all].join(" ");

export const isEnd = (step: Step): step is EndStep => "end" in step;

export const isReturn = (step: Step): step is ReturnStep => "return" in step;

export const isUse = (step: Step): step is UseStep => "use" in step;

export const isStage = (step: Step): step is StageStep => "stage" in step;

// A step that runs something and may branch on it: a block's, or a stage's.
type CallStep = UseStep | StageStep;

const isCall = (step: Step): step is CallStep => isUse(step) || isStage(step);

const isNext = (step: Step): step is NextStep => "next" in step;

export const isExit = (step: Step): step is ExitStep => "exit" in step;

export const isPark = (step: Step): step is ParkStep => "park" in step;

export const isRepeat = (step: Step): step is RepeatStep => "repeat" in step;

export const isForEach = (step: Step): step is ForEachStep => "forEach" in step;

const isFirst = (step: Step): step is FirstStep => "first" in step;

const rootOf = (reference: string) => reference.split(".")[0];

const branchesOf = (step: CallStep | RepeatStep): ReadonlyArray<readonly [string, Branch]> =>
  Object.entries(step.on ?? {});

// The exits a repeat's rounds take, each with where it is: deep in their
// branches, and in the routes of a repeat inside, which run in this round, but
// not in that repeat's own rounds, whose exits are its own, or in lanes.
export const exitsIn = (
  steps: ReadonlyArray<Step>,
  path: string,
): ReadonlyArray<{ readonly step: ExitStep; readonly path: string }> =>
  steps.flatMap((step, index) => {
    const at = `${path}[${index}]`;

    if (isExit(step)) {
      return [{ step, path: at }];
    }

    if (isCall(step) || isRepeat(step)) {
      return branchesOf(step).flatMap(([outcome, branch]) =>
        exitsIn(branch.steps, `${at}.on.${outcome}.steps`),
      );
    }

    return [];
  });

// The names of a repeat's exits, inferred from its rounds' exit steps, as a
// molecule's outcomes are from its returns.
export const exitNamesOf = (step: RepeatStep): ReadonlyArray<string> => [
  ...new Set(exitsIn(step.repeat.steps, "").map((each) => each.step.exit)),
];

const inside = (step: Step): ReadonlyArray<Step> => {
  if (isRepeat(step)) {
    return [...step.repeat.steps, ...branchesOf(step).flatMap(([, branch]) => branch.steps)];
  }

  if (isForEach(step)) {
    return step.steps;
  }

  if (isCall(step)) {
    return branchesOf(step).flatMap(([, branch]) => branch.steps);
  }

  if (isPark(step)) {
    return step.expired;
  }

  return [];
};

const boundBy = (step: Step): ReadonlyArray<string> => {
  if (!isCall(step) && !isRepeat(step)) {
    return [];
  }

  return branchesOf(step).flatMap(([, branch]) =>
    Option.toArray(Option.fromUndefinedOr(branch.as)),
  );
};

const idOf = (step: Step): ReadonlyArray<string> => {
  if ("id" in step) {
    return [step.id];
  }

  return [];
};

const declaredIn = (steps: ReadonlyArray<Step>): ReadonlyArray<string> =>
  steps.flatMap((step) => [...idOf(step), ...boundBy(step), ...declaredIn(inside(step))]);

const usedIn = (steps: ReadonlyArray<Step>): ReadonlyArray<string> =>
  steps.flatMap((step) => {
    if (isUse(step)) {
      return [step.use, ...usedIn(inside(step))];
    }

    if (isPark(step)) {
      return [step.until.use, ...usedIn(inside(step))];
    }

    return usedIn(inside(step));
  });

const stagesIn = (steps: ReadonlyArray<Step>): ReadonlyArray<string> =>
  steps.flatMap((step) => {
    if (isStage(step)) {
      return [step.stage, ...stagesIn(inside(step))];
    }

    return stagesIn(inside(step));
  });

const hasEnd = (steps: ReadonlyArray<Step>): boolean =>
  steps.some((step) => {
    if (isForEach(step)) {
      return false;
    }

    return isEnd(step) || hasEnd(inside(step));
  });

// What a check of one document keeps as it walks.
type Checking = {
  readonly problems: Array<Problem>;
  readonly subject: string;
  readonly fields: ReadonlyArray<string>;
  // The files in the repo's .chernabog/stages/.
  readonly stages: ReadonlyArray<string>;
  // Whether these are a molecule's steps (ADR 25), which return rather than end.
  readonly molecule: boolean;
  // The molecules its steps may use beside the catalogue's blocks.
  readonly library: Library;
};

type Block = (typeof catalogue)[keyof typeof catalogue];

type Subject = (typeof subjects)[keyof typeof subjects];

const blocksByName: { readonly [name: string]: Block } = catalogue;

// What the compiler reads of each block by name: the catalogue's atoms, each
// of which is a Contract.
const contractsByName: { readonly [name: string]: Contract } = catalogue;

// A compiled molecule, as an organism's compile uses it by name (ADR 25): its
// contract, worked out from its body, the blocks it reaches through the
// molecules it uses too (`atoms`), the module a generated flow imports it
// from, and its plan, which a chart expands its calls into. `version` is the
// package's version it came from ("local" for the repo's own), and `hashes`
// its contract's and its body's, which a flow's plan records (decision 7).
export type Molecule = {
  readonly contract: Contract;
  // The outcomes its author says a caller must route, beside those owed
  // through what they open: never left to the steps after a call.
  readonly routeChosen: ReadonlyArray<string>;
  readonly atoms: ReadonlyArray<string>;
  readonly module: string;
  readonly plan: ReadonlyArray<PlanNode>;
  readonly version: string;
  readonly hashes: { readonly contract: string; readonly body: string };
};

// The molecules a compile can use beside the catalogue's blocks, by the name
// a flow uses each by: `acme-ci/change.publish@2`, or `./change.publish`.
// Passed to each check, plan and generate that reads a document, never held.
export type Library = { readonly [name: string]: Molecule };

export const NO_MOLECULES: Library = {};

const moleculeNamed = (library: Library, name: string) => Record.get(library, name);

// What a use of a name no block or molecule has says: for a molecule, the
// form its name takes and where it comes from.
const unknownUse = (use: string, library: Library) => {
  const all = pointing(
    use,
    [...Object.keys(catalogue), ...Object.keys(library)],
    "chernabog recipes blocks lists them all",
  );

  if (!namesMolecule(use)) {
    return `no block named ${use}; ${all}`;
  }

  return Option.match(parseReference(use), {
    onNone: () => `names no molecule: ${REFERENCE_FORM}`,
    onSome: (reference) => {
      switch (reference.kind) {
        case "local":
          return `no molecule named ${reference.molecule} in .chernabog/molecules/; ${all}`;
        case "package":
          return `no molecule named ${reference.molecule} in ${aliasOf(reference.package, reference.major)}; ${all}`;
      }
    },
  });
};

export const blockNamed = (library: Library, name: string): Option.Option<Contract> =>
  Option.orElse(Record.get(contractsByName, name), () =>
    Option.map(moleculeNamed(library, name), (found) => found.contract),
  );

// Whether the catalogue has a block by the name, which no molecule may take.
export const inCatalogue = (name: string) => Record.has(blocksByName, name);

// The subjects a block suits, or a molecule: what its blocks all suit.
export const subjectsOfBlock = (
  library: Library,
  name: string,
): Option.Option<ReadonlyArray<string>> =>
  Option.orElse(Record.get(blockSubjects, name), () =>
    Option.flatMap(moleculeNamed(library, name), (found) => found.contract.suits),
  );

const subjectsByName: { readonly [name: string]: Subject } = subjects;

const sourcesByName: {
  readonly [name: string]: {
    readonly subject: string;
    readonly reads: ReadonlyArray<Reading>;
    readonly reconciles: ReadonlyArray<Reconciling>;
    readonly events: ReadonlyArray<WakingEvent>;
  };
} = sources;

// The item a run on each subject works on, which a phase it names is of.
const subjectItems: { readonly [subject: string]: ItemKind } = SUBJECT_ITEMS;

const sourceInputs: {
  readonly [name: string]: {
    readonly with: { readonly [input: string]: string };
    readonly choices?: { readonly [input: string]: ReadonlyArray<string> };
  };
} = sourceDescriptions;

const say = (checking: Checking, path: string, message: string) => {
  checking.problems.push({ path, message });
};

const checkReference = (
  checking: Checking,
  names: ReadonlySet<string>,
  reference: string,
  at: string,
) => {
  if (!REFERENCE.test(reference)) {
    say(
      checking,
      at,
      "must name an earlier step by its id, or a field of its output as step.field",
    );

    return;
  }

  const root = rootOf(reference);

  if (!names.has(root)) {
    say(checking, at, `${root} is not available here; there are ${[...names].join(", ")}`);

    return;
  }

  const field = reference.split(".")[1] ?? "";

  if (root === "trigger" && !checking.fields.includes(field)) {
    say(
      checking,
      at,
      `the trigger of a flow on ${checking.subject} gives ${checking.fields.join(", ")}`,
    );
  }

  if (root === "input" && checking.molecule && !checking.fields.includes(field)) {
    say(checking, at, `the molecule's input is ${checking.fields.join(", ")}`);
  }
};

// Where a block's inputs go: under in, under with, or under either.
const underOf = (block: Contract, input: string) => {
  if (block.fixed.some((fixed) => fixed === input)) {
    return "with";
  }

  if (block.either.some((either) => either === input)) {
    return "in or with";
  }

  return "in";
};

// A block's inputs, by where each goes: `pr under in; round under in or with`.
const inputsSaid = (block: Contract) => {
  const inputs = Object.keys(block.inputs);

  return ["in", "in or with", "with"]
    .flatMap((under) => {
      const there = inputs.filter((input) => underOf(block, input) === under);

      return Option.toArray(
        Option.liftPredicate(`${there.join(", ")} under ${under}`, () => there.length > 0),
      );
    })
    .join("; ");
};

const checkInputs = (
  checking: Checking,
  step: UseStep,
  block: Contract,
  names: ReadonlySet<string>,
  at: string,
) => {
  const wired = step.in ?? {};
  const given = step.with ?? {};

  const takes = (input: string) =>
    `${step.use} has no input ${input}; it takes ${inputsSaid(block)}`;

  for (const [input, need] of Object.entries(block.inputs)) {
    if (need === "required" && !(input in wired) && !(input in given)) {
      say(checking, `${at}.in`, `${step.use} needs ${input}`);
    }
  }

  const fixed: ReadonlyArray<string> = block.fixed;

  for (const [input, reference] of Object.entries(wired)) {
    if (!(input in block.inputs)) {
      say(checking, `${at}.in.${input}`, takes(input));
    }

    if (fixed.includes(input)) {
      say(checking, `${at}.in.${input}`, `${input} is a fixed value: put it under with, not in`);

      continue;
    }

    if (Predicate.isString(reference)) {
      checkReference(checking, names, reference, `${at}.in.${input}`);
    } else {
      say(
        checking,
        `${at}.in.${input}`,
        "in names an earlier step's output; a fixed value goes under with",
      );
    }
  }

  for (const input of Object.keys(given)) {
    if (!(input in block.inputs)) {
      say(checking, `${at}.with.${input}`, takes(input));
    } else if (!fixed.includes(input) && !block.either.includes(input)) {
      say(
        checking,
        `${at}.with.${input}`,
        `${input} comes from an earlier step: put it under in, as step or step.field`,
      );
    }
  }
};

// What is wrong with a document's recording `phase` on an item of `item`:
// another kind's phase, which the ledger's check holds as an anomaly (the one
// catalogue, Phases.misplacedOn, says so to both), or a team's own phase a
// slip away from one of the SDK's. None for one of the kind's, or a name of
// the team's own.
const wrongPhaseOn = (item: ItemKind, phase: string): Option.Option<string> => {
  const theSdks = phasesOf(item);

  if (theSdks.includes(phase)) {
    return Option.none();
  }

  return Option.orElse(
    Option.map(misplacedOn(item, phase), (why) => `${why}, so a run of this flow can't record it`),
    () =>
      Option.map(
        suggesting(phase, theSdks),
        (hint) =>
          `${phase} is a ${item} phase so close to one of the SDK's that it reads as a slip: ${hint} A team's own phase needs a name of its own`,
      ),
  );
};

// A claim outside a lane is on the run's own item, which a run that takes a
// park up claims again: a block that claims another kind of item can't be
// there. In a lane it claims the lane's item, as issue.claim does each task
// of an epic, which no run takes again, since a lane never parks.
const checkClaimedItem = (checking: Checking, block: Contract, place: Place, at: string) => {
  for (const claims of Option.toArray(Option.filter(block.claims, () => !place.inLane))) {
    for (const item of Option.toArray(Record.get(subjectItems, checking.subject))) {
      if (claims.item !== item) {
        say(
          checking,
          `${at}.use`,
          `${block.name} claims the run's ${claims.item}, and a flow on ${checking.subject} runs on its ${item}: a run that takes a park up claims its own item again`,
        );
      }
    }
  }
};

// The phase a block such as progress.advance records, as its document names
// it. A team's own phase may be any name of its own, but one a slip away from
// one of the SDK's would pass for it nowhere, and leave the flow that reads
// that one finding nothing.
const checkRecordedPhase = (checking: Checking, step: UseStep, block: Contract, at: string) => {
  for (const input of Option.toArray(block.recordsInput)) {
    for (const phase of Option.toArray(Record.get(step.with ?? {}, input))) {
      const path = `${at}.with.${input}`;

      if (!Predicate.isString(phase) || !PHASE_NAME.test(phase)) {
        say(
          checking,
          path,
          "must be a phase's name: lower-case words joined by hyphens, such as triaged",
        );

        continue;
      }

      for (const item of Option.toArray(Record.get(subjectItems, checking.subject))) {
        for (const wrong of Option.toArray(wrongPhaseOn(item, phase))) {
          say(checking, path, wrong);
        }
      }
    }
  }
};

// A name the document gives something, which the flow file declares as it is:
// it must be a name, and one the file doesn't already have.
const checkName = (
  checking: Checking,
  name: string,
  names: ReadonlySet<string>,
  at: string,
  what: string,
) => {
  if (!IDENTIFIER.test(name) || RESERVED.has(name)) {
    say(checking, at, `${name} can't name ${what}`);
  } else if (names.has(name)) {
    say(checking, at, `${name} is already a step here`);
  }
};

const checkIdentity = (
  checking: Checking,
  step: UseStep,
  block: Contract,
  names: ReadonlySet<string>,
  used: Used,
  at: string,
) => {
  checkName(checking, step.id, names, `${at}.id`, "a step");

  // A run resumes by its step names, which a block's two uses would share, as
  // would two blocks that use the same ones.
  const earlier = block.stepNames.flatMap((name) =>
    Option.toArray(Option.fromUndefinedOr(used.get(name))),
  );

  for (const use of earlier.slice(0, 1)) {
    if (use === step.use) {
      say(checking, `${at}.use`, `${use} runs twice on one path, and its step names would collide`);
    } else {
      say(
        checking,
        `${at}.use`,
        `${step.use} runs on one path with ${use}, and their step names would collide`,
      );
    }
  }
};

// What a branch calls its outcome's value is a name in the flow, as a step's id is.
const checkBinding = (
  checking: Checking,
  branch: Branch,
  names: ReadonlySet<string>,
  at: string,
) => {
  for (const name of Option.toArray(Option.fromUndefinedOr(branch.as))) {
    checkName(checking, name, names, at, "what a branch binds");
  }
};

// Whether a sequence's last step leaves it: an end, a next, which goes on
// to the next round, an exit from the repeat, or a molecule's return.
const leaves = (steps: ReadonlyArray<Step>) =>
  Option.exists(
    Option.fromUndefinedOr(steps.at(-1)),
    (step) => isEnd(step) || isNext(step) || isExit(step) || isPark(step) || isReturn(step),
  );

// Whether a step always runs where it is: it has no `if`.
const always = (step: UseStep) => Option.isNone(Option.fromUndefinedOr(step.if));

// Whether a run through the steps always leaves them: by an end or a next,
// or a block every outcome of which is taken, by branches that always leave.
const alwaysLeaves = (library: Library, steps: ReadonlyArray<Step>): boolean =>
  leaves(steps) ||
  Option.exists(Option.fromUndefinedOr(steps.at(-1)), (last) => {
    if (!isUse(last) || !always(last)) {
      return false;
    }

    return Option.exists(
      blockNamed(library, last.use),
      (block) =>
        block.exhaustive &&
        Object.keys(block.outcomes).every((outcome) => outcome in (last.on ?? {})) &&
        branchesOf(last).every(([, branch]) => alwaysLeaves(library, branch.steps)),
    );
  });

// The one outcome of a molecule's step its branches leave unrouted, when
// each outcome they route always leaves (ADR 25, #822): the steps after it
// read that outcome's fields from the step's id, as the generated code
// narrows the step's output to it. None for a step with an `if`, whose
// output is optional, or a block, whose output isn't one per outcome.
export const remainingOutcome = (library: Library, step: UseStep): Option.Option<string> =>
  Option.flatMap(Option.liftPredicate(step, always), (plain) =>
    Option.flatMap(moleculeNamed(library, plain.use), (molecule) => {
      const left = Object.keys(molecule.contract.outcomes).filter(
        (outcome) => !(outcome in (plain.on ?? {})),
      );

      return Option.filter(
        Arr.head(left),
        () =>
          left.length === 1 &&
          branchesOf(plain).every(([, branch]) => alwaysLeaves(library, branch.steps)),
      );
    }),
  );

const checkRouting = (checking: Checking, step: UseStep, block: Contract, at: string) => {
  const routed = step.on ?? {};
  const outcomes = Object.keys(block.outcomes);

  // The outcome left unrouted goes on to the steps after it, when what it
  // owes is all that made it a must: one the molecule's author named is
  // routed still.
  const chosen = Option.match(moleculeNamed(checking.library, step.use), {
    onNone: (): ReadonlyArray<string> => [],
    onSome: (molecule) => molecule.routeChosen,
  });

  const remaining = Option.filter(
    remainingOutcome(checking.library, step),
    (outcome) => !chosen.includes(outcome),
  );

  for (const outcome of block.mustRoute) {
    if (!(outcome in routed) && !Option.contains(remaining, outcome)) {
      say(
        checking,
        `${at}.on`,
        `${step.use} can come to ${outcome}, and this doesn't say what then`,
      );
    }
  }

  for (const outcome of Object.keys(routed)) {
    if (!outcomes.includes(outcome)) {
      say(
        checking,
        `${at}.on.${outcome}`,
        Option.getOrElse(
          Option.liftPredicate(
            `${step.use} has no outcome named ${outcome}; ${pointing(outcome, outcomes, "chernabog recipes blocks lists what each block comes to")}`,
            () => outcomes.length > 0,
          ),
          () => `${step.use} comes to nothing to route`,
        ),
      );
    }
  }
};

// Each group of step names a path has used, and the block that used it.
type Used = ReadonlyMap<string, string>;

// How a walk came out of its steps: whether every way ends, and what it used.
type Walked = {
  readonly ends: boolean;
  readonly seen: Used;
};

// Where a walk is: inside a repeat, `next` and `exit` mean something, and its
// rounds' steps run again each round; inside a lane, they run once for each
// lane.
type Place = {
  readonly inLoop: boolean;
  readonly inLane: boolean;
};

// A run resumes by its step names, and a second use of one replays the first's
// result instead of doing the work. A block that runs steps in every round, or
// in every lane, must carry the round or the lane in their names.
const checkStepKey = (
  checking: Checking,
  step: UseStep,
  block: Contract,
  place: Place,
  at: string,
) => {
  if (block.stepNames.length === 0) {
    return;
  }

  const wired = step.in ?? {};

  if (place.inLane) {
    if (!("lane" in block.inputs)) {
      say(
        checking,
        `${at}.use`,
        `${step.use} names its steps the same in every lane, so it can't run beside others`,
      );
    } else if (!("lane" in wired)) {
      say(checking, `${at}.in`, `${step.use} runs beside others here, and must name its lane`);
    }

    return;
  }

  if (place.inLoop) {
    if (!("round" in block.inputs)) {
      say(
        checking,
        `${at}.use`,
        `${step.use} names its steps the same in every round, so it can't run in a repeat`,
      );
    } else if (wired.round !== "round") {
      say(checking, `${at}.in.round`, `${step.use} runs in every round here, and must take round`);
    }
  }
};

// Whether every way past a block's step has waited or changed something.
// How the steps of a branch are walked for a spin: whether a way reaches
// their end having neither waited nor changed anything.
type Spin = (steps: ReadonlyArray<Step>, settled: boolean, path: string) => boolean;

const settledPast = (library: Library, step: UseStep, settled: boolean, at: string, spin: Spin) => {
  const found = blockNamed(library, step.use);

  if (Option.isNone(found)) {
    return settled;
  }

  const block = found.value;
  const routed = step.on ?? {};

  // Taking a branch, the block ran, whether or not it had to.
  const changedOn = (outcome: string) =>
    block.waits ||
    block.progressOn.some((each) => each === outcome) ||
    Option.exists(block.progressUnless, (unless) => unless !== outcome);

  const unsettled = branchesOf(step).map(([outcome, branch]) =>
    spin(branch.steps, settled || changedOn(outcome), `${at}.on.${outcome}.steps`),
  );

  // Past it without a branch, a conditional step may not have run at all.
  const runs = Option.isNone(Option.fromUndefinedOr(step.if));

  const past =
    settled ||
    (runs && (block.waits || Option.exists(block.progressUnless, (unless) => unless in routed)));

  return past && !unsettled.some((each) => each);
};

// A way round a loop that neither waits nor changes anything would spin. Says
// so of each `next` a way reaches so, and returns whether a way reaches the
// end of the steps so. Lanes are no way round: there may be none.
const checkSpin = (
  checking: Checking,
  steps: ReadonlyArray<Step>,
  settled: boolean,
  path: string,
): boolean => {
  let still = settled;

  for (const [index, step] of steps.entries()) {
    const at = `${path}[${index}]`;

    if (isNext(step)) {
      if (!still) {
        say(checking, at, "this round neither waits nor changes anything, so the loop would spin");
      }

      return false;
    }

    if (isEnd(step) || isExit(step) || isPark(step)) {
      return false;
    }

    // An inner repeat's routes run in this round, and the round goes on past
    // it by an exit it doesn't route or a route that runs off its steps; its
    // own rounds are its own, checked as a loop of their own.
    if (isRepeat(step)) {
      const unsettled = branchesOf(step).map(([exit, branch]) =>
        checkSpin(checking, branch.steps, still, `${at}.on.${exit}.steps`),
      );

      const unrouted = exitNamesOf(step).some((exit) => !Object.hasOwn(step.on ?? {}, exit));

      still = still || !(unrouted || unsettled.some((each) => each));

      continue;
    }

    if (isUse(step)) {
      still = settledPast(checking.library, step, still, at, (inner, from, where) =>
        checkSpin(checking, inner, from, where),
      );
    }
  }

  return !still;
};

// The blocks that bound a repeat's rounds, by the input their round is wired
// to (ADR 25, decision 12).
const roundLimits = (library: Library) =>
  [...Object.values(contractsByName), ...Object.values(library).map((each) => each.contract)]
    .flatMap((block) => Option.toArray(Option.as(block.boundsRounds, block.name)))
    .toSorted();

// Whether the step is a round limit with its round wired to the repeat's.
const limitsRounds = (library: Library, step: UseStep) =>
  Option.isNone(Option.fromUndefinedOr(step.if)) &&
  Option.exists(
    Option.flatMap(blockNamed(library, step.use), (block) => block.boundsRounds),
    (input) => step.in?.[input] === "round",
  );

// A repeat must be bounded (ADR 25, decision 12): every way through a round
// to a next passes a round limit wired to the repeat's round. Says so of each
// next a way reaches without one.
const checkBounded = (
  checking: Checking,
  repeat: RepeatStep,
  steps: ReadonlyArray<Step>,
  bounded: boolean,
  path: string,
) => {
  let passed = bounded;

  for (const [index, step] of steps.entries()) {
    const at = `${path}[${index}]`;

    if (isNext(step)) {
      if (!passed) {
        say(
          checking,
          at,
          `${repeat.id} goes round again here with no round limit on the way: every way to next must pass ${oneOf(roundLimits(checking.library))} with its round wired to round`,
        );
      }

      return;
    }

    // A park ends the run; the run that takes it up goes on in this round,
    // with the round it carries.
    if (isEnd(step) || isExit(step) || isPark(step) || isReturn(step)) {
      return;
    }

    // An inner repeat's routes run in this round; its own rounds are its own.
    if (isRepeat(step)) {
      for (const [exit, branch] of branchesOf(step)) {
        checkBounded(checking, repeat, branch.steps, passed, `${at}.on.${exit}.steps`);
      }

      continue;
    }

    if (isCall(step)) {
      passed = passed || (isUse(step) && limitsRounds(checking.library, step));

      for (const [outcome, branch] of branchesOf(step)) {
        checkBounded(checking, repeat, branch.steps, passed, `${at}.on.${outcome}.steps`);
      }
    }
  }
};

const checkLoop = (checking: Checking, step: RepeatStep, at: string) => {
  checkBounded(checking, step, step.repeat.steps, false, `${at}.repeat.steps`);

  if (!hasEnd(step.repeat.steps) && exitsIn(step.repeat.steps, "").length === 0) {
    say(checking, `${at}.repeat`, "no round ends this loop or leaves it by an exit");
  }

  checkSpin(checking, step.repeat.steps, false, `${at}.repeat.steps`);

  for (const [name, init] of Object.entries(step.repeat.state)) {
    if (!Object.keys(loopStates).includes(init)) {
      say(
        checking,
        `${at}.repeat.state.${name}`,
        `must start from one of ${Object.keys(loopStates).join(", ")}`,
      );
    }
  }
};

type Walk = (
  steps: ReadonlyArray<Step>,
  path: string,
  scope: ReadonlySet<string>,
  seen: Used,
  place: Place,
) => Walked;

const checkEnd = (checking: Checking, step: EndStep, names: ReadonlySet<string>, at: string) => {
  if (step.end === "needs-human") {
    checkReference(checking, names, step.reason, `${at}.reason`);

    return;
  }

  for (const summary of Option.toArray(Option.fromUndefinedOr(step.summary))) {
    checkReference(checking, names, summary, `${at}.summary`);
  }
};

const checkNext = (
  checking: Checking,
  step: NextStep,
  names: ReadonlySet<string>,
  place: Place,
  at: string,
) => {
  if (!place.inLoop) {
    say(checking, at, "next means something only inside a repeat");
  }

  for (const [name, reference] of Object.entries(step.next)) {
    checkReference(checking, names, reference, `${at}.next.${name}`);
  }
};

const checkForEach = (
  checking: Checking,
  step: ForEachStep,
  names: ReadonlySet<string>,
  walk: Walk,
  at: string,
) => {
  checkReference(checking, names, step.forEach, `${at}.forEach`);
  checkReference(checking, names, step.atOnce, `${at}.atOnce`);

  if (!Object.keys(laneScopes).includes(step.scope)) {
    say(checking, `${at}.scope`, `must be one of ${Object.keys(laneScopes).join(", ")}`);
  }

  checkName(checking, step.id, names, `${at}.id`, "a step");
  checkName(checking, step.as, names, `${at}.as`, "each item");

  for (const [field, references] of Object.entries(step.failureContext ?? {})) {
    if (!IDENTIFIER.test(field)) {
      say(checking, `${at}.failureContext.${field}`, `${field} can't name what a lane keeps`);
    }

    for (const reference of references) {
      if (!REFERENCE.test(reference)) {
        say(checking, `${at}.failureContext.${field}`, "must name a step's output, as step.field");
      }
    }
  }

  // A lane's steps carry its id, as checkStepKey sees to, so each lane's names
  // are its own.
  walk(step.steps, `${at}.steps`, new Set([...names, step.as]), new Map(), {
    inLoop: false,
    inLane: true,
  });
};

// An exit leaves the innermost repeat, with what its `with` names there.
const checkExit = (
  checking: Checking,
  step: ExitStep,
  names: ReadonlySet<string>,
  place: Place,
  at: string,
) => {
  if (!place.inLoop) {
    say(checking, at, "exit leaves a repeat, and means something only inside one");
  }

  if (!IDENTIFIER.test(step.exit)) {
    say(checking, `${at}.exit`, `${step.exit} can't name an exit`);
  }

  for (const [field, reference] of Object.entries(step.with ?? {})) {
    checkReference(checking, names, reference, `${at}.with.${field}`);
  }
};

// A repeat's rounds, then the routes of its exits, which run after it with the
// names from before it: nothing a round bound is there. Whether every way
// through it ends: every exit it takes is routed, to steps that end.
const checkRepeat = (
  checking: Checking,
  step: RepeatStep,
  names: ReadonlySet<string>,
  used: Map<string, string>,
  place: Place,
  walk: Walk,
  at: string,
) => {
  checkName(checking, step.id, names, `${at}.id`, "a step");
  checkLoop(checking, step, at);

  // A round's steps carry its number, as checkStepKey sees to, so each round's
  // names are its own. Its next goes round this loop, not one it is in.
  const round = walk(
    step.repeat.steps,
    `${at}.repeat.steps`,
    new Set([...names, "round", "state"]),
    new Map(),
    { ...place, inLoop: true },
  );

  // Running off its steps would go round again, and lose what the round changed.
  if (!round.ends) {
    say(
      checking,
      `${at}.repeat.steps`,
      "a round can run off its steps: end it, go on with next, or leave by an exit",
    );
  }

  const exits = exitNamesOf(step);

  const walked = branchesOf(step).map(([exit, branch]) => {
    if (!exits.includes(exit)) {
      say(
        checking,
        `${at}.on.${exit}`,
        Option.getOrElse(
          Option.liftPredicate(
            `${step.id} has no exit named ${exit}; its rounds leave it by ${oneOf(exits)}`,
            () => exits.length > 0,
          ),
          () => `${step.id}'s rounds take no exit to route`,
        ),
      );
    }

    // The repeat's own name is taken in its routes, which its generated
    // code declares before them.
    const named = new Set([...names, step.id]);

    checkBinding(checking, branch, named, `${at}.on.${exit}.as`);

    return walk(
      branch.steps,
      `${at}.on.${exit}.steps`,
      new Set([...named, ...Option.toArray(Option.fromUndefinedOr(branch.as))]),
      used,
      place,
    );
  });

  for (const [name, use] of walked.filter((branch) => !branch.ends).flatMap((b) => [...b.seen])) {
    used.set(name, use);
  }

  return {
    ends:
      exits.every((exit) => Object.hasOwn(step.on ?? {}, exit)) &&
      walked.every((branch) => branch.ends),
  };
};

const checkFirst = (
  checking: Checking,
  step: FirstStep,
  names: ReadonlySet<string>,
  at: string,
) => {
  checkName(checking, step.id, names, `${at}.id`, "a step");

  if (step.first.length === 0) {
    say(checking, `${at}.first`, "must name at least one output");
  }

  for (const reference of step.first) {
    checkReference(checking, names, reference, `${at}.first`);
  }
};

// A stage is .chernabog/stages/<name>.ts (or .js, .mts, .mjs), an Effect stage,
// or an executable <name>, a shell stage, as a run finds it.
const STAGE_EXTENSIONS = [".ts", ".js", ".mts", ".mjs"];

// The file of the Effect stage a name finds among the stages' files.
const stageFileOf = (stages: ReadonlyArray<string>, name: string) =>
  Arr.findFirst(
    STAGE_EXTENSIONS.map((extension) => `${name}${extension}`),
    (file) => stages.includes(file),
  );

// The Effect stages there are, by name.
const effectStages = (stages: ReadonlyArray<string>) =>
  [
    ...new Set(
      stages.flatMap((file) =>
        Option.toArray(
          Option.map(
            Arr.findFirst(STAGE_EXTENSIONS, (extension) => file.endsWith(extension)),
            (extension) => file.slice(0, -extension.length),
          ),
        ),
      ),
    ),
  ].toSorted();

// What a stage can fail with: exit 78 skips, any other failure fails. A stage
// has no table of its own, so a document must say what each means.
const STAGE_FAILURES = ["Skip", "StepFailed"];

const DISPOSITIONS = ["person", "told", "skip", "fail"];

const DISPOSITIONS_SAID = "person, told, skip or fail";

// The stages nearest to one a document names, or that there are none.
const stagesNear = (stages: ReadonlyArray<string>, name: string) => {
  if (stages.length === 0) {
    return "; there are none";
  }

  return `; ${pointing(name, stages, "chernabog recipes blocks lists them all")}`;
};

// Whether the stage is there, and one a document can type: an executable's
// output has no types to check its wires by.
const checkStageFile = (checking: Checking, step: StageStep, at: string) => {
  if (Option.isSome(stageFileOf(checking.stages, step.stage))) {
    return true;
  }

  const extension = Arr.findFirst(STAGE_EXTENSIONS, (each) => step.stage.endsWith(each));

  if (Option.isSome(extension)) {
    say(
      checking,
      `${at}.stage`,
      `names a stage by its file without the extension: ${step.stage.slice(0, -extension.value.length)}`,
    );
  } else if (checking.stages.includes(step.stage)) {
    say(
      checking,
      `${at}.stage`,
      `${step.stage} is a shell stage, whose output has no types: wrap it in an Effect stage, .chernabog/stages/${step.stage}.ts, that default-exports defineStage({ name, input, output, run })`,
    );
  } else {
    say(
      checking,
      `${at}.stage`,
      `no stage named ${step.stage} in .chernabog/stages/${stagesNear(effectStages(checking.stages), step.stage)}`,
    );
  }

  return false;
};

// As checkStepKey has a block's: a stage's step is named by its round or lane,
// which it takes under `in`.
const checkStageKey = (checking: Checking, step: StageStep, place: Place, at: string) => {
  const wired = step.in ?? {};

  if (place.inLane) {
    if (!("lane" in wired)) {
      say(checking, `${at}.in`, `${step.stage} runs beside others here, and must name its lane`);
    }

    return;
  }

  if (place.inLoop && wired.round !== "round") {
    say(checking, `${at}.in.round`, `${step.stage} runs in every round here, and must take round`);
  }
};

// The group of step names a stage's run uses: its own name.
const stageSteps = (step: StageStep) => `stage ${step.stage}`;

const checkStage = (
  checking: Checking,
  step: StageStep,
  names: Set<string>,
  used: Map<string, string>,
  place: Place,
  at: string,
) => {
  if (!checkStageFile(checking, step, at)) {
    return;
  }

  checkName(checking, step.id, names, `${at}.id`, "a step");

  if (used.has(stageSteps(step))) {
    say(
      checking,
      `${at}.stage`,
      `${step.stage} runs twice on one path, and its step names would collide`,
    );
  }

  used.set(stageSteps(step), step.stage);

  for (const [input, reference] of Object.entries(step.in ?? {})) {
    if (Predicate.isString(reference)) {
      checkReference(checking, names, reference, `${at}.in.${input}`);
    } else {
      say(
        checking,
        `${at}.in.${input}`,
        "in names an earlier step's output; a fixed value goes under with",
      );
    }
  }

  // Its output is whatever its schema says, with no outcomes declared.
  for (const outcome of Object.keys(step.on ?? {})) {
    say(checking, `${at}.on.${outcome}`, `${step.stage} comes to nothing to route`);
  }

  checkStageKey(checking, step, place, at);

  for (const flag of Option.toArray(Option.fromUndefinedOr(step.if))) {
    checkReference(checking, names, flag, `${at}.if`);
  }
};

// What a block's step left: whether every run ends in it.
const checkUse = (
  checking: Checking,
  step: UseStep,
  names: Set<string>,
  used: Map<string, string>,
  place: Place,
  walk: Walk,
  at: string,
) => {
  const found = blockNamed(checking.library, step.use);

  if (Option.isNone(found)) {
    say(checking, `${at}.use`, unknownUse(step.use, checking.library));

    return { ends: false };
  }

  const block = found.value;

  // A block on a subject it doesn't suit would fail on its types, if at all,
  // where the document can't see why.
  const suits = Option.getOrElse(
    subjectsOfBlock(checking.library, step.use),
    (): ReadonlyArray<string> => [],
  );

  // A molecule has no subject of its own: it suits what its blocks all suit.
  if (!checking.molecule && !suits.includes(checking.subject)) {
    say(
      checking,
      `${at}.use`,
      `${step.use} suits a flow on ${oneOf(suits)}, and this is a flow on ${checking.subject}`,
    );
  }

  checkIdentity(checking, step, block, names, used, at);

  for (const name of block.stepNames) {
    used.set(name, step.use);
  }

  checkInputs(checking, step, block, names, at);
  checkRecordedPhase(checking, step, block, at);

  // On a subject it doesn't suit, that is already its problem.
  if (suits.includes(checking.subject)) {
    checkClaimedItem(checking, block, place, at);
  }

  checkRouting(checking, step, block, at);
  checkStepKey(checking, step, block, place, at);

  for (const flag of Option.toArray(Option.fromUndefinedOr(step.if))) {
    checkReference(checking, names, flag, `${at}.if`);
  }

  names.add(step.id);

  const walked = branchesOf(step).map(([outcome, branch]) => {
    checkBinding(checking, branch, names, `${at}.on.${outcome}.as`);

    return walk(
      branch.steps,
      `${at}.on.${outcome}.steps`,
      new Set([...names, ...Option.toArray(Option.fromUndefinedOr(branch.as))]),
      used,
      place,
    );
  });

  // A branch that doesn't end carries on into what follows, with what it used.
  const runsOn = walked.filter((branch) => !branch.ends);

  for (const [name, use] of runsOn.flatMap((b) => [...b.seen])) {
    used.set(name, use);
  }

  return {
    ends:
      block.exhaustive &&
      Object.keys(block.outcomes).every((key) => key in (step.on ?? {})) &&
      walked.every((branch) => branch.ends),
  };
};

// An end, which only an organism has, or a return, which only a molecule has
// (ADR 25, decision 2).
const checkWayOut = (
  checking: Checking,
  step: EndStep | ReturnStep,
  names: ReadonlySet<string>,
  at: string,
) => {
  if (isEnd(step)) {
    checkEnd(checking, step, names, at);

    if (checking.molecule) {
      say(checking, at, "a molecule never ends its run: it returns, and its caller decides");
    }

    return;
  }

  if (!checking.molecule) {
    say(checking, at, "only a molecule returns; a flow ends");
  }

  for (const [field, reference] of Object.entries(step.with ?? {})) {
    checkReference(checking, names, reference, `${at}.with.${field}`);
  }
};

// "1 day": how long a park waits, as a document writes it.
const DURATION_TEXT = /^\d+(?:\.\d+)? (?:second|minute|hour|day|week)s?$/;

// What a park's until gives: whether its item has settled, and why it waits
// while it hasn't (Resume.Settled).
const SETTLED_FIELDS = ["settled", "why"];

// A park's until is an atom whose output is a Settled, such as ci.settled:
// its source asks it on every tick, outside any run, so a molecule's steps
// can't run there.
const checkUntil = (checking: Checking, step: ParkStep, at: string) => {
  const atom = Record.get(contractsByName, step.until.use);

  if (Option.isNone(atom)) {
    say(
      checking,
      `${at}.until.use`,
      Option.match(blockNamed(checking.library, step.until.use), {
        onNone: () => `no block named ${step.until.use}`,
        onSome: () =>
          `${step.until.use} is a molecule, and until is asked outside any run: name an atom, such as ci.settled`,
      }),
    );

    return;
  }

  const output = atom.value.outputKinds;

  if (
    Predicate.isString(output) ||
    Object.keys(output).toSorted().join(",") !== SETTLED_FIELDS.join(",")
  ) {
    say(
      checking,
      `${at}.until.use`,
      `${step.until.use} doesn't say whether the item has settled: until names an atom whose output is settled and why, such as ci.settled`,
    );
  }
};

// What a park says on its own (ADR 25, decision 11): its phase, how long it
// waits, what it carries, what it waits for, and its expired steps, which a
// run past `within` runs with only the trigger and what is carried. Where its
// run starts again, and what the steps from there read, is checkParks's.
const checkPark = (
  checking: Checking,
  step: ParkStep,
  names: ReadonlySet<string>,
  place: Place,
  walk: Walk,
  at: string,
) => {
  if (checking.molecule) {
    say(checking, at, "only an organism parks: a molecule returns, and its caller decides");
  }

  if (place.inLane) {
    say(checking, at, "a park ends the run, and a lane can't: wait inside the run instead");
  }

  if (!PHASE_NAME.test(step.park)) {
    say(
      checking,
      `${at}.park`,
      "must be a phase's name: lower-case words joined by hyphens, such as awaiting-ci",
    );
  }

  if (!DURATION_TEXT.test(step.within)) {
    say(checking, `${at}.within`, "must be how long, such as 1 day or 6 hours");
  }

  for (const [index, carried] of step.carry.entries()) {
    checkReference(checking, names, carried, `${at}.carry[${index}]`);
  }

  checkUntil(checking, step, at);

  for (const [input, wired] of Object.entries(step.until.in ?? {})) {
    if (Predicate.isString(wired)) {
      checkReference(checking, names, wired, `${at}.until.in.${input}`);
    } else {
      say(
        checking,
        `${at}.until.in.${input}`,
        "must be a reference to what the park carries, or the trigger's, such as opened.number",
      );
    }
  }

  if (step.expired.length === 0) {
    say(checking, `${at}.expired`, `must say what a run past ${step.within} does, and end`);

    return;
  }

  // Run with only the trigger and what the park carries.
  const expired = walk(
    step.expired,
    `${at}.expired`,
    new Set(["trigger", ...step.carry.map(rootOf)]),
    new Map(),
    { inLoop: false, inLane: false },
  );

  if (!expired.ends) {
    say(checking, `${at}.expired`, "a run past within must end: say how, with end");
  }
};

// Checks a step that leaves the sequence it is in, whatever comes after it:
// an end, a return, a next or an exit. Says whether it is one.
const checkLeaving = (
  checking: Checking,
  step: Step,
  names: ReadonlySet<string>,
  place: Place,
  walk: Walk,
  at: string,
) => {
  // A park ends the run there.
  if (isPark(step)) {
    checkPark(checking, step, names, place, walk, at);

    return true;
  }

  if (isEnd(step) || isReturn(step)) {
    checkWayOut(checking, step, names, at);

    return true;
  }

  if (isNext(step)) {
    checkNext(checking, step, names, place, at);

    return true;
  }

  if (isExit(step)) {
    checkExit(checking, step, names, place, at);

    return true;
  }

  return false;
};

// Walks the steps as a run goes through them, with the names it has at each
// and the blocks it has used.
const checkSteps =
  (checking: Checking): Walk =>
  (steps, path, scope, seen, from) => {
    const walk = checkSteps(checking);
    const names = new Set(scope);
    const used = new Map(seen);
    const place = from;

    const stopsAt = (index: number) => {
      if (index < steps.length - 1) {
        say(checking, `${path}[${index + 1}]`, "no run can reach this step");
      }

      return { ends: true, seen: used };
    };

    for (const [index, step] of steps.entries()) {
      const at = `${path}[${index}]`;

      if (checkLeaving(checking, step, names, place, walk, at)) {
        return stopsAt(index);
      }

      // What a round binds stays in it: past a repeat, only its routes' names were.
      if (isRepeat(step)) {
        if (checkRepeat(checking, step, names, used, place, walk, at).ends) {
          return stopsAt(index);
        }

        names.add(step.id);

        continue;
      }

      if (isFirst(step)) {
        checkFirst(checking, step, names, at);
      }

      if (isForEach(step)) {
        checkForEach(checking, step, names, walk, at);
      }

      if (isStage(step)) {
        checkStage(checking, step, names, used, place, at);
      }

      if (isUse(step)) {
        const passed = checkUse(checking, step, names, used, place, walk, at);

        if (passed.ends) {
          return stopsAt(index);
        }
      }

      for (const id of idOf(step)) {
        names.add(id);
      }
    }

    return { ends: false, seen: used };
  };

const checkFailureContext = (
  checking: Checking,
  document: FlowDocument,
  known: ReadonlyArray<string>,
) => {
  const declared = new Set(declaredIn(document.steps));

  for (const [field, references] of Object.entries(document.failureContext ?? {})) {
    if (!known.includes(field)) {
      say(
        checking,
        `failureContext.${field}`,
        `a flow on ${document.subject} keeps ${listed(known, "nothing")} for its failures`,
      );
    }

    for (const reference of references) {
      if (!REFERENCE.test(reference)) {
        say(checking, `failureContext.${field}`, "must name a step's output, as step.field");
      } else if (!declared.has(rootOf(reference))) {
        say(checking, `failureContext.${field}`, `no step named ${rootOf(reference)} sets it`);
      }
    }
  }
};

// Goes down every way through the steps, and says where a block's order is
// broken, or a way that finishes well leaves something it should have done.
// Ways that meet at a step with the same state go on alike, so each state is
// walked once: a chain of steps that may not run is as many ways as it has
// steps, not two to its length, and a round that goes on with nothing new
// stops.
type Ordering = {
  readonly say: (path: string, message: string) => void;
  readonly walked: Set<string>;
  readonly library: Library;
};

type Placed = { readonly step: Step; readonly at: string };

type Way = {
  // What ran in this round, or since the start for a way in no loop: a block
  // that runs before another does so within a round.
  readonly seen: ReadonlyArray<string>;
  // What ran since the start, in any round: a block that needs another needs
  // it to have run at all.
  readonly ran: ReadonlyArray<string>;
  // What is left to do, and the block that left it.
  readonly open: ReadonlyMap<string, string>;
  // Where the steps walked end, for a way that runs off them; none in a round,
  // which runs on into the next.
  readonly endsAt: Option.Option<string>;
  // The loop a next goes round, and what had run when it started.
  readonly round: Option.Option<Round>;
  // Where an exit from that loop goes on.
  readonly leave: Option.Option<Leave>;
};

type Round = { readonly steps: ReadonlyArray<Placed>; readonly seen: ReadonlyArray<string> };

// A repeat an exit leaves: where it is, its routes, the steps after it, and
// how the way stood around it, which an exit goes back to.
type Leave = {
  readonly at: string;
  readonly step: RepeatStep;
  readonly rest: ReadonlyArray<Placed>;
  readonly endsAt: Option.Option<string>;
  readonly round: Option.Option<Round>;
  readonly leave: Option.Option<Leave>;
};

const namesOf = (names: ReadonlyArray<string>) => [...new Set(names)].toSorted().join(",");

// Where a way is and what it carries: all that what's said further on depends on.
const stateOf = (items: ReadonlyArray<Placed>, way: Way) =>
  [
    items.map((item) => item.at).join(","),
    Option.getOrElse(way.endsAt, () => ""),
    Option.match(way.round, { onNone: () => "", onSome: (round) => namesOf(round.seen) }),
    Option.match(way.leave, { onNone: () => "", onSome: (leave) => leave.at }),
    namesOf(way.seen),
    namesOf(way.ran),
    [...way.open]
      .map(([what, by]) => `${what}=${by}`)
      .toSorted()
      .join(","),
  ].join(";");

const placed = (steps: ReadonlyArray<Step>, path: string): ReadonlyArray<Placed> =>
  steps.map((step, index) => ({ step, at: `${path}[${index}]` }));

const sayUndone = (ordering: Ordering, way: Way, at: string) => {
  for (const [what, by] of way.open) {
    ordering.say(at, `a way through ${by} finishes here with ${what} not done`);
  }
};

const entering = (
  ordering: Ordering,
  step: UseStep,
  block: Contract,
  at: string,
  way: Way,
): Way => {
  const before: ReadonlyArray<string> = block.before;
  const needs: ReadonlyArray<string> = block.needs;

  for (const later of before.filter((each) => way.seen.includes(each))) {
    ordering.say(at, `${step.use} must run before ${later}, and this runs after it`);
  }

  for (const earlier of needs.filter((each) => !way.ran.includes(each))) {
    ordering.say(at, `${step.use} needs ${earlier} to have run first`);
  }

  const closes: ReadonlyArray<string> = block.closes;
  const opens: ReadonlyArray<string> = block.opens;

  // A molecule ran each of its blocks, which the order rules name.
  const through = [
    step.use,
    ...Option.match(moleculeNamed(ordering.library, step.use), {
      onNone: (): ReadonlyArray<string> => [],
      onSome: (molecule) => molecule.atoms,
    }),
  ];

  return {
    ...way,
    seen: [...way.seen, ...through],
    ran: [...way.ran, ...through],
    open: new Map([
      ...[...way.open].filter(([what]) => !closes.includes(what)),
      ...opens.map((what) => [what, step.use] as const),
    ]),
  };
};

type OrderWalk = (ordering: Ordering, items: ReadonlyArray<Placed>, way: Way) => void;

// Into a repeat's rounds, remembering where an exit from them goes on.
const orderRepeat = (
  walkOrder: OrderWalk,
  ordering: Ordering,
  step: RepeatStep,
  at: string,
  rest: ReadonlyArray<Placed>,
  way: Way,
) => {
  const steps = placed(step.repeat.steps, `${at}.repeat.steps`);

  walkOrder(ordering, steps, {
    ...way,
    endsAt: Option.none(),
    round: Option.some({ steps, seen: way.seen }),
    leave: Option.some({
      at,
      step,
      rest,
      endsAt: way.endsAt,
      round: way.round,
      leave: way.leave,
    }),
  });
};

// Out of the loop, to its route for the exit, or on past it.
const orderExit = (walkOrder: OrderWalk, ordering: Ordering, step: ExitStep, way: Way) => {
  for (const leave of Option.toArray(way.leave)) {
    const route = Option.match(Record.get(leave.step.on ?? {}, step.exit), {
      onNone: (): ReadonlyArray<Placed> => [],
      onSome: (branch) => placed(branch.steps, `${leave.at}.on.${step.exit}.steps`),
    });

    walkOrder(ordering, [...route, ...leave.rest], {
      ...way,
      endsAt: leave.endsAt,
      round: leave.round,
      leave: leave.leave,
    });
  }
};

const walkOrder: OrderWalk = (ordering, items, way) => {
  const state = stateOf(items, way);

  if (ordering.walked.has(state)) {
    return;
  }

  ordering.walked.add(state);

  if (items.length === 0) {
    for (const at of Option.toArray(way.endsAt)) {
      sayUndone(ordering, way, at);
    }

    return;
  }

  const [{ at, step }, ...rest] = items;

  if (isEnd(step)) {
    if (step.end === "done") {
      sayUndone(ordering, way, at);
    }

    return;
  }

  // The next round starts with what this one left to do, and what has run.
  if (isNext(step)) {
    for (const round of Option.toArray(way.round)) {
      walkOrder(ordering, round.steps, { ...way, seen: round.seen });
    }

    return;
  }

  if (isRepeat(step)) {
    orderRepeat(walkOrder, ordering, step, at, rest, way);

    return;
  }

  if (isExit(step)) {
    orderExit(walkOrder, ordering, step, way);

    return;
  }

  // A park ends the run where nothing is finished; a run past its within
  // runs its expired steps with what was left to do.
  if (isPark(step)) {
    walkOrder(ordering, placed(step.expired, `${at}.expired`), {
      ...way,
      endsAt: Option.none(),
      round: Option.none(),
      leave: Option.none(),
    });

    return;
  }

  if (isForEach(step)) {
    // A lane ends for itself, with what it left to do its own.
    walkOrder(ordering, placed(step.steps, `${at}.steps`), {
      seen: way.seen,
      ran: way.ran,
      open: new Map(),
      endsAt: Option.some(`${at}.steps`),
      round: Option.none(),
      leave: Option.none(),
    });
  }

  if (!isUse(step)) {
    walkOrder(ordering, rest, way);

    return;
  }

  const found = blockNamed(ordering.library, step.use);

  if (Option.isNone(found)) {
    walkOrder(ordering, rest, way);

    return;
  }

  const block = found.value;
  const entered = entering(ordering, step, block, at, way);

  for (const [outcome, branch] of branchesOf(step)) {
    const opened: ReadonlyArray<string> = Record.get(block.opensOn, outcome).pipe(
      Option.getOrElse((): ReadonlyArray<string> => []),
    );

    // What only this outcome does, a molecule's way out by it did.
    const closed: ReadonlyArray<string> = Record.get(block.closesOn, outcome).pipe(
      Option.getOrElse((): ReadonlyArray<string> => []),
    );

    walkOrder(ordering, [...placed(branch.steps, `${at}.on.${outcome}.steps`), ...rest], {
      ...entered,
      open: new Map([
        ...[...entered.open].filter(([what]) => !closed.includes(what)),
        ...opened.map((what) => [what, step.use] as const),
      ]),
    });
  }

  // Each outcome it doesn't route goes on to the steps after it, having done
  // what a molecule's way out by it did; a block that may come to none of
  // its outcomes goes on as it entered.
  const unrouted = Object.keys(block.outcomes).filter((key) => !(key in (step.on ?? {})));

  // The one outcome left unrouted, which the steps after it read, opens
  // what it opens there too.
  const remaining = remainingOutcome(ordering.library, step);

  for (const outcome of unrouted) {
    const closed = Option.getOrElse(
      Record.get(block.closesOn, outcome),
      (): ReadonlyArray<string> => [],
    );

    const opened = Option.getOrElse(
      Option.flatMap(
        Option.filter(remaining, (left) => left === outcome),
        (left) => Record.get(block.opensOn, left),
      ),
      (): ReadonlyArray<string> => [],
    );

    walkOrder(ordering, rest, {
      ...entered,
      open: new Map([
        ...[...entered.open].filter(([what]) => !closed.includes(what)),
        ...opened.map((what) => [what, step.use] as const),
      ]),
    });
  }

  if (!block.exhaustive) {
    walkOrder(ordering, rest, entered);
  }

  // A step that may not run leaves the way as it was.
  if (Option.isSome(Option.fromUndefinedOr(step.if))) {
    walkOrder(ordering, rest, way);
  }
};

const checkOrder = (checking: Checking, document: FlowDocument) => {
  const said = new Set<string>();

  walkOrder(
    {
      say: (path, message) => {
        if (!said.has(`${path}:${message}`)) {
          said.add(`${path}:${message}`);
          say(checking, path, message);
        }
      },
      walked: new Set(),
      library: checking.library,
    },
    placed(document.steps, "steps"),
    {
      seen: [],
      ran: [],
      open: new Map(),
      endsAt: Option.some("steps"),
      round: Option.none(),
      leave: Option.none(),
    },
  );
};

// Each step that uses a block, with where in the document it is, down every
// branch, round and lane.
const usesIn = (
  steps: ReadonlyArray<Step>,
  path: string,
): ReadonlyArray<readonly [UseStep, string]> =>
  steps.flatMap((step, index): ReadonlyArray<readonly [UseStep, string]> => {
    const at = `${path}[${index}]`;

    if (isRepeat(step)) {
      return [
        ...usesIn(step.repeat.steps, `${at}.repeat.steps`),
        ...branchesOf(step).flatMap(([exit, branch]) =>
          usesIn(branch.steps, `${at}.on.${exit}.steps`),
        ),
      ];
    }

    if (isForEach(step)) {
      return usesIn(step.steps, `${at}.steps`);
    }

    if (!isCall(step)) {
      return [];
    }

    const branches = branchesOf(step).flatMap(([outcome, branch]) =>
      usesIn(branch.steps, `${at}.on.${outcome}.steps`),
    );

    if (isUse(step)) {
      return [[step, at], ...branches];
    }

    return branches;
  });

// The subjects a person can start a flow on.
const startable = Object.keys(subjects).filter((subject) => Option.isSome(startOf(subject)));

// A flow a person starts: on a subject they can name, with no trigger, and so
// with no block that parks until a trigger wakes it, since none would.
const checkStart = (checking: Checking, document: FlowDocument) => {
  if (Option.isNone(startOf(document.subject))) {
    say(
      checking,
      "start",
      `a person starts only a flow on ${listed(startable, "nothing")}, with chernabog start <issue>, and this is a flow on ${document.subject}`,
    );
  }

  if (document.trigger.length > 0) {
    say(
      checking,
      "start",
      "a flow a person starts has no trigger: say start: true or name a trigger, not both",
    );
  }

  for (const [step, at] of usesIn(document.steps, "steps")) {
    const woken = Option.flatMap(blockNamed(checking.library, step.use), (block) =>
      Option.fromUndefinedOr(block.contributes.wakes),
    );

    if (Option.isSome(woken)) {
      say(
        checking,
        `${at}.use`,
        `${step.use} waits for the flow's trigger to wake it, and a flow a person starts has no trigger`,
      );
    }
  }
};

const choicesSaid = (choices: ReadonlyArray<string>) =>
  [choices.slice(0, -1).join(", "), ...choices.slice(-1)]
    .filter((each) => each !== "")
    .join(" and ");

// What a trigger entry gives its source under with: only what it takes, and
// for a closed set, such as the labels issues.queued queues by, only those.
const checkSourceWith = (
  checking: Checking,
  document: FlowDocument,
  source: FlowDocument["trigger"][number],
  at: string,
) => {
  const described = Record.get(sourceInputs, source.use);

  const takes: ReadonlyArray<string> = Option.getOrElse(
    Option.map(described, (each) => Object.keys(each.with)),
    () => [],
  );

  const choices: { readonly [input: string]: ReadonlyArray<string> } = Option.getOrElse(
    Option.flatMap(described, (each) => Option.fromUndefinedOr(each.choices)),
    () => ({}),
  );

  for (const [input, value] of Object.entries(source.with ?? {})) {
    if (!takes.includes(input)) {
      say(
        checking,
        `${at}.${input}`,
        `${source.use} takes ${Option.getOrElse(
          Option.liftPredicate(takes.join(", "), () => takes.length > 0),
          () => "nothing",
        )} under with`,
      );

      continue;
    }

    const allowed = Record.get(choices, input);

    if (Option.isNone(allowed)) {
      continue;
    }

    if (!Array.isArray(value)) {
      say(checking, `${at}.${input}`, `${input} must be a list of ${choicesSaid(allowed.value)}`);

      continue;
    }

    for (const [position, each] of value.entries()) {
      if (!allowed.value.some((choice) => choice === each)) {
        say(
          checking,
          `${at}.${input}[${position}]`,
          `${String(each)} isn't a label ${source.use} queues by: it takes ${choicesSaid(allowed.value)}, which name the repo's labels. To queue this flow's issues by another label, set flows.${document.flow}.settings.labels.eligible to it in .chernabog/config.yaml`,
        );
      }
    }
  }
};

const checkTrigger = (checking: Checking, document: FlowDocument) => {
  if (document.start === true) {
    checkStart(checking, document);

    return;
  }

  if (document.trigger.length === 0) {
    say(checking, "trigger", "must name where the flow's work comes from");
  }

  for (const [index, source] of document.trigger.entries()) {
    const at = `trigger[${index}].use`;

    const found = Record.get(sourcesByName, source.use);

    if (Option.isNone(found)) {
      say(
        checking,
        at,
        `no source named ${source.use}; ${pointing(source.use, Object.keys(sources), "chernabog recipes blocks lists them all")}`,
      );

      continue;
    }

    checkSourceWith(checking, document, source, `trigger[${index}].with`);

    if (found.value.subject !== document.subject) {
      // Every item it found would fail on reading it, with nobody told.
      say(
        checking,
        at,
        `${source.use} finds work on ${found.value.subject}, and this is a flow on ${document.subject}`,
      );
    }
  }
};

// What is wrong with a document, short of what only its types can say.
// `stages` are the files in the repo's .chernabog/stages/, which a stage step
// names.
// What a block claims, by its contract (ADR 25, decision 13): none for one
// that claims nothing, or that the library doesn't have.
const claimsOf = (library: Library, name: string): Option.Option<Claims> =>
  Option.flatMap(blockNamed(library, name), (block) => block.claims);

// The steps a run that takes a park up runs, a level at a time, innermost
// first: from the node itself, then the rest of each sequence it is in.
type Frame = { readonly steps: ReadonlyArray<Step>; readonly path: string; readonly from: number };

// The repeat a node in a round is in: the repeat, where it is, and the names
// bound before it. Its frames are the round's.
type Loop = {
  readonly step: RepeatStep;
  readonly path: string;
  readonly outer: ReadonlySet<string>;
  // What runs after the repeat, once a round leaves it by an exit: the rest of
  // each sequence around it.
  readonly after: ReadonlyArray<Frame>;
};

// What the compiler needs of a block that parks (Block.parks): the phase it
// parks on, whether it knows the round of a repeat it parked in, whether it
// knows the pull request a failure taking it up tells a person of, and
// whether it waits inside the run where a run can't take it up.
type ParkSite = {
  readonly site: string;
  readonly rounds: boolean;
  readonly pullRequest: boolean;
  readonly polls: boolean;
};

const parkOf = (step: UseStep): Option.Option<ParkSite> =>
  Option.map(
    Option.flatMap(Record.get(parkSites, step.use), (found) => found),
    (park) => ({
      site: park.site,
      rounds: park.rounds,
      pullRequest: park.pullRequest,
      polls: park.polls,
    }),
  );

// A node a run can take a park up at: a step whose block parks, on the
// document's own path or its outcomes' branches, or in a repeat's round
// (`loop`), never in a repeat within a repeat or in a forEach's lanes. The
// run starts there, where the block takes its wait up (Block.parks.takeUp),
// and goes on through `frames`.
type ResumeNode = {
  readonly step: UseStep;
  readonly path: string;
  readonly park: ParkSite;
  readonly frames: ReadonlyArray<Frame>;
  readonly loop: Option.Option<Loop>;
  // What the block that claimed the item before it claims, if one did: the
  // run that takes the park up takes that claim again
  // (Resume.claimAgainKeeping).
  readonly claims: Option.Option<Claims>;
};

// The frames a run that takes a park up reaches: up to the first whose steps
// end the run or the round, as a branch that ends never goes on to the steps
// after it.
const reachedFrames = (frames: ReadonlyArray<Frame>): ReadonlyArray<Frame> => {
  const ending = frames.findIndex((frame) => leaves(frame.steps));

  if (ending === -1) {
    return frames;
  }

  return frames.slice(0, ending + 1);
};

// A step a run that parks there can be taken up at: one whose block parks,
// and that always runs.
const parksAt = (step: UseStep) => always(step) && Option.isSome(parkOf(step));

// A node as the search finds it: the names bound before it, with the block of
// the step that bound each, where a block did.
type Candidate = {
  readonly step: UseStep;
  readonly path: string;
  readonly frames: ReadonlyArray<Frame>;
  readonly bound: ReadonlyMap<string, Option.Option<string>>;
  readonly loop: Option.Option<Loop>;
};

type Search = (
  steps: ReadonlyArray<Step>,
  path: string,
  outer: ReadonlyArray<Frame>,
  bound: ReadonlyMap<string, Option.Option<string>>,
  loop: Option.Option<Loop>,
) => ReadonlyArray<Candidate>;

// The candidates in a repeat's rounds, each with the repeat it is in: a
// round starts its own frames, as nothing after a repeat runs; only an end
// leaves one. None for any other step, or a repeat within a repeat, whose
// rounds' state is its own.
const candidatesInRounds = (
  search: Search,
  step: Step,
  at: string,
  before: ReadonlyMap<string, Option.Option<string>>,
  loop: Option.Option<Loop>,
  after: ReadonlyArray<Frame>,
): ReadonlyArray<Candidate> => {
  if (!isRepeat(step) || Option.isSome(loop)) {
    return [];
  }

  return search(
    step.repeat.steps,
    `${at}.repeat.steps`,
    [],
    before,
    Option.some({ step, path: at, outer: new Set(before.keys()), after }),
  );
};

// The candidates in a repeat's routes, which run after it, as a block's
// branches do, with the names from before it.
const candidatesInRoutes = (
  search: Search,
  step: RepeatStep,
  at: string,
  before: ReadonlyMap<string, Option.Option<string>>,
  loop: Option.Option<Loop>,
  after: ReadonlyArray<Frame>,
): ReadonlyArray<Candidate> =>
  branchesOf(step).flatMap(([exit, branch]) => {
    const inRoute = new Map(before);

    for (const name of Option.toArray(Option.fromUndefinedOr(branch.as))) {
      inRoute.set(name, Option.none());
    }

    return search(branch.steps, `${at}.on.${exit}.steps`, after, inRoute, loop);
  });

const candidatesIn: Search = (steps, path, outer, bound, loop) => {
  const found: Array<Candidate> = [];
  const rounds: Array<ReadonlyArray<Candidate>> = [];
  const before = new Map(bound);

  for (const [index, step] of steps.entries()) {
    rounds.push(
      candidatesInRounds(candidatesIn, step, `${path}[${index}]`, before, loop, [
        { steps, path, from: index + 1 },
        ...outer,
      ]),
    );

    if (isRepeat(step)) {
      for (const candidate of candidatesInRoutes(
        candidatesIn,
        step,
        `${path}[${index}]`,
        before,
        loop,
        [{ steps, path, from: index + 1 }, ...outer],
      )) {
        found.push(candidate);
      }
    }

    if (!isUse(step)) {
      for (const name of idOf(step)) {
        before.set(name, Option.none());
      }

      continue;
    }

    if (parksAt(step)) {
      found.push({
        step,
        path: `${path}[${index}]`,
        frames: reachedFrames([{ steps, path, from: index }, ...outer]),
        bound: new Map(before),
        loop,
      });
    }

    before.set(step.id, Option.some(step.use));

    for (const [outcome, branch] of branchesOf(step)) {
      const inBranch = new Map(before);

      for (const name of Option.toArray(Option.fromUndefinedOr(branch.as))) {
        inBranch.set(name, Option.some(step.use));
      }

      const deeper = candidatesIn(
        branch.steps,
        `${path}[${index}].on.${outcome}.steps`,
        [{ steps, path, from: index + 1 }, ...outer],
        inBranch,
        loop,
      );

      for (const candidate of deeper) {
        found.push(candidate);
      }
    }
  }

  return [...found, ...rounds.flat()];
};

// Every step whose block parks, deep in its branches, rounds and lanes, with
// where it is.
const parkStepsIn = (
  steps: ReadonlyArray<Step>,
  path: string,
): ReadonlyArray<{ readonly step: UseStep; readonly path: string }> =>
  steps.flatMap((step, index) => {
    const at = `${path}[${index}]`;

    const deeper = (): ReadonlyArray<{ readonly step: UseStep; readonly path: string }> => {
      if (isRepeat(step)) {
        return [
          ...parkStepsIn(step.repeat.steps, `${at}.repeat.steps`),
          ...branchesOf(step).flatMap(([exit, branch]) =>
            parkStepsIn(branch.steps, `${at}.on.${exit}.steps`),
          ),
        ];
      }

      if (isForEach(step)) {
        return parkStepsIn(step.steps, `${at}.steps`);
      }

      if (isUse(step) || isStage(step)) {
        return branchesOf(step).flatMap(([outcome, branch]) =>
          parkStepsIn(branch.steps, `${at}.on.${outcome}.steps`),
        );
      }

      return [];
    };

    return [
      ...Arr.filter([step], isUse)
        .filter((use) => Option.isSome(parkOf(use)))
        .map((use) => ({ step: use, path: at })),
      ...deeper(),
    ];
  });

// Every reference the steps make, deep in their branches, rounds and lanes.
const referencesIn = (steps: ReadonlyArray<Step>): ReadonlyArray<string> =>
  steps.flatMap((step): ReadonlyArray<string> => {
    if (isEnd(step)) {
      if (step.end === "needs-human") {
        return [step.reason];
      }

      return Option.toArray(Option.fromUndefinedOr(step.summary));
    }

    if (isNext(step)) {
      return Object.values(step.next);
    }

    if (isExit(step)) {
      return Object.values(step.with ?? {});
    }

    if (isPark(step)) {
      return [
        ...step.carry,
        ...Object.values(step.until.in ?? {}).filter(Predicate.isString),
        ...referencesIn(step.expired),
      ];
    }

    if (isFirst(step)) {
      return step.first;
    }

    if (isForEach(step)) {
      return [step.forEach, step.atOnce, ...referencesIn(step.steps)];
    }

    if (isRepeat(step)) {
      return referencesIn(inside(step));
    }

    if (isReturn(step)) {
      return Object.values(step.with ?? {});
    }

    return [
      ...Object.values(step.in ?? {}).filter(Predicate.isString),
      ...Option.toArray(Option.fromUndefinedOr(step.if)),
      ...referencesIn(inside(step)),
    ];
  });

// The nexts the steps may take, deep in their branches, not a repeat's own.
const nextsIn = (steps: ReadonlyArray<Step>): ReadonlyArray<NextStep> =>
  steps.flatMap((step): ReadonlyArray<NextStep> => {
    if (isNext(step)) {
      return [step];
    }

    // A repeat's own nexts go round it; its routes' run in this round.
    if (isRepeat(step)) {
      return nextsIn(branchesOf(step).flatMap(([, branch]) => branch.steps));
    }

    return nextsIn(inside(step));
  });

// Whether a round taken up at a node goes on as the run that parked would
// have: a run that takes a park up starts the repeat's state afresh, so
// nothing from the node on may read it, each next must set all of it, and
// the round must never run off its end into the next one with the state it
// had. Its block must know the round it parked in, too.
const roundResumes = (
  library: Library,
  loop: Loop,
  park: ParkSite,
  frames: ReadonlyArray<Frame>,
) => {
  const rest = frames.flatMap((frame) => frame.steps.slice(frame.from));
  const fields = Object.keys(loop.step.repeat.state);

  return (
    park.rounds &&
    !referencesIn(rest).some((reference) => rootOf(reference) === "state") &&
    nextsIn(rest).every((next) => fields.every((field) => field in next.next)) &&
    Option.exists(Option.fromUndefinedOr(frames.at(-1)), (frame) =>
      alwaysLeaves(library, frame.steps.slice(frame.from)),
    )
  );
};

// Where a run that takes a park up goes on in a frame: past the node in its
// own, the first, and from where it left off in each around it.
const onFrom = (frame: Frame, at: number) => {
  if (at === 0) {
    return frame.from + 1;
  }

  return frame.from;
};

// The steps after the park a run that takes it up runs, each with where it
// is: the node's own branches, then the rest of each frame.
const afterThePark = (candidate: Candidate) => [
  ...branchesOf(candidate.step).flatMap(([outcome, branch]) =>
    branch.steps.map((step, index) => ({
      step,
      path: `${candidate.path}.on.${outcome}.steps[${index}]`,
    })),
  ),
  ...candidate.frames.flatMap((frame, at) => {
    const from = onFrom(frame, at);

    return frame.steps
      .slice(from)
      .map((step, index) => ({ step, path: `${frame.path}[${from + index}]` }));
  }),
];

const nameOf = (step: Step, path: string) => Option.getOrElse(Arr.head(idOf(step)), () => path);

// A park is a phase boundary (ADR 0021, decision 4): what each step after it
// reads that a step before it gave, which a run that takes the park up hasn't
// got. In a repeat, the rounds after the one taken up run whole, so what
// they read from before the repeat counts too.
const crossings = (candidate: Candidate): ReadonlyArray<Problem> => {
  const park = candidate.step.id;
  const said = `a step after a park may read only the trigger, what ${park} records (its output) and the steps after it`;

  const after = afterThePark(candidate).flatMap(({ path, step }) =>
    [...new Set(referencesIn([step]).map(rootOf))].flatMap((name): ReadonlyArray<Problem> =>
      Arr.filter(
        [
          {
            path,
            message: `${nameOf(step, path)} reads ${name}, from before ${park} parks: ${said}`,
          },
        ],
        () => candidate.bound.has(name),
      ),
    ),
  );

  const later = Option.match(candidate.loop, {
    onNone: (): ReadonlyArray<Problem> => [],
    onSome: (loop) =>
      [
        ...new Set(
          referencesIn([
            ...loop.step.repeat.steps,
            ...branchesOf(loop.step).flatMap(([, branch]) => branch.steps),
            ...reachedFrames(loop.after).flatMap((frame) => frame.steps.slice(frame.from)),
          ]).map(rootOf),
        ),
      ].flatMap((name): ReadonlyArray<Problem> =>
        Arr.filter(
          [
            {
              path: loop.path,
              message: `${loop.step.id}'s rounds, or what runs after it, read ${name}, from before the repeat, and a run that takes up ${park}'s park starts the rounds after it without it: ${said}`,
            },
          ],
          () => loop.outer.has(name),
        ),
      ),
  });

  return [...after, ...later];
};

const isJsonObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

// References with `id` as their root spelled `$park`, so two nodes' ways on
// compare alike.
const renamed = (json: Schema.Json, id: string): Schema.Json => {
  if (Predicate.isString(json)) {
    if (rootOf(json) === id) {
      return `$park${json.slice(id.length)}`;
    }

    return json;
  }

  if (Array.isArray(json)) {
    return json.map((each: Schema.Json) => renamed(each, id));
  }

  if (isJsonObject(json)) {
    return Object.fromEntries(
      Object.entries(json).map(([key, value]) => [key, renamed(value, id)]),
    );
  }

  return json;
};

// What a run that takes up a node's park does: its block, what the document
// gives it under `with`, its failures, and the steps after it.
const wayOn = (node: ResumeNode) =>
  printJson(
    renamed(
      Schema.decodeSync(Schema.Json)({
        use: node.step.use,
        with: node.step.with ?? {},
        failure: node.step.failure ?? {},
        on: node.step.on ?? {},
        loop: Option.isSome(node.loop),
        frames: node.frames.map((frame, at) => frame.steps.slice(onFrom(frame, at))),
      }),
      node.step.id,
    ),
  );

// The nodes a document's runs can take a park up at, by the phase each parks
// on, and what is wrong with where its parks are. A park is a phase
// boundary: nothing after it may read what came before it but the trigger.
// Two nodes that park on one phase must go on alike, since the phase alone
// says where a run starts, and a block that can't wait inside the run must
// be where a run can take it up. A flow a person starts has no trigger to
// offer its item again, so its waits poll.
type Resumes = {
  readonly nodes: ReadonlyArray<ResumeNode>;
  readonly problems: ReadonlyArray<Problem>;
};

const candidatesOf = (document: FlowDocument): ReadonlyArray<Candidate> => {
  if (document.start === true) {
    return [];
  }

  return candidatesIn(document.steps, "steps", [], new Map(), Option.none());
};

const resumesOf = (document: FlowDocument, library: Library) => {
  const problems: Array<Problem> = [];
  const parked = new Set<string>();
  const found = candidatesOf(document);
  const nodes: Array<ResumeNode> = [];

  for (const candidate of found) {
    const park = Option.getOrThrow(parkOf(candidate.step));

    if (
      Option.exists(candidate.loop, (loop) => !roundResumes(library, loop, park, candidate.frames))
    ) {
      continue;
    }

    parked.add(candidate.path);

    for (const problem of crossings(candidate)) {
      problems.push(problem);
    }

    nodes.push({
      step: candidate.step,
      path: candidate.path,
      park,
      frames: candidate.frames,
      loop: candidate.loop,
      claims: Option.firstSomeOf(
        [...candidate.bound.values()].map((block) =>
          Option.flatMap(block, (name) => claimsOf(library, name)),
        ),
      ),
    });
  }

  for (const { path, step } of parkStepsIn(document.steps, "steps")) {
    if (!parked.has(path) && Option.exists(parkOf(step), (park) => !park.polls)) {
      problems.push({
        path,
        message: `${step.use} parks, and can't wait inside the run, so it must be where a run can take it up: on the document's path or a branch of it, or in a repeat's round that never reads its state after it, in a flow a trigger starts, and with no if`,
      });
    }
  }

  const first = new Map<string, ResumeNode>();

  for (const node of nodes) {
    const earlier = Option.fromUndefinedOr(first.get(node.park.site));

    if (Option.isNone(earlier)) {
      first.set(node.park.site, node);
      continue;
    }

    if (wayOn(earlier.value) !== wayOn(node)) {
      problems.push({
        path: node.path,
        message: `${node.step.id} parks on ${node.park.site}, as ${earlier.value.step.id} does, but goes on differently: a run that takes the phase up couldn't tell which to start at`,
      });
    }
  }

  return { nodes, problems } satisfies Resumes;
};

// The nodes a run that takes a park up starts at, one for each phase.
const resumeNodesOf = (document: FlowDocument, library: Library): ReadonlyArray<ResumeNode> => {
  const seen = new Set<string>();

  return resumesOf(document, library).nodes.filter((node) => {
    if (seen.has(node.park.site)) {
      return false;
    }

    seen.add(node.park.site);

    return true;
  });
};

// What an organism says each error means (ADR 25, decision 2): an atom, a
// molecule and a stage settle none of their errors, so for each one a step can
// raise, the step or a scope around it (a branch, a repeat, a forEach, the
// whole flow) says what it means, the innermost winning. Nothing is left to a
// default: an error none of them says is refused.

// Whether the step runs something there is: a stage, or a block or molecule
// by a name the compile knows.
const known = (library: Library, step: UseStep | StageStep) =>
  isStage(step) || Option.isSome(blockNamed(library, step.use));

// A scope a step's failures are said in, and how a refusal names it.
type FailureScope = { readonly where: string; readonly said: FailureSaid };

// The errors a step can raise, whose meaning its flow says: an atom's or a
// molecule's, as it declares them, and a stage's.
const raisedBy = (library: Library, step: UseStep | StageStep): ReadonlyArray<string> => {
  if (isStage(step)) {
    return STAGE_FAILURES;
  }

  return Option.match(blockNamed(library, step.use), {
    onNone: (): ReadonlyArray<string> => [],
    onSome: (block) => block.raises,
  });
};

// What the scopes and the step itself say of the errors it raises.
const saidAt = (
  scopes: ReadonlyArray<FailureScope>,
  step: UseStep | StageStep,
  raised: ReadonlyArray<string>,
): FailureSaid =>
  Record.filter(
    Arr.reduce(
      [...scopes.map((scope) => scope.said), step.failure ?? {}],
      Record.empty<string, Schema.Json>(),
      (outer, inner) => Record.union(outer, inner, (_, said) => said),
    ),
    (_, tag) => raised.includes(tag),
  );

const checkSaid = (checking: Checking, said: FailureSaid, at: string) => {
  for (const [tag, disposition] of Object.entries(said)) {
    if (!(Predicate.isString(disposition) && DISPOSITIONS.includes(disposition))) {
      say(checking, `${at}.${tag}`, `must be ${DISPOSITIONS_SAID}`);
    }
  }
};

const stepName = (step: UseStep | StageStep) => {
  if (isStage(step)) {
    return step.stage;
  }

  return step.use;
};

const theyMean = (names: ReadonlyArray<string>) =>
  Option.getOrElse(
    Option.liftPredicate("that means", () => names.length === 1),
    () => "they mean",
  );

const checkStepFailures = (
  checking: Checking,
  step: UseStep | StageStep,
  scopes: ReadonlyArray<FailureScope>,
  at: string,
) => {
  checkSaid(checking, step.failure ?? {}, `${at}.failure`);

  const raised = raisedBy(checking.library, step);
  const name = stepName(step);

  for (const tag of Object.keys(step.failure ?? {}).filter(
    (each) => known(checking.library, step) && !raised.includes(each),
  )) {
    say(
      checking,
      `${at}.failure.${tag}`,
      `${name} can't raise ${tag}: it raises ${listed(raised, "nothing")}`,
    );
  }

  const said = saidAt(scopes, step, raised);
  const where = oneOf(["on this step", ...scopes.toReversed().map((scope) => scope.where)]);

  const unsaid = raised.filter((each) => !(each in said));

  if (unsaid.length > 0) {
    say(
      checking,
      at,
      `${name} can raise ${allOf(unsaid)}, and nothing says what ${theyMean(unsaid)}: give ${unsaid.map((tag) => `failure.${tag}`).join(", ")} as ${DISPOSITIONS_SAID} ${where}`,
    );
  }
};

type FailuresWalk = (
  steps: ReadonlyArray<Step>,
  path: string,
  scopes: ReadonlyArray<FailureScope>,
) => void;

// The errors any step in the steps can raise, deep in their scopes too.
const raisedWithin = (library: Library, steps: ReadonlyArray<Step>): ReadonlyArray<string> => [
  ...new Set(
    steps.flatMap((step): ReadonlyArray<string> => {
      if (isUse(step) || isStage(step)) {
        return [
          ...raisedBy(library, step),
          ...Object.values(step.on ?? {}).flatMap((branch) => raisedWithin(library, branch.steps)),
        ];
      }

      return raisedWithin(library, inside(step));
    }),
  ),
];

// Every error a document could name: what any block, molecule or stage raises.
const errorNames = (library: Library) => [
  ...new Set([
    ...STAGE_FAILURES,
    ...[...Object.keys(catalogue), ...Object.keys(library)].flatMap((name) =>
      Option.match(blockNamed(library, name), {
        onNone: (): ReadonlyArray<string> => [],
        onSome: (block) => block.raises,
      }),
    ),
  ]),
];

// A scope's table names only errors a step in it can raise: one it can't is
// stale, or misspelled.
const checkScopeSaid = (
  checking: Checking,
  said: FailureSaid,
  steps: ReadonlyArray<Step>,
  at: string,
) => {
  checkSaid(checking, said, at);

  const raised = raisedWithin(checking.library, steps);
  const errors = errorNames(checking.library);

  for (const tag of Object.keys(said).filter((each) => !raised.includes(each))) {
    say(
      checking,
      `${at}.${tag}`,
      Option.match(
        Option.liftPredicate(tag, (each) => errors.includes(each)),
        {
          onNone: () =>
            `no error is named ${tag}; ${pointing(tag, errors, "chernabog recipes blocks lists what each block raises")}`,
          onSome: () =>
            `nothing here can raise ${tag}: its steps raise ${listed(raised, "nothing")}`,
        },
      ),
    );
  }
};

const checkScopeFailures = (
  checking: Checking,
  walk: FailuresWalk,
  step: Step,
  scopes: ReadonlyArray<FailureScope>,
  at: string,
) => {
  if (isRepeat(step)) {
    checkScopeSaid(checking, step.failure ?? {}, step.repeat.steps, `${at}.failure`);
    walk(step.repeat.steps, `${at}.repeat.steps`, [
      ...scopes,
      { where: `on the repeat ${step.id}`, said: step.failure ?? {} },
    ]);

    // Its routes run after it, outside its scope.
    for (const [exit, branch] of branchesOf(step)) {
      checkScopeSaid(checking, branch.failure ?? {}, branch.steps, `${at}.on.${exit}.failure`);
      walk(branch.steps, `${at}.on.${exit}.steps`, [
        ...scopes,
        { where: `on ${step.id}'s ${exit} exit`, said: branch.failure ?? {} },
      ]);
    }
  }

  if (isForEach(step)) {
    checkScopeSaid(checking, step.failure ?? {}, step.steps, `${at}.failure`);
    walk(step.steps, `${at}.steps`, [
      ...scopes,
      { where: `on the forEach ${step.id}`, said: step.failure ?? {} },
    ]);
  }
};

const checkFailures =
  (checking: Checking): FailuresWalk =>
  (steps, path, scopes) => {
    for (const [index, step] of steps.entries()) {
      const at = `${path}[${index}]`;

      if (isUse(step) || isStage(step)) {
        checkStepFailures(checking, step, scopes, at);

        for (const [outcome, branch] of Object.entries(step.on ?? {})) {
          checkScopeSaid(
            checking,
            branch.failure ?? {},
            branch.steps,
            `${at}.on.${outcome}.failure`,
          );
          checkFailures(checking)(branch.steps, `${at}.on.${outcome}.steps`, [
            ...scopes,
            { where: `on ${step.id}'s ${outcome} branch`, said: branch.failure ?? {} },
          ]);
        }
      }

      checkScopeFailures(checking, checkFailures(checking), step, scopes, at);
    }
  };

const flowScope = (document: FlowDocument): FailureScope => ({
  where: "at the top of the flow",
  said: document.failure ?? {},
});

// Each step with what its flow's scopes say of the errors it raises, as its
// own failure: what the generated code settles it by.
const sayFailures = (
  library: Library,
  steps: ReadonlyArray<Step>,
  scopes: ReadonlyArray<FailureScope>,
): ReadonlyArray<Step> =>
  steps.map((step): Step => {
    // A park's expired steps say what errors mean in the park's scopes.
    if (isPark(step)) {
      return { ...step, expired: sayFailures(library, step.expired, scopes) };
    }

    if (isUse(step) || isStage(step)) {
      const failure = saidAt(scopes, step, raisedBy(library, step));

      return {
        ...step,
        ...Option.match(Option.fromUndefinedOr(failure), {
          onNone: () => ({}),
          onSome: (said) => ({ failure: said }),
        }),
        ...Option.match(Option.fromUndefinedOr(step.on), {
          onNone: () => ({}),
          onSome: (on) => ({
            on: Record.map(on, (branch, outcome) => ({
              ...branch,
              steps: sayFailures(library, branch.steps, [
                ...scopes,
                { where: `${step.id}.${outcome}`, said: branch.failure ?? {} },
              ]),
            })),
          }),
        }),
      };
    }

    if (isRepeat(step)) {
      return {
        ...step,
        repeat: {
          ...step.repeat,
          steps: sayFailures(library, step.repeat.steps, [
            ...scopes,
            { where: step.id, said: step.failure ?? {} },
          ]),
        },
        ...Option.match(Option.fromUndefinedOr(step.on), {
          onNone: () => ({}),
          onSome: (on) => ({
            on: Record.map(on, (branch, exit) => ({
              ...branch,
              steps: sayFailures(library, branch.steps, [
                ...scopes,
                { where: `${step.id}.${exit}`, said: branch.failure ?? {} },
              ]),
            })),
          }),
        }),
      };
    }

    if (isForEach(step)) {
      return {
        ...step,
        steps: sayFailures(library, step.steps, [
          ...scopes,
          { where: step.id, said: step.failure ?? {} },
        ]),
      };
    }

    return step;
  });

// The document with each step's failure as its scopes add up to at the step.
export const withFailuresSaid = (document: FlowDocument, library: Library): FlowDocument => ({
  ...document,
  steps: sayFailures(library, document.steps, [flowScope(document)]),
});

const MOLECULE_SAYS_NOTHING =
  "a molecule says nothing of what an error means: its errors pass through it, and its organism says";

// A molecule passes its blocks' errors through, typed, for its organism to
// say what each means: it says nothing of them, and uses only blocks that
// leave theirs to it. A stage is the repo's own, which a molecule, shared
// between repos, can't run.
const checkMoleculeFailures = (checking: Checking, step: Step, at: string) => {
  if (isStage(step)) {
    say(checking, `${at}.stage`, "a molecule can't run a stage: a stage is the repo's own");

    return;
  }

  if (!isUse(step)) {
    return;
  }

  if ("failure" in step) {
    say(checking, `${at}.failure`, MOLECULE_SAYS_NOTHING);
  }

  for (const [outcome, branch] of Object.entries(step.on ?? {})) {
    if ("failure" in branch) {
      say(checking, `${at}.on.${outcome}.failure`, MOLECULE_SAYS_NOTHING);
    }
  }
};

// The subjects whose items a park's source can offer again: those that say
// how a record's item is work again (subjects' `parked`).
const PARKING_SUBJECTS: ReadonlyArray<string> = parkingSubjects;

// Where a step sits: each sequence around it, outermost first, with the
// index of the step that leads in, what kind of sequence it is, and what it
// binds on the way in. The last is the step's own sequence, at its index.
type Level = {
  readonly steps: ReadonlyArray<Step>;
  readonly path: string;
  readonly index: number;
  readonly kind: "top" | "branch" | "round" | "route" | "lane" | "expired";
  readonly binds: ReadonlyArray<string>;
};

type Located = {
  readonly step: Step;
  readonly path: string;
  readonly levels: ReadonlyArray<Level>;
};

const asOf = (branch: Branch) => Option.toArray(Option.fromUndefinedOr(branch.as));

// Every step, deep in branches, rounds, routes, lanes and expired steps, with
// where it sits.
const locate = (
  steps: ReadonlyArray<Step>,
  path: string,
  kind: Level["kind"],
  binds: ReadonlyArray<string>,
  outer: ReadonlyArray<Level>,
): ReadonlyArray<Located> =>
  steps.flatMap((step, index) => {
    const at = `${path}[${index}]`;
    const levels = [...outer, { steps, path, index, kind, binds }];

    const deeper = (): ReadonlyArray<Located> => {
      if (isRepeat(step)) {
        return [
          ...locate(step.repeat.steps, `${at}.repeat.steps`, "round", ["round", "state"], levels),
          ...branchesOf(step).flatMap(([exit, branch]) =>
            locate(branch.steps, `${at}.on.${exit}.steps`, "route", asOf(branch), levels),
          ),
        ];
      }

      if (isForEach(step)) {
        return locate(step.steps, `${at}.steps`, "lane", [step.as], levels);
      }

      if (isPark(step)) {
        return locate(step.expired, `${at}.expired`, "expired", [], levels);
      }

      if (isCall(step)) {
        return branchesOf(step).flatMap(([outcome, branch]) =>
          locate(branch.steps, `${at}.on.${outcome}.steps`, "branch", asOf(branch), levels),
        );
      }

      return [];
    };

    return [{ step, path: at, levels }, ...deeper()];
  });

// The names bound on the way to where `levels` lead, and those bound outside
// the innermost round among them, which a later round still has.
const boundOnTheWay = (levels: ReadonlyArray<Level>) => {
  const all = new Set<string>();
  const outside = new Set<string>();
  const lastRound = levels.findLastIndex((level) => level.kind === "round");

  for (const [depth, level] of levels.entries()) {
    const names = [
      ...level.binds,
      ...level.steps.slice(0, level.index).flatMap((step) => [...idOf(step)]),
    ];

    for (const name of names) {
      all.add(name);

      // A later round binds its round again; its state is the last next's.
      if (depth < lastRound || (depth === lastRound && name === "state")) {
        outside.add(name);
      }
    }
  }

  return { all, outside };
};

// Whether a reference reads only what the park carries: a carried path, or
// a field of one.
const carriedBy = (carry: ReadonlyArray<string>, reference: string) =>
  carry.some((carried) => reference === carried || reference.startsWith(`${carried}.`));

// The references a run that takes a park up at `resume` makes from there on,
// each with the names from before the resume node it may not read uncarried:
// the resume node's own sequence from it, the rest of each sequence around
// it, and for a round, the later rounds and the repeat's routes.
const readsFrom = (resume: Located) => {
  const before = boundOnTheWay(resume.levels);
  const reads: Array<{ readonly reference: string; readonly before: ReadonlySet<string> }> = [];

  const note = (steps: ReadonlyArray<Step>, names: ReadonlySet<string>) => {
    for (const reference of referencesIn(steps)) {
      reads.push({ reference, before: names });
    }
  };

  for (const [depth, level] of resume.levels.entries()) {
    // The resume node's own sequence from it; any around it, after the step
    // that leads in.
    const from = Option.getOrElse(
      Option.liftPredicate(level.index, () => depth === resume.levels.length - 1),
      () => level.index + 1,
    );

    note(level.steps.slice(from), before.all);

    if (level.kind === "round") {
      note(level.steps, before.outside);
    }
  }

  // A repeat's routes run after its rounds, whose names they don't have.
  for (const level of resume.levels.slice(0, -1)) {
    const owner = level.steps[level.index];

    if (Predicate.isNotUndefined(owner) && isRepeat(owner)) {
      note(
        branchesOf(owner).flatMap(([, branch]) => branch.steps),
        before.outside,
      );
    }
  }

  return reads;
};

// The longest phase a park may record: its expired phase adds eight
// characters, and a phase is at most 64.
const PARK_PHASE_MOST = 56;

// A park's phase is the item's like any a block records (checkRecordedPhase):
// the subject's item's kind's, no slip away from one of the SDK's, and no
// block's park's (Phases.PARKS), whose source would offer the item as its
// own. Its expired phase too.
const checkParkPhase = (
  checking: Checking,
  document: FlowDocument,
  step: ParkStep,
  path: string,
) => {
  if (step.park.length > PARK_PHASE_MOST) {
    say(
      checking,
      `${path}.park`,
      `must be at most ${PARK_PHASE_MOST} characters, so its expired phase fits a record`,
    );
  }

  for (const item of Option.toArray(Record.get(subjectItems, document.subject))) {
    for (const phase of [step.park, expiredPhase(step.park)]) {
      for (const wrong of Option.toArray(wrongPhaseOn(item, phase))) {
        say(checking, `${path}.park`, wrong);
      }

      for (const site of PARKS.filter((each) => each.item === item && each.phase === phase)) {
        say(
          checking,
          `${path}.park`,
          `${phase} is where ${site.site} parks, whose source would offer the item as its own: name a phase of the park's own`,
        );
      }
    }
  }
};

// A run that takes a park up passes every step before its resume node,
// restoring what each gave, and a forEach's lanes restore nothing: they would
// all run again. So no forEach comes before the resume node on its way.
const checkPassedLanes = (checking: Checking, resume: Located, step: ParkStep, path: string) => {
  for (const level of resume.levels) {
    for (const [index, passed] of level.steps.slice(0, level.index).entries()) {
      if (isForEach(passed)) {
        say(
          checking,
          `${path}.resume`,
          `a run that takes ${step.park} up passes ${level.path}[${index}], whose lanes would all run again: start it after them, or wait inside the run`,
        );
      }
    }
  }
};

// The resume node of a park at `path`, whose sequences are `levels`.
const checkResume = (
  checking: Checking,
  located: ReadonlyArray<Located>,
  levels: ReadonlyArray<Level>,
  step: ParkStep,
  path: string,
) => {
  const resume = Arr.findFirst(
    located,
    (each) =>
      (isCall(each.step) || isRepeat(each.step)) &&
      "id" in each.step &&
      each.step.id === step.resume,
  );

  if (Option.isNone(resume)) {
    say(checking, `${path}.resume`, `no step of the flow is named ${step.resume}`);

    return;
  }

  const at = resume.value;
  const own = at.levels.at(-1);

  if (
    Predicate.isUndefined(own) ||
    !levels.some((level) => level.path === own.path) ||
    at.levels.some((level) => level.kind === "lane" || level.kind === "expired")
  ) {
    say(
      checking,
      `${path}.resume`,
      `a run that takes ${step.park} up can't start at ${step.resume}: name a step in the park's own sequence, one around it, or its repeat's round`,
    );

    return;
  }

  if (at.levels.filter((level) => level.kind === "round").length > 1) {
    say(
      checking,
      `${path}.resume`,
      `${step.resume} is in a repeat within a repeat, where a run can't be taken up`,
    );

    return;
  }

  // A run that takes the park up goes from its resume node on to the park
  // again: the node comes before it, or holds it.
  const leadsIn = levels.find((level) => level.path === own.path);

  if (Predicate.isNotUndefined(leadsIn) && own.index > leadsIn.index) {
    say(
      checking,
      `${path}.resume`,
      `${step.resume} comes after the step that leads to ${step.park}: a run that takes it up starts at or before it`,
    );

    return;
  }

  checkPassedLanes(checking, at, step, path);

  if (at.levels.some((level) => level.kind === "round") && !step.carry.includes("round")) {
    say(
      checking,
      `${path}.carry`,
      `${step.resume} is in a repeat's round, so the park carries round, which the run that takes it up goes on in`,
    );
  }

  const said = new Set<string>();

  for (const { before, reference } of readsFrom(at)) {
    if (
      rootOf(reference) !== "trigger" &&
      before.has(rootOf(reference)) &&
      !carriedBy(step.carry, reference) &&
      !said.has(reference)
    ) {
      said.add(reference);
      say(
        checking,
        path,
        `${step.resume} and the steps after it read ${reference}, from before it, and a run that takes up ${step.park} starts at ${step.resume} without it: carry it, or read it again after ${step.resume}`,
      );
    }
  }
};

// What a park carries and reads, against where a run takes it up (ADR 25,
// decision 11): its resume node is a step of the organism in the park's own
// sequence, one around it, or its repeat's round, never in a lane, a repeat
// within a repeat, or a flow a person starts; what is read from there on of
// what came before it is carried; `until` reads only what is carried, and
// `expired` only that and the trigger; and each park has a phase of its own.
const checkParks = (checking: Checking, document: FlowDocument) => {
  const located = locate(document.steps, "steps", "top", ["trigger"], []);

  const parks = located.filter((each): each is Located & { readonly step: ParkStep } =>
    isPark(each.step),
  );

  const byPhase = new Map<string, ParkStep>();

  for (const { levels, path, step } of parks) {
    if (document.start === true) {
      say(checking, path, "a flow a person starts can't park: no trigger offers its item again");
    }

    if (!PARKING_SUBJECTS.includes(document.subject)) {
      say(
        checking,
        path,
        `a flow on ${document.subject} can't park yet: only a flow on ${PARKING_SUBJECTS.join(" or ")}`,
      );
    }

    if (levels.some((level) => level.kind === "expired")) {
      say(checking, path, "a park's expired steps end the run; they can't park again");
    }

    // A run that takes it up goes on in the round it parked in, which the
    // record keeps for one repeat alone.
    if (levels.filter((level) => level.kind === "round").length > 1) {
      say(checking, path, "a park in a repeat within a repeat can't be taken up in its round");
    }

    if (byPhase.has(step.park)) {
      say(
        checking,
        `${path}.park`,
        `another park records ${step.park}: the phase alone says where a run that takes it up starts, so name one phase for each park`,
      );
    }

    byPhase.set(step.park, step);

    const before = boundOnTheWay(levels).all;

    const uncarried = (reference: string) =>
      rootOf(reference) !== "trigger" &&
      before.has(rootOf(reference)) &&
      !carriedBy(step.carry, reference);

    for (const [input, wired] of Object.entries(step.until.in ?? {})) {
      if (Predicate.isString(wired) && uncarried(wired)) {
        say(
          checking,
          `${path}.until.in.${input}`,
          `until reads ${wired}, and its item's source asks it with only the trigger and what ${step.park} carries: carry it`,
        );
      }
    }

    for (const reference of new Set(referencesIn(step.expired).filter(uncarried))) {
      say(
        checking,
        `${path}.expired`,
        `a run past within reads ${reference}, and has only the trigger and what ${step.park} carries: carry it`,
      );
    }

    checkParkPhase(checking, document, step, path);
    checkResume(checking, located, levels, step, path);
  }
};

export const check = (
  document: FlowDocument,
  stages: ReadonlyArray<string> = [],
  library: Library = NO_MOLECULES,
): ReadonlyArray<Problem> => {
  const subject = Record.get(subjectsByName, document.subject);

  if (Option.isNone(subject)) {
    return [{ path: "subject", message: `must be one of ${Object.keys(subjects).join(", ")}` }];
  }

  const checking: Checking = {
    problems: [],
    subject: document.subject,
    fields: subject.value.fields,
    stages,
    molecule: false,
    library,
  };

  if (!FLOW_NAME.test(document.flow)) {
    say(checking, "flow", "must be a flow name");
  }

  checkTrigger(checking, document);
  checkSteps(checking)(document.steps, "steps", new Set(["trigger"]), new Map(), {
    inLoop: false,
    inLane: false,
  });
  checkFailureContext(checking, document, subject.value.failureContext);
  checkSaid(checking, document.failure ?? {}, "failure");
  checkScopeSaid(checking, document.failure ?? {}, document.steps, "failure");
  checkFailures(checking)(document.steps, "steps", [flowScope(document)]);
  checkOrder(checking, document);
  checkParks(checking, document);

  // Parks compared by what their steps' scopes say too, as a run settles them.
  for (const problem of resumesOf(withFailuresSaid(document, checking.library), checking.library)
    .problems) {
    checking.problems.push(problem);
  }

  return checking.problems;
};

// What is wrong with a molecule's steps, whose input is
// `inputs`. A molecule composes blocks and other molecules, and returns; it
// never ends a run, parks, or loops (for now), which are its caller's.
export const checkMolecule = (
  steps: ReadonlyArray<Step>,
  inputs: ReadonlyArray<string>,
  library: Library,
): ReadonlyArray<Problem> => {
  const checking: Checking = {
    problems: [],
    subject: "molecule",
    fields: inputs,
    stages: [],
    molecule: true,
    library,
  };

  checkSteps(checking)(steps, "steps", new Set(["input"]), new Map(), {
    inLoop: false,
    inLane: false,
  });

  const walk = (inner: ReadonlyArray<Step>, path: string): void => {
    for (const [index, step] of inner.entries()) {
      const at = `${path}[${index}]`;

      if (isRepeat(step) || isForEach(step) || isNext(step)) {
        say(checking, at, "a molecule doesn't loop yet: the organism's repeat does");
      }

      // A park ends the run, which is the organism's to decide: a block that
      // parks, or waits for the flow's trigger to wake it.
      const parks = (use: UseStep) =>
        Option.isSome(parkOf(use)) ||
        Option.exists(blockNamed(library, use.use), (block) => "wakes" in block.contributes);

      if (isUse(step) && parks(step)) {
        say(checking, `${at}.use`, `${step.use} parks, and only an organism parks`);
      }

      checkMoleculeFailures(checking, step, at);

      if (isUse(step) || isStage(step)) {
        for (const [outcome, branch] of Object.entries(step.on ?? {})) {
          walk(branch.steps, `${at}.on.${outcome}.steps`);
        }
      }
    }
  };

  walk(steps, "steps");

  if (!Option.exists(Option.fromUndefinedOr(steps.at(-1)), isReturn)) {
    say(checking, "steps", "a molecule's last step returns, so every way out says its outcome");
  }

  return checking.problems;
};

// The blocks and molecules the steps use, by name.
export const usesOf = (steps: ReadonlyArray<Step>) => [...new Set(usedIn(steps))];

// How a document is written, for someone with nothing else to go on.
const FORMAT = `A flow document is YAML at .chernabog/documents/<flow>.yaml. chernabog recipes compile <flow> checks it and writes its flow file.

flow: quick-fix                  # the file's name
subject: issue                   # one of the subjects below: what a run works on
gate: usage                      # optional: hold runs while the agent's usage is low
concurrency: 1                   # optional
trigger:                         # the sources below: where its work comes from
  - use: issues.queued
    with: { labels: [eligible] }
# start: true                    # in place of trigger: a person starts each run, with chernabog start <issue>
failureContext:                  # optional, when the subject keeps one: what a failure can tell a person
  pr: [opened.number]            # the outputs that set it
failure: { NeedsHuman: person, Skip: skip, StepFailed: person }   # what each error the steps raise means
steps:
  - id: claim                    # your name for the step; later steps name it
    use: issue.claim             # a block below
    in: { issue: trigger.issue, queued: trigger.queued }   # inputs wired to earlier outputs
    with: { adopt: false }       # inputs that are fixed values; the listing says which
  - id: worktree
    use: worktree.prepare
    in: { branch: claim.branch, base: claim.base }
  - id: agent
    use: agent.implement
    in: { issue: trigger.issue, worktree: worktree, base: claim.base }
    failure: { NotFound: skip }  # what an error means here, beside the flow's
    on:                          # outcomes the block lists; "must route" ones are required
      needs-clarification:
        as: questions            # optional: names what the outcome binds
        steps:
          - id: asked
            use: issue.askClarification
            in: { issue: trigger.issue, outcome: questions, queued: trigger.queued }
          - end: needs-human     # stops, waiting on a person
            reason: asked
  - end: done                    # optional at the very end
    summary: agent.outcome.summary

A reference under in, summary or reason is a step's id, for its whole output, or step.field for one field of it, or trigger.<field>. A step's output is available to the steps after it, and an outcome's steps can use what the steps before them gave. After a branch's steps, a run goes on to the next step unless they end.

A block suits only the subjects its listing says, after suits; a document may use only those that suit its subject, and chernabog recipes blocks --subject <subject> lists only them and the sources for it.

A flow says what each error a step raises means, by its listing's raises: person tells a person and stops, told stops without telling anyone (say it of PersonTold, which a block raises once it told a person itself; NeedsHuman means nobody has been told), skip ends with nothing to do, fail ends failed. Say it as failure: { <error>: <one of those> } on the step, or on a scope of steps around it: a branch under on, a repeat, a forEach, or the whole flow at its top. The innermost that names an error wins, and an error nothing says is refused.

A compiled flow runs once the flow file is on the default branch and a persona's flows in machine config list it.

A flow a person starts says start: true and has no trigger: nothing finds its work on a schedule, and it runs only when a person names an issue, with chernabog start <issue>, whatever its labels. Only a subject whose listing says start can be started. Each run is the person's, and a block that waits for a trigger to wake it can't be used.

Add if: <step.field>, a boolean output, to run a step only sometimes. Its output is then optional, and { id: x, first: [maybeRan, standIn] } gives the first that ran.

A block whose listing says parks ends the run while it waits, and a later run takes the wait up there, from what the item's record says and GitHub: a step after it may read only the trigger, that block's output and the steps after it, never a step's from before it.

{ id: rounds, repeat: { state: { <name>: <a loop state> }, steps: [...] } } loops: its steps have round and state.<name>, and { next: { <name>: <reference> } } starts the next round with that state changed. Some way must end or leave the loop, and every way round must wait or change something, and pass a block whose listing says limits rounds, with its round wired to round (rounds.within, with: { most: 5 }). { exit: <name>, with: { <field>: <reference> } } leaves the repeat, and the repeat's on: { <name>: { as: <name>, steps: [...] } } routes it, after the loop, with no round; an exit it doesn't route goes on past it.

{ park: <phase>, until: { use: <an atom such as ci.settled>, in: { <input>: <carried reference> } }, within: 1 day, carry: [<reference>, ...], resume: <step id>, expired: [...] } ends the run, in an organism, recording <phase> on its item, with the flow and the park and what it carries (ids and scalars, never a worktree). The flow's trigger offers the item again once until says it settled, and a run takes the claim again and starts at resume, a step at or before the one leading to the park in its sequence, one around it, or its repeat's round (carry round then), with no forEach before it, and only what was carried of the steps before it: compile names any read from there on of something not carried. Past within from the first park on the phase, the run records <phase>-expired and runs expired instead, which must end. One park per phase, a phase of its own that no block parks on; never in a repeat within a repeat; only a flow on an issue parks yet.

{ id: x, forEach: <list>, as: item, scope: <a lane scope>, atOnce: <number output>, steps: [...] } runs its steps once per item, beside each other; blocks there wire lane.

A step of the repo's own, for work no block covers, runs from .chernabog/stages/ with stage: in place of use:
  - id: found
    stage: find-work             # .chernabog/stages/find-work.ts, which default-exports defineStage
    in: { issue: trigger.issue } # wired, as a block's inputs are; fixed values go under with
    failure: { Skip: skip, StepFailed: person }
Only an Effect stage can run here: its input and output schemas type its wires both ways, as a block's types do. A shell stage has no types; wrap it in an Effect stage. A stage raises Skip (it exited 78) and StepFailed (any other failure), which the step or a scope around it says the meaning of, as a block's errors. A stage comes to no outcomes; branch on a boolean output of it with if on a later step. In a repeat, in: { round: round } names its step each round; beside others, in: { lane: <item>.lane } names it each lane; neither goes into its input.`;

// A stage as `describe` lists it: its name, and the schemas of its input and
// output, as its module's defineStage gives them.
export type StageDefinition = {
  readonly name: string;
  readonly input: Schema.Top;
  readonly output: Schema.Top;
};

const optionalMark = (ast: SchemaAST.AST) =>
  Option.getOrElse(
    Option.liftPredicate("?", () => SchemaAST.isOptional(ast)),
    () => "",
  );

// A word for what a value is, from its schema: what a document wires to it.
const kindOf = (ast: SchemaAST.AST): string =>
  Match.value(ast).pipe(
    Match.tag("Objects", (objects) => {
      const fields = objects.propertySignatures.map(
        (property) =>
          `${String(property.name)}${optionalMark(property.type)}: ${kindOf(property.type)}`,
      );

      return `{ ${fields.join(", ")} }`;
    }),
    Match.tag("Arrays", (arrays) => {
      const rest = arrays.rest.map(kindOf);

      if (arrays.elements.length === 0 && rest.length === 1) {
        return `Array<${rest.join("")}>`;
      }

      return `[${[...arrays.elements.map(kindOf), ...rest.map((each) => `...${each}[]`)].join(", ")}]`;
    }),
    Match.tag("Union", (union) => union.types.map(kindOf).join(" | ")),
    Match.tag("Literal", (literal) => printJson(String(literal.literal))),
    Match.tag("Suspend", (suspended) => kindOf(suspended.thunk())),
    Match.tag("Declaration", (declaration) => {
      const name = Option.getOrElse(
        Option.filter(Option.fromNullishOr(declaration.annotations?.expected), Predicate.isString),
        () => "a value",
      );

      if (declaration.typeParameters.length === 0) {
        return name;
      }

      return `${name}<${declaration.typeParameters.map(kindOf).join(", ")}>`;
    }),
    Match.orElse((other) => other._tag.toLowerCase()),
  );

const fieldsOf = (ast: SchemaAST.AST) =>
  Option.map(Option.liftPredicate(ast, SchemaAST.isObjects), (objects) =>
    objects.propertySignatures.map((property) => ({
      name: String(property.name),
      optional: SchemaAST.isOptional(property.type),
      kind: kindOf(property.type),
    })),
  );

const describeStage = (stage: StageDefinition) => {
  const output = SchemaAST.toType(stage.output.ast);

  const inputs = Option.getOrElse(fieldsOf(SchemaAST.toType(stage.input.ast)), () => []).map(
    (field) => ({
      name: field.name,
      required: !field.optional,
      under: "in or with",
      kind: field.kind,
    }),
  );

  const gives: Schema.Json = Option.match(fieldsOf(output), {
    onNone: () => kindOf(output),
    onSome: (fields) => Object.fromEntries(fields.map((field) => [field.name, field.kind])),
  });

  return { name: stage.name, inputs, gives, failures: STAGE_FAILURES };
};

// A declared event as a listing gives it.
const eventJson = (waking: WakingEvent): Schema.Json => ({
  ...waking,
  types: [...waking.types],
  item: { ...waking.item },
});

// Everything a document can use, for an agent or a person composing one, with
// the repo's Effect stages when given them.
export const describe = (stages: ReadonlyArray<StageDefinition> = []): Schema.Json => ({
  format: FORMAT,
  subjects: Object.entries(subjects).map(([name, subject]) => ({
    name,
    // Whether a person can start a flow on it, with start: true.
    start: Option.isSome(startOf(name)),
    trigger: [...subject.fields],
    failureContext: [...subject.failureContext],
  })),
  sources: Object.entries(sourceDescriptions).map(([name, source]) => ({
    name,
    about: source.about,
    with: source.with,
    // The subject of the work it finds.
    // And the phases whose items it finds, and those it moves an item to
    // from what GitHub says.
    ...Option.match(Record.get(sourcesByName, name), {
      onNone: () => ({}),
      onSome: (found) => ({
        subject: found.subject,
        reads: found.reads.map((reading) => ({ item: reading.item, phases: [...reading.phases] })),
        reconciles: found.reconciles.map((reconciled) => ({
          item: reconciled.item,
          from: [...reconciled.from],
          to: reconciled.to,
        })),
        // The GitHub events that can change what it finds.
        events: found.events.map(eventJson),
      }),
    }),
  })),
  loopStates: Object.keys(loopStates),
  laneScopes: Object.keys(laneScopes),
  blocks: Object.values(blocksByName).map((block) => ({
    name: block.name,
    about: block.about,
    // The subjects a flow using it can be on.
    subjects: [...Option.getOrElse(Record.get(blockSubjects, block.name), () => [])],
    inputs: Object.entries(block.inputs).map(([name, need]) => ({
      name,
      required: need === "required",
      under: Option.getOrElse(
        Option.orElse(
          Option.liftPredicate("with" as const, () => block.fixed.includes(name)),
          () => Option.liftPredicate("in or with" as const, () => block.either.includes(name)),
        ),
        () => "in" as const,
      ),
      kind: block.inputKinds[name] ?? "",
    })),
    gives: block.outputKinds,
    outcomes: Object.keys(block.outcomes).map((name) => ({
      name,
      mustRoute: block.mustRoute.some((routed) => routed === name),
      binds: block.outcomeKinds[name] ?? "",
    })),
    raises: [...block.raises],
    before: [...block.before],
    needs: [...block.needs],
    opens: [...block.opens, ...Object.values(block.opensOn).flat()],
    closes: [...block.closes],
    waits: block.waits,
    // For a round limit, the input a repeat's round is wired to, which bounds
    // the repeat when every way to its next passes it (ADR 25, decision 12).
    ...Option.match(block.boundsRounds, {
      onNone: () => ({}),
      onSome: (input) => ({ boundsRounds: input }),
    }),
    // The item it claims, for a block that claims its run's item, which a run
    // that takes a park up after it claims again.
    ...Option.match(block.claims, {
      onNone: () => ({}),
      onSome: (claims) => ({ claims: { item: claims.item, keepOn: [...claims.keepOn] } }),
    }),
    // The phases it may record, and the input naming one it records as its
    // document says; and the phases its wakes find parked runs by.
    records: block.records.map((recorded) => ({ ...recorded })),
    // The phase it parks on, for a block that parks (Phases.PARKS): a run
    // that takes the item up starts at it.
    ...Option.match(
      Option.flatMap(Record.get(parkSites, block.name), (found) => found),
      {
        onNone: () => ({}),
        onSome: (park) => ({ parks: park.site }),
      },
    ),
    ...Option.match(block.recordsInput, {
      onNone: () => ({}),
      onSome: (input) => ({ recordsInput: input }),
    }),
    wakeReads: (block.contributes.wakeReads ?? []).map((reading) => ({
      item: reading.item,
      phases: [...reading.phases],
    })),
    // The GitHub events that settle the wait its wakes look for.
    wakeEvents: (block.contributes.wakeEvents ?? []).map(eventJson),
  })),
  stages: stages.map(describeStage),
});

const emitObject = (entries: ReadonlyArray<readonly [string, string]>) =>
  `{ ${entries.map(([key, code]) => `${printJson(key)}: ${code}`).join(", ")} }`;

// The parks whose runs pass a place: those taken up at a node past it, and
// those taken up expired at a park past it.
type Phased = { readonly resume: ReadonlyArray<string>; readonly expired: ReadonlyArray<string> };

// How a run that takes an organism's park up goes through the steps before
// where it starts (ADR 25, decision 11): one body of code serves every run.
// A step it passes doesn't run, and stands for what the park carried of it;
// a branch or route on its way is taken without reading the outcome; a
// repeat it starts in goes on in the round and state it carried; and at its
// resume node it runs on as any run. A run past its park's within passes
// every step to the park itself, which runs its expired steps there.
type Passing = {
  // By a step's path: the parks whose runs pass it.
  readonly passed: ReadonlyMap<string, Phased>;
  // By a branch's or route's steps' path: the parks whose runs take it.
  readonly taken: ReadonlyMap<string, Phased>;
  // By a repeat's path: the parks whose runs start in its round.
  readonly rounds: ReadonlyMap<string, Phased>;
  // By a step's path: the parks taken up at it.
  readonly resumes: ReadonlyMap<string, ReadonlyArray<string>>;
};

const NO_PASSING: Passing = {
  passed: new Map(),
  taken: new Map(),
  rounds: new Map(),
  resumes: new Map(),
};

const addPhase = (into: Map<string, Phased>, path: string, phase: string, how: keyof Phased) => {
  const had = into.get(path) ?? { resume: [], expired: [] };
  into.set(path, { ...had, [how]: [...had[how], phase] });
};

// Whether a document claims its item, by a block whose contract says so.
const claimsIn = (steps: ReadonlyArray<Step>, library: Library) =>
  usedIn(steps).some((name) => Option.isSome(claimsOf(library, name)));

// What a document's parks pass, take and start in, where each is taken up.
const passingOf = (document: FlowDocument): Passing => {
  const located = locate(document.steps, "steps", "top", ["trigger"], []);
  const passed = new Map<string, Phased>();
  const taken = new Map<string, Phased>();
  const rounds = new Map<string, Phased>();
  const resumes = new Map<string, ReadonlyArray<string>>();

  const toward = (target: Located, phase: string, how: keyof Phased) => {
    for (const [depth, level] of target.levels.entries()) {
      for (const index of Array.from({ length: level.index }, (_, each) => each)) {
        addPhase(passed, `${level.path}[${index}]`, phase, how);
      }

      const next = target.levels[depth + 1];

      if (Predicate.isUndefined(next)) {
        continue;
      }

      const lead = `${level.path}[${level.index}]`;

      if (next.kind === "round") {
        addPhase(rounds, lead, phase, how);
      } else {
        addPhase(passed, lead, phase, how);
        addPhase(taken, next.path, phase, how);
      }
    }
  };

  for (const park of located) {
    if (!isPark(park.step)) {
      continue;
    }

    const { step } = park;

    toward(park, step.park, "expired");

    for (const resume of located.filter(
      (each) => "id" in each.step && each.step.id === step.resume,
    )) {
      toward(resume, step.park, "resume");
      resumes.set(resume.path, [...(resumes.get(resume.path) ?? []), step.park]);
    }
  }

  return { passed, taken, rounds, resumes };
};

// The code that says whether this run passes a place, as `phased` says.
const passesCode = (phased: Phased) =>
  `($resuming && Resume.passes($taken, ${printJson(phased.resume)}, ${printJson(phased.expired)}))`;

// The name a passed step's test is kept under, so its branches read it once.
const passedName = (id: string) => `${id}$passed`;

// That name, for a step a run that takes a park up may pass.
const passedAt = (passing: Passing, path: string, id: string) =>
  Option.map(Option.fromUndefinedOr(passing.passed.get(path)), () => passedName(id));

// What a passed step stands for: what the park carried of it, with the
// outcome its branches left, when they always leave.
// As the generated code types it: what the step gave, which the steps from
// the resume node read only as much of as was carried (check).
const restoredAs = (id: string, outcome: Option.Option<string>) =>
  Option.match(outcome, {
    onNone: () => `(Resume.restore($taken, ${printJson(id)}) as never)`,
    onSome: (left) =>
      `(Resume.restoreLeaving($taken, ${printJson(id)}, ${printJson(left)}) as never)`,
  });

// A step's value: what it computes, or for a run passing it, what it was.
const passedValue = (
  passed: Option.Option<string>,
  id: string,
  outcome: Option.Option<string>,
  value: string,
) =>
  Option.match(passed, {
    onNone: () => value,
    onSome: (name) => `${name} ? ${restoredAs(id, outcome)} : (${value})`,
  });

// A line a passing run leaves out, such as recording a branch it didn't read.
const unlessPassed = (passed: Option.Option<string>, indent: string, line: string) =>
  Option.match(passed, {
    onNone: () => [`${indent}${line}`],
    onSome: (name) => [`${indent}if (!${name}) {`, `${indent}  ${line}`, `${indent}}`],
  });

type Remembered = { readonly [field: string]: ReadonlyArray<string> };

const emitRemembered = (
  remembered: Remembered,
  name: string,
  indent: string,
  reads: (reference: string) => boolean = () => true,
  passable = false,
) =>
  Object.entries(remembered).flatMap(([field, references]) =>
    references
      .filter((reference) => rootOf(reference) === name && reads(reference))
      // A run that passed the step has only what was carried of it.
      .map(
        (reference) =>
          `${indent}failureContext.${field} = ${Option.getOrElse(
            Option.liftPredicate("Option.fromUndefinedOr", () => passable),
            () => "Option.some",
          )}(${reference});`,
      ),
  );

type ReturnNode = Extract<PlanNode, { readonly kind: "return" }>;

const isReturnNode = (node: PlanNode): node is ReturnNode => node.kind === "return";

// A plan node's branches' steps and its body, which a molecule's own returns
// may be in.
const planChildren = (node: PlanNode): ReadonlyArray<PlanNode> => {
  switch (node.kind) {
    case "use":
    case "stage":
      return node.branches.flatMap((branch) => branch.steps);
    case "repeat":
      return [...node.steps, ...node.branches.flatMap((branch) => branch.steps)];
    case "forEach":
    case "if":
      return node.steps;
    case "end":
    case "next":
    case "exit":
    case "first":
    case "return":
      return [];
    case "park":
      return node.expired;
  }
};

// A plan's nodes, at any depth.
const planNodesIn = (nodes: ReadonlyArray<PlanNode>): ReadonlyArray<PlanNode> =>
  nodes.flatMap((node) => [node, ...planNodesIn(planChildren(node))]);

// The fields a molecule's output has whatever outcome it returned: those
// every one of its returns binds.
const sharedFields = (molecule: Molecule): ReadonlyArray<string> => {
  const returns = planNodesIn(molecule.plan).flatMap((node) =>
    Option.toArray(
      Option.map(Option.liftPredicate(node, isReturnNode), (each) => Object.keys(each.with)),
    ),
  );

  return Option.match(Arr.head(returns), {
    onNone: () => [],
    onSome: (first) => first.filter((field) => returns.every((each) => each.includes(field))),
  });
};

// Whether a reference reads one of those fields: `attempt.outcome`, not
// `attempt.pr` or `attempt` whole.
const readsShared = (shared: ReadonlyArray<string>) => (reference: string) =>
  Option.exists(Option.fromUndefinedOr(reference.split(".")[1]), (field) => shared.includes(field));

// The plan node a step runs at, in the round of the repeat it is in: what a
// generated flow hands PlanNodes, so a run records where in its plan it went.
// `round` is the code for the round, `Option.none()` outside any repeat.
const atNode = (id: string, round: string) => `PlanNodes.at(${printJson(id)}, ${round})`;

// An end records itself at its node, its path, which the plan names it by. In
// a repeat's round, which runs as an Effect of its own, an end done returns
// its summary wrapped, so the code after the repeat ends the run with it.
const emitEnd = (step: EndStep, path: string, round: string, indent: string, inRepeat: boolean) => {
  const reached = `${indent}yield* PlanNodes.ended(${printJson(path)}, ${round});`;

  if (step.end === "needs-human") {
    return [reached, `${indent}return yield* new NeedsHuman({ reason: ${step.reason} });`];
  }

  const summary = step.summary ?? "void 0";

  if (inRepeat) {
    return [reached, `${indent}return { $end: "done" as const, summary: ${summary} };`];
  }

  return [reached, `${indent}return ${summary};`];
};

// An exit leaves its repeat's rounds with its name and what it gives.
const emitExit = (step: ExitStep, indent: string) => [
  `${indent}return { $exit: ${printJson(step.exit)} as const, value: ${emitObject(Object.entries(step.with ?? {}))} };`,
];

// How a passing run reads a branch: the one on its way is taken with what
// the park carried of what it binds, and the rest aren't.
type BranchPassing = {
  readonly passed: Option.Option<string>;
  readonly taken: Option.Option<Phased>;
};

const emitBranch = (
  remembered: Remembered,
  step: UseStep,
  outcome: string,
  branch: Branch,
  round: string,
  indent: string,
  body: ReadonlyArray<string>,
  passing: BranchPassing,
): ReadonlyArray<string> => {
  const taken = `${step.id}_${outcome.replaceAll(/\W/g, "_")}`;
  const outcomes = `catalogue[${printJson(step.use)}].outcomes[${printJson(outcome)}]`;

  const readOutcome = Option.match(Option.fromUndefinedOr(step.if), {
    onNone: () => `${outcomes}(${step.id})`,
    onSome: () => `Option.flatMap(${step.id}, ${outcomes})`,
  });

  const unlessPassing = Option.match(passing.passed, {
    onNone: () => readOutcome,
    onSome: (name) => `${name} ? Option.none() : ${readOutcome}`,
  });

  const reading = Option.match(passing.taken, {
    onNone: () => unlessPassing,
    onSome: (phased) =>
      `${passesCode(phased)} ? Option.some(${restoredAs(branch.as ?? "", Option.none())}) : ${unlessPassing}`,
  });

  const passable = Option.isSome(passing.passed);

  const bound = Option.toArray(Option.fromUndefinedOr(branch.as)).flatMap((name) => [
    `${indent}  const ${name} = ${taken}.value;`,
    ...emitRemembered(remembered, name, `${indent}  `, () => true, passable),
  ]);

  return [
    `${indent}const ${taken} = ${reading};`,
    `${indent}if (Option.isSome(${taken})) {`,
    ...unlessPassed(
      passing.passed,
      `${indent}  `,
      `yield* PlanNodes.branched(${printJson(step.id)}, ${round}, ${printJson(outcome)});`,
    ),
    ...bound,
    ...body,
    `${indent}}`,
  ];
};

// The call that runs a block step, as `running` says.
const calledAs = (running: Running, block: string, input: string, fixed: string) => {
  if (running === "takeUp") {
    return `Resume.takeUp(${block}, item, ${fixed})`;
  }

  return `${block}.run(${input})`;
};

// How a block step runs: as itself; as itself at a node a run can take its
// park up at (Resume.parkable); or, for the run that takes that park up, as
// its block takes the wait up from the record (Resume.takeUp).
type Running = "run" | "parkable" | "takeUp";

// A step's call. An atom's or a molecule's in an organism is settled there,
// by what the organism says of each error it raises (ADR 25, decision 2).
type Calling = {
  readonly input: string;
  readonly fixed: string;
  readonly settling: Option.Option<FailureSaid>;
  // Whether it is a molecule's call, which records the block an error came
  // out of for its organism's settling to name.
  readonly inMolecule: boolean;
};

const emitCall = (
  step: UseStep,
  calling: Calling,
  round: string,
  indent: string,
  running: Running,
  passed: Option.Option<string> = Option.none(),
  remaining: Option.Option<string> = Option.none(),
) => {
  const block = `catalogue[${printJson(step.use)}]`;

  const pipes = [
    ...Arr.filter(["Resume.parkable"], () => running !== "run"),
    atNode(step.id, round),
  ].join(", ");

  const called = calledAs(running, block, calling.input, calling.fixed);

  // An organism settles the step; a molecule records the block an error came
  // out of, which its organism's settling names.
  const settled = Option.match(calling.settling, {
    onNone: () =>
      Option.getOrElse(
        Option.liftPredicate(
          `Blocks.raisedIn(${printJson(step.use)}, ${called})`,
          () => calling.inMolecule,
        ),
        () => called,
      ),
    onSome: (said) => `settle(${printJson(step.use)}, ${called}, ${printJson(said)})`,
  });

  const call = `yield* ${settled}.pipe(${pipes})`;

  const value = Option.match(Option.fromUndefinedOr(step.if), {
    onNone: () => call,
    onSome: (flag) => `${flag} === true ? Option.some(${call}) : Option.none()`,
  });

  return [`${indent}const ${step.id} = ${passedValue(passed, step.id, remaining, value)};`];
};

const emitUse = (
  emitting: Emitting,
  step: UseStep,
  path: string,
  round: string,
  indent: string,
  bodyOf: (outcome: string, branch: Branch) => ReadonlyArray<string>,
  running: Running = "run",
) => {
  const passed = passedAt(emitting.passing, path, step.id);
  const passable = Option.isSome(passed);

  const fixed = emitObject(
    Object.entries(step.with ?? {}).map(([key, value]) => [key, printJson(value)] as const),
  );

  const input = emitObject([
    ...Object.entries(step.in ?? {}).flatMap(([key, reference]) =>
      Option.toArray(
        Option.map(
          Option.liftPredicate(reference, Predicate.isString),
          (code) => [key, code] as const,
        ),
      ),
    ),
    ...Object.entries(step.with ?? {}).map(([key, value]) => [key, printJson(value)] as const),
  ]);

  const settling = Option.liftPredicate(step.failure ?? {}, () => emitting.settles);

  const { remembered } = emitting;
  const remaining = remainingOutcome(emitting.library, step);

  // After the branches, which always leave, the output is the outcome they
  // left, as TypeScript reads it from the guard; failure context that reads
  // it is set once it is.
  const narrowed = Option.match(remaining, {
    onNone: (): ReadonlyArray<string> => [],
    onSome: (outcome) => [
      `${indent}if (${step.id}.$outcome !== ${printJson(outcome)}) {`,
      `${indent}  return yield* Effect.die(${printJson(`unreachable: ${step.id} left ${outcome}`)});`,
      `${indent}}`,
      ...unlessPassed(
        passed,
        indent,
        `yield* PlanNodes.branched(${printJson(step.id)}, ${round}, ${printJson(outcome)});`,
      ),
    ],
  });

  // What every outcome carries is set before the branches, so an error in
  // one has it; only the remaining outcome's own fields wait for the guard.
  const shared = Option.match(remaining, {
    onNone: (): ReadonlyArray<string> => [],
    onSome: () =>
      Option.match(moleculeNamed(emitting.library, step.use), {
        onNone: (): ReadonlyArray<string> => [],
        onSome: sharedFields,
      }),
  });

  const rememberedNow = Option.match(remaining, {
    onNone: () => emitRemembered(remembered, step.id, indent, () => true, passable),
    onSome: () => emitRemembered(remembered, step.id, indent, readsShared(shared), passable),
  });

  return [
    ...emitCall(
      step,
      { input, fixed, settling, inMolecule: !emitting.settles },
      round,
      indent,
      running,
      passed,
      remaining,
    ),
    ...rememberedNow,
    ...branchesOf(step).flatMap(([outcome, branch]) =>
      emitBranch(remembered, step, outcome, branch, round, indent, bodyOf(outcome, branch), {
        passed,
        taken: Option.fromUndefinedOr(emitting.passing.taken.get(`${path}.on.${outcome}.steps`)),
      }),
    ),
    ...narrowed,
    ...Option.match(remaining, {
      onNone: (): ReadonlyArray<string> => [],
      onSome: () =>
        emitRemembered(
          remembered,
          step.id,
          indent,
          (reference) => !readsShared(shared)(reference),
          passable,
        ),
    }),
  ];
};

// The name a generated flow imports a stage by: its own, with what can't be
// in a name spelled out, so no two stages share one.
const stageImport = (name: string) =>
  `stage_${name.replaceAll(/\W/g, (character) => `$${character.charCodeAt(0)}$`)}`;

// Under `in`, what names a stage's step rather than going into its input.
const STAGE_KEYS = ["round", "lane"];

const wiresOf = (step: StageStep) =>
  Object.entries(step.in ?? {}).flatMap(([key, reference]) =>
    Option.toArray(
      Option.map(
        Option.liftPredicate(reference, Predicate.isString),
        (code) => [key, code] as const,
      ),
    ),
  );

const emitStage = (
  remembered: Remembered,
  step: StageStep,
  round: string,
  indent: string,
  passed: Option.Option<string> = Option.none(),
) => {
  const wires = wiresOf(step);

  const input = emitObject([
    ...wires.filter(([key]) => !STAGE_KEYS.includes(key)),
    ...Object.entries(step.with ?? {}).map(([key, value]) => [key, printJson(value)] as const),
  ]);

  const keyed = wires.filter(([key]) => STAGE_KEYS.includes(key));

  const key = Option.getOrElse(
    Option.liftPredicate(emitObject(keyed), () => keyed.length > 0),
    () => "{}",
  );

  const call = `yield* runStage(${printJson(step.stage)}, ${stageImport(step.stage)}, ${input}, ${printJson(step.failure ?? {})}, ${key}).pipe(${atNode(step.id, round)})`;

  const value = Option.match(Option.fromUndefinedOr(step.if), {
    onNone: () => call,
    onSome: (flag) => `${flag} === true ? Option.some(${call}) : Option.none()`,
  });

  return [
    `${indent}const ${step.id} = ${passedValue(passed, step.id, Option.none(), value)};`,
    ...emitRemembered(remembered, step.id, indent, () => true, Option.isSome(passed)),
  ];
};

const emitFirst = (
  step: FirstStep,
  indent: string,
  passed: Option.Option<string> = Option.none(),
) => {
  const last = step.first.at(-1) ?? "";

  const joined = step.first
    .slice(0, -1)
    .toReversed()
    .reduce((rest, each) => `Option.getOrElse(${each}, () => ${rest})`, last);

  return [`${indent}const ${step.id} = ${passedValue(passed, step.id, Option.none(), joined)};`];
};

// Whether a round can end the run done, which it says wrapped.
const endsDone = (steps: ReadonlyArray<Step>): boolean =>
  steps.some((step) => {
    if (isEnd(step)) {
      return step.end === "done";
    }

    if (isForEach(step)) {
      return false;
    }

    return endsDone(inside(step));
  });

// How a run that takes a park up goes through a repeat: passing it, taking
// one of its routes, or starting in its round.
type RepeatPassing = {
  readonly passed: Option.Option<string>;
  readonly routes: ReadonlyMap<string, Phased>;
  readonly round: Option.Option<Phased>;
};

const repeatPassing = (passing: Passing, step: RepeatStep, path: string): RepeatPassing => ({
  passed: passedAt(passing, path, step.id),
  routes: new Map(
    branchesOf(step).flatMap(([exit]) =>
      Option.toArray(
        Option.map(
          Option.fromUndefinedOr(passing.taken.get(`${path}.on.${exit}.steps`)),
          (phased) => [exit, phased] as const,
        ),
      ),
    ),
  ),
  round: Option.fromUndefinedOr(passing.rounds.get(path)),
});

// A repeat's rounds run as an Effect of their own, which comes out with the
// exit a round took, or the end it reached. An end ends the run, from the
// repeat's own Effect if it is in another's round; an exit takes its route,
// with its value as the route binds it, and goes on past the repeat.
const emitRepeat = (
  step: RepeatStep,
  round: string,
  indent: string,
  inRepeat: boolean,
  passing: RepeatPassing,
  body: ReadonlyArray<string>,
  routes: (exit: string, branch: Branch) => ReadonlyArray<string>,
  first = "1",
) => {
  const initial = emitObject(
    Object.entries(step.repeat.state).map(
      ([name, init]) => [name, `loopStates[${printJson(init)}](item)`] as const,
    ),
  );

  // A run that takes a park in a round up goes on in its round, from the
  // state it carried.
  const startsIn = Option.map(passing.round, passesCode);

  const state = Option.match(startsIn, {
    onNone: () => initial,
    onSome: (code) =>
      `${code} ? { ...${initial}, ...(Resume.restore($taken, "state") as object) } : ${initial}`,
  });

  const firstRound = Option.match(startsIn, {
    onNone: () => first,
    onSome: (code) => `${code} ? Resume.roundOf($taken, ${first}) : ${first}`,
  });

  const id = step.id;

  const opening = Option.match(passing.passed, {
    onNone: () => `${indent}const ${id} = yield* Effect.gen(function* () {`,
    onSome: (name) =>
      `${indent}const ${id} = ${name} ? ${restoredAs(id, Option.none())} : yield* Effect.gen(function* () {`,
  });

  const routeTest = (exit: string) =>
    Option.match(Option.fromUndefinedOr(passing.routes.get(exit)), {
      onNone: () => `${id}.$exit === ${printJson(exit)}`,
      onSome: (phased) => `${passesCode(phased)} || ${id}.$exit === ${printJson(exit)}`,
    });

  const routeValue = (exit: string, name: string) =>
    Option.match(Option.fromUndefinedOr(passing.routes.get(exit)), {
      onNone: () => `${id}.value`,
      onSome: (phased) =>
        `${passesCode(phased)} ? ${restoredAs(name, Option.none())} : ${id}.value`,
    });

  const ended = Arr.filter(
    [
      `${indent}if ("$end" in ${id}) {`,
      `${indent}  return ${Option.getOrElse(
        Option.liftPredicate(id, () => inRepeat),
        () => `${id}.summary`,
      )};`,
      `${indent}}`,
    ],
    () => endsDone(step.repeat.steps),
  );

  const exited = Arr.filter(
    unlessPassed(
      passing.passed,
      indent,
      `yield* PlanNodes.branched(${printJson(id)}, ${round}, ${id}.$exit);`,
    ),
    () => exitNamesOf(step).length > 0,
  );

  return [
    opening,
    `${indent}  let state = ${state};`,
    `${indent}  for (let round = ${firstRound}; ; round++) {`,
    ...body,
    `${indent}  }`,
    `${indent}});`,
    ...ended,
    ...exited,
    ...branchesOf(step).flatMap(([exit, branch]) => [
      `${indent}if (${routeTest(exit)}) {`,
      ...Option.toArray(Option.fromUndefinedOr(branch.as)).map(
        (name) => `${indent}  const ${name} = ${routeValue(exit, name)};`,
      ),
      ...routes(exit, branch),
      `${indent}}`,
    ]),
  ];
};

// A molecule's way out: the outcome, which its caller's branch reads, and
// what it binds there.
const emitReturn = (step: ReturnStep, indent: string) => [
  `${indent}return ${emitObject([
    ["$outcome", `${printJson(step.return)} as const`],
    ...Object.entries(step.with ?? {}),
  ])};`,
];

const emitNext = (step: NextStep, indent: string) => [
  `${indent}state = { ...state, ${Object.entries(step.next)
    .map(([name, reference]) => `${printJson(name)}: ${reference}`)
    .join(", ")} };`,
  `${indent}continue;`,
];

const emitForEach = (
  step: ForEachStep,
  round: string,
  indent: string,
  body: ReadonlyArray<string>,
) => [
  `${indent}const ${step.id} = yield* Effect.forEach(${step.forEach}, (${step.as}) =>`,
  `${indent}  lanes[${printJson(step.scope)}](${step.as}, (failureContext) =>`,
  `${indent}    Effect.gen(function* () {`,
  ...body,
  `${indent}    }),`,
  `${indent}  ),`,
  `${indent}{ concurrency: ${step.atOnce} }).pipe(${atNode(step.id, round)});`,
];

// What emitting a document's steps carries along: what a failure going to a
// person remembers, and the nodes a run can take a park up at, by id.
type Emitting = {
  readonly remembered: Remembered;
  readonly parkable: ReadonlySet<string>;
  // Whether these are an organism's steps, which settle what their atoms and
  // molecules raise; a molecule's pass it through.
  readonly settles: boolean;
  // The molecules the steps can use, whose outputs a step narrows.
  readonly library: Library;
  // Whether these are a repeat's rounds, which run as an Effect of their own
  // (emitRepeat).
  readonly inRepeat: boolean;
  // How a run that takes an organism's park up goes through them.
  readonly passing: Passing;
  // The flow they are steps of, which a park records it parked in.
  readonly flow: string;
};

// How a block step runs where the document has it: at a node a run can take
// its park up at, or as itself.
const runningAt = (emitting: Emitting, step: UseStep): Running => {
  if (emitting.parkable.has(step.id)) {
    return "parkable";
  }

  return "run";
};

type EmitSteps = (
  emitting: Emitting,
  steps: ReadonlyArray<Step>,
  path: string,
  round: string,
  indent: string,
) => ReadonlyArray<string>;

// A repeat's steps run in its rounds: the generated loop's `round`.
const IN_ROUND = "Option.some(round)";

const emitPark = (
  emitSteps: EmitSteps,
  emitting: Emitting,
  step: ParkStep,
  path: string,
  round: string,
  indent: string,
) => [
  `${indent}if (Resume.expired($taken, ${printJson(step.park)})) {`,
  `${indent}  yield* Resume.expire(${printJson(step.park)});`,
  ...emitSteps(emitting, step.expired, `${path}.expired`, round, `${indent}  `),
  `${indent}}`,
  `${indent}yield* PlanNodes.ended(${printJson(path)}, ${round});`,
  `${indent}return yield* Resume.park({ flow: ${printJson(emitting.flow)}, node: ${printJson(path)}, phase: ${printJson(step.park)}, round: ${round}, carried: Resume.carry(${emitObject(
    step.carry.map((reference) => [reference, reference] as const),
  )}) });`,
];

const emitStepItself = (
  emitSteps: EmitSteps,
  emitting: Emitting,
  step: Step,
  path: string,
  round: string,
  indent: string,
): ReadonlyArray<string> => {
  if (isPark(step)) {
    return emitPark(emitSteps, emitting, step, path, round, indent);
  }

  if (isEnd(step)) {
    return emitEnd(step, path, round, indent, emitting.inRepeat);
  }

  if (isNext(step)) {
    return emitNext(step, indent);
  }

  if (isExit(step)) {
    return emitExit(step, indent);
  }

  if (isFirst(step)) {
    return emitFirst(step, indent, passedAt(emitting.passing, path, step.id));
  }

  if (isRepeat(step)) {
    return emitRepeat(
      step,
      round,
      indent,
      emitting.inRepeat,
      repeatPassing(emitting.passing, step, path),
      emitSteps(
        { ...emitting, inRepeat: true },
        step.repeat.steps,
        `${path}.repeat.steps`,
        IN_ROUND,
        `${indent}    `,
      ),
      (exit, branch) =>
        emitSteps(emitting, branch.steps, `${path}.on.${exit}.steps`, round, `${indent}  `),
    );
  }

  if (isForEach(step)) {
    return emitForEach(
      step,
      round,
      indent,
      emitSteps(
        {
          remembered: step.failureContext ?? {},
          parkable: new Set(),
          settles: emitting.settles,
          library: emitting.library,
          inRepeat: false,
          passing: NO_PASSING,
          flow: emitting.flow,
        },
        step.steps,
        `${path}.steps`,
        round,
        `${indent}      `,
      ),
    );
  }

  if (isStage(step)) {
    return emitStage(
      emitting.remembered,
      step,
      round,
      indent,
      passedAt(emitting.passing, path, step.id),
    );
  }

  if (isReturn(step)) {
    return emitReturn(step, indent);
  }

  return emitUse(
    emitting,
    step,
    path,
    round,
    indent,
    (outcome, branch) =>
      emitSteps(emitting, branch.steps, `${path}.on.${outcome}.steps`, round, `${indent}  `),
    runningAt(emitting, step),
  );
};

// A step as a run that takes a park up goes through it: the test whether it
// passes the step, kept by name, before the step; and at a resume node, the
// end of passing.
const emitStep = (
  emitSteps: EmitSteps,
  emitting: Emitting,
  step: Step,
  path: string,
  round: string,
  indent: string,
): ReadonlyArray<string> => {
  const resumed = (emitting.passing.resumes.get(path) ?? []).flatMap((phases) => [
    `${indent}if (Resume.resumes($taken, ${printJson([phases])})) {`,
    `${indent}  $resuming = false;`,
    `${indent}}`,
  ]);

  const passed = Option.match(Option.fromUndefinedOr(emitting.passing.passed.get(path)), {
    onNone: (): ReadonlyArray<string> => [],
    onSome: (phased) =>
      idOf(step).map((id) => `${indent}const ${passedName(id)} = ${passesCode(phased)};`),
  });

  return [...resumed, ...passed, ...emitStepItself(emitSteps, emitting, step, path, round, indent)];
};

// Each step under a comment naming where in the document it came from, which
// is how `tsc`'s word on this file finds its way back there.
// From the `from`th of them on, for a run that resumes there.
const emitStepsFrom = (
  emitting: Emitting,
  steps: ReadonlyArray<Step>,
  path: string,
  from: number,
  round: string,
  indent: string,
): ReadonlyArray<string> =>
  steps
    .slice(from)
    .flatMap((step, index) => [
      `${indent}// ${path}[${from + index}]`,
      ...emitStep(
        (inner, more, at, inRound, deeper) => emitStepsFrom(inner, more, at, 0, inRound, deeper),
        emitting,
        step,
        `${path}[${from + index}]`,
        round,
        indent,
      ),
    ]);

const emitSteps: EmitSteps = (emitting, steps, path, round, indent) =>
  emitStepsFrom(emitting, steps, path, 0, round, indent);

const emitSource = (source: FlowDocument["trigger"][number]) => {
  const input = Option.match(Option.fromUndefinedOr(source.with), {
    onNone: () => "",
    onSome: printJson,
  });

  return `sources[${printJson(source.use)}].find(${input})`;
};

// The run's resume: the phase its item parked on, when it came from a
// parked record.
const RESUMED = "$resumed";

// Whether the frames' last step ends the run or the round, so nothing after
// them is reached.
const framesLeave = (node: ResumeNode) =>
  Option.exists(Option.fromUndefinedOr(node.frames.at(-1)), (frame) => leaves(frame.steps));

// The node, where the run that takes it up starts, and the steps after it.
const emitTakenUp = (emitting: Emitting, node: ResumeNode, round: string, indent: string) => {
  const [here, ...rest] = node.frames;

  return [
    `${indent}// ${node.path}`,
    ...emitUse(
      emitting,
      node.step,
      node.path,
      round,
      indent,
      (_outcome, branch) =>
        emitSteps(
          emitting,
          branch.steps,
          `${node.path}.on.${_outcome}.steps`,
          round,
          `${indent}  `,
        ),
      "takeUp",
    ),
    ...Option.toArray(Option.fromUndefinedOr(here)).flatMap((frame) =>
      emitStepsFrom(emitting, frame.steps, frame.path, frame.from + 1, round, indent),
    ),
    ...rest.flatMap((frame) =>
      emitStepsFrom(emitting, frame.steps, frame.path, frame.from, round, indent),
    ),
  ];
};

// A node in a repeat: the repeat starts at the round the item parked in,
// which runs from the node, and the rounds after it run whole.
// What runs after the repeat a run took a park up in left it by an exit: its
// route, emitted with the repeat, then the rest of each sequence around it,
// and the run's end, unless those end it.
const emitAfterLoop = (emitting: Emitting, loop: Loop, indent: string) => {
  const reached = reachedFrames(loop.after);

  return [
    ...reached.flatMap((frame) =>
      emitStepsFrom(emitting, frame.steps, frame.path, frame.from, "Option.none()", indent),
    ),
    ...Arr.filter(
      [`${indent}return;`],
      () => !Option.exists(Option.fromUndefinedOr(reached.at(-1)), (frame) => leaves(frame.steps)),
    ),
  ];
};

const emitResumeLoop = (emitting: Emitting, node: ResumeNode, loop: Loop, indent: string) => {
  const rounds = `${indent}    `;
  const deeper = `${rounds}  `;
  const inRounds = { ...emitting, inRepeat: true };
  const exits = exitNamesOf(loop.step).length > 0;

  return [
    `${indent}const $round = yield* Resume.round(catalogue[${printJson(node.step.use)}], item);`,
    ...emitRepeat(
      loop.step,
      "Option.none()",
      indent,
      false,
      { passed: Option.none(), routes: new Map(), round: Option.none() },
      [
        `${rounds}if (round === $round) {`,
        ...emitTakenUp(inRounds, node, IN_ROUND, deeper),
        ...Arr.filter([`${deeper}continue;`], () => !framesLeave(node)),
        `${rounds}}`,
        ...emitSteps(
          inRounds,
          loop.step.repeat.steps,
          `${loop.path}.repeat.steps`,
          IN_ROUND,
          rounds,
        ),
      ],
      (exit, branch) =>
        emitSteps(
          emitting,
          branch.steps,
          `${loop.path}.on.${exit}.steps`,
          "Option.none()",
          `${indent}  `,
        ),
      "$round",
    ),
    ...Arr.filter([...emitAfterLoop(emitting, loop, indent)], () => exits),
  ];
};

// How a run that takes a park up claims the item again, as its claiming
// block's contract says: keeping the markers on what that claim kept them on.
const claimAgainOf = (claims: Claims) => `Resume.claimAgainKeeping(${printJson(claims.keepOn)})`;

// Where a run whose item came from a record parked on the node's phase
// starts: it claims the item again, if the steps before held a claim, and
// remembers the pull request a failure tells a person of, then takes the
// wait up at the node and goes on from there to the end.
const emitResume = (
  emitting: Emitting,
  node: ResumeNode,
  tellsPullRequest: boolean,
  indent: string,
) => {
  const inner = `${indent}  `;
  const block = `catalogue[${printJson(node.step.use)}]`;

  const body = Option.match(node.loop, {
    onNone: () => [
      ...emitTakenUp(emitting, node, "Option.none()", inner),
      ...Arr.filter([`${inner}return;`], () => !framesLeave(node)),
    ],
    onSome: (loop) => emitResumeLoop(emitting, node, loop, inner),
  });

  return [
    `${indent}// A run that takes up an item parked on ${node.park.site} starts at ${node.step.id}.`,
    `${indent}if (Option.contains(${RESUMED}, ${printJson(node.park.site)})) {`,
    ...Option.toArray(Option.map(node.claims, (claim) => `${inner}yield* ${claimAgainOf(claim)};`)),
    ...Arr.filter(
      [`${inner}failureContext.pr = Resume.pullRequestOf(${block}, item);`],
      () => tellsPullRequest && node.park.pullRequest,
    ),
    ...body,
    `${indent}}`,
  ];
};

// The organism's parks, anywhere in its steps.
const parksIn = (steps: ReadonlyArray<Step>): ReadonlyArray<ParkStep> =>
  steps.flatMap((step) => [
    ...Option.toArray(Option.liftPredicate(step, isPark)),
    ...parksIn(inside(step)),
  ]);

// The parks, each with its path, which names its node in the plan and on its
// record.
const parksLocated = (steps: ReadonlyArray<Step>) =>
  locate(steps, "steps", "top", ["trigger"], []).filter(
    (each): each is Located & { readonly step: ParkStep } => isPark(each.step),
  );

// The claim a run that takes an organism's park up takes again, as the
// block that claims says; none where nothing claims.
const documentClaims = (steps: ReadonlyArray<Step>, library: Library) =>
  Arr.findFirst(usedIn(steps), (name) => claimsOf(library, name));

// A park's until, as its source asks it: the block, with what the park
// carried wired into it.
const emitUntil = (step: ParkStep) => {
  const input = emitObject([
    ...Object.entries(step.until.in ?? {}).flatMap(([key, reference]) =>
      Option.toArray(
        Option.map(
          Option.liftPredicate(reference, Predicate.isString),
          (wired) => [key, `Resume.carriedAt(taken, ${printJson(wired)}) as never`] as const,
        ),
      ),
    ),
    ...Object.entries(step.until.with ?? {}).map(
      ([key, value]) => [key, printJson(value)] as const,
    ),
  ]);

  return `(_item, taken) => catalogue[${printJson(step.until.use)}].run(${input})`;
};

// Where the document's parks leave items, for the source that offers them again.
const emitParks = (flow: string, parks: ReadonlyArray<Located & { readonly step: ParkStep }>) =>
  Arr.match(parks, {
    onEmpty: (): ReadonlyArray<string> => [],
    onNonEmpty: (some) => [
      "  parks: [",
      ...some.map(
        ({ path, step }) =>
          `    { flow: ${printJson(flow)}, node: ${printJson(path)}, phase: ${printJson(step.park)}, within: ${printJson(step.within)}, until: ${emitUntil(step)} },`,
      ),
      "  ],",
    ],
  });

// Where the flow's work comes from: its sources, or, for a flow a person
// starts, none, and the item lookup its subject gives.
const emitTrigger = (document: FlowDocument) => {
  if (document.start === true) {
    return ["  start: true,"];
  }

  return [
    "  sources: [",
    ...document.trigger.flatMap((source, index) => [
      `    // trigger[${index}]`,
      `    ${emitSource(source)},`,
    ]),
    "  ],",
    ...emitParks(document.flow, parksLocated(document.steps)),
  ];
};

// What a run of a document with parks knows before its steps: the park it
// takes up, if any, and whether it is still passing the steps before where
// it starts; and, as it takes one up, its item's claim again.
const emitTakingUp = (document: FlowDocument, library: Library, indent: string) =>
  Arr.match(parksIn(document.steps), {
    onEmpty: (): ReadonlyArray<string> => [],
    onNonEmpty: () => [
      `${indent}const $taken = Resume.takenUp(item);`,
      `${indent}let $resuming = true;`,
      ...Option.toArray(documentClaims(document.steps, library)).flatMap((claims) => [
        `${indent}if (Option.isSome($taken)) {`,
        `${indent}  yield* ${claimAgainOf(claims)};`,
        `${indent}}`,
      ]),
    ],
  });

// A flow's plan: its document's tree as data, which a run is drawn on. Each
// node has its step's id, or for a step with none (an end, a next, an if) its
// path in the document, the path itself, and what it is; a block step also
// what its block does, for a person reading the plan. A conditional step
// sits under an `if` node, at the path of its `if`. The runs module decodes
// it with a schema of its own (FlowPlan, in its domain), as the daemon and
// the browser read it, so its shape is theirs as much as this file's.
type Wiring = { readonly [input: string]: Schema.Json };

type NodeOf<Kind extends string, Fields> = {
  readonly id: string;
  readonly path: string;
  readonly kind: Kind;
} & Fields;

export type PlanBranch =
  | { readonly outcome: string; readonly steps: ReadonlyArray<PlanNode> }
  | { readonly outcome: string; readonly as: string; readonly steps: ReadonlyArray<PlanNode> };

type Branched = {
  readonly in: Wiring;
  readonly with: Wiring;
  readonly branches: ReadonlyArray<PlanBranch>;
};

// What each error the step can raise means for the flow, as its organism
// says it there. A plan from before organisms said failures, as the
// dashboard may still hold, has none.
type Failing = { readonly failure?: Wiring };

const failureAt = (step: CallStep): Wiring => step.failure ?? {};

export type PlanNode =
  | NodeOf<"use", { readonly block: string; readonly about: string } & Branched & Failing>
  | NodeOf<"stage", { readonly stage: string } & Branched & Failing>
  | NodeOf<"end", { readonly end: "done" }>
  | NodeOf<"end", { readonly end: "done"; readonly summary: string }>
  | NodeOf<"end", { readonly end: "needs-human"; readonly reason: string }>
  | NodeOf<
      "repeat",
      {
        readonly state: Wiring;
        readonly steps: ReadonlyArray<PlanNode>;
        // Each exit it routes, as a block's branches are, by the exit's name.
        readonly branches: ReadonlyArray<PlanBranch>;
      }
    >
  | NodeOf<"next", { readonly next: Wiring }>
  | NodeOf<"exit", { readonly exit: string; readonly with: Wiring }>
  | NodeOf<
      "forEach",
      {
        readonly forEach: string;
        readonly as: string;
        readonly scope: string;
        readonly atOnce: string;
        readonly steps: ReadonlyArray<PlanNode>;
      }
    >
  | NodeOf<"if", { readonly condition: string; readonly steps: ReadonlyArray<PlanNode> }>
  | NodeOf<"first", { readonly first: ReadonlyArray<string> }>
  | NodeOf<"return", { readonly return: string; readonly with: Wiring }>
  // An organism's park: the phase it records, what it waits for, how long,
  // what it carries, the node a run that takes it up starts at, whether that
  // run takes its item's claim again first, and what a run past within does.
  | NodeOf<
      "park",
      {
        readonly park: string;
        readonly until: string;
        readonly within: string;
        readonly carry: ReadonlyArray<string>;
        readonly resume: string;
        readonly claimsAgain: boolean;
        readonly expired: ReadonlyArray<PlanNode>;
      }
    >;

// A molecule as a flow's plan records it (ADR 25, decision 7): the version
// it resolved to, the hashes of its contract and its body, and its steps,
// which a chart expands its calls into.
export type MoleculePlan = {
  readonly version: string;
  readonly contract: string;
  readonly body: string;
  readonly steps: ReadonlyArray<PlanNode>;
};

export type FlowPlan = {
  readonly flow: string;
  readonly subject: string;
  // Of the organism and the body hashes of the molecules it reaches, so two
  // compiles of one document over the same molecules give the same one, and
  // a fix to a molecule is a new one for exactly the flows that reach it.
  // A release that changes no body keeps the hash, so chernabog, which keeps
  // a plan by its hash, keeps the version and contract hash of the first
  // release it saw with that body; the steps a run is drawn on are the same.
  readonly hash: string;
  readonly steps: ReadonlyArray<PlanNode>;
  // Each molecule a step uses, and those they use in turn, by the name a
  // flow uses it by; absent when the flow uses none.
  readonly molecules?: { readonly [name: string]: MoleculePlan };
};

const planBranch = (
  planSteps: PlanSteps,
  outcome: string,
  branch: Branch,
  path: string,
): PlanBranch => {
  const steps = planSteps(branch.steps, `${path}.on.${outcome}.steps`);

  return Option.match(Option.fromUndefinedOr(branch.as), {
    onNone: () => ({ outcome, steps }),
    onSome: (as) => ({ outcome, as, steps }),
  });
};

const branchedOf = (planSteps: PlanSteps, step: CallStep, path: string): Branched => ({
  in: step.in ?? {},
  with: step.with ?? {},
  branches: Object.entries(step.on ?? {}).map(([outcome, branch]) =>
    planBranch(planSteps, outcome, branch, path),
  ),
});

const callNode = (
  library: Library,
  planSteps: PlanSteps,
  step: CallStep,
  path: string,
): PlanNode => {
  const branched = branchedOf(planSteps, step, path);

  if (isStage(step)) {
    return {
      id: step.id,
      path,
      kind: "stage",
      stage: step.stage,
      ...branched,
      failure: failureAt(step),
    };
  }

  // What the block does, which a document `check` passed names one of.
  const about = Option.match(blockNamed(library, step.use), {
    onNone: () => "",
    onSome: (block) => block.about,
  });

  return {
    id: step.id,
    path,
    kind: "use",
    block: step.use,
    about,
    ...branched,
    // The outcome the steps after it read is an outcome it comes to, with no
    // steps of its own: the plan goes on from it.
    branches: [
      ...branched.branches,
      ...Option.toArray(
        Option.map(remainingOutcome(library, step), (outcome) => ({ outcome, steps: [] })),
      ),
    ],
    failure: failureAt(step),
  };
};

const planCall = (
  library: Library,
  planSteps: PlanSteps,
  step: CallStep,
  path: string,
): PlanNode => {
  const node = callNode(library, planSteps, step, path);

  return Option.match(Option.fromUndefinedOr(step.if), {
    onNone: () => node,
    onSome: (condition): PlanNode => ({
      id: `${path}.if`,
      path: `${path}.if`,
      kind: "if",
      condition,
      steps: [node],
    }),
  });
};

const planEnd = (step: EndStep, path: string): PlanNode => {
  if (step.end === "needs-human") {
    return { id: path, path, kind: "end", end: "needs-human", reason: step.reason };
  }

  return Option.match(Option.fromUndefinedOr(step.summary), {
    onNone: () => ({ id: path, path, kind: "end", end: "done" }),
    onSome: (summary) => ({ id: path, path, kind: "end", end: "done", summary }),
  });
};

type PlanSteps = (steps: ReadonlyArray<Step>, path: string) => ReadonlyArray<PlanNode>;

const planStep = (
  library: Library,
  planSteps: PlanSteps,
  step: Step,
  path: string,
  claims: boolean,
): PlanNode => {
  if (isPark(step)) {
    return {
      id: path,
      path,
      kind: "park",
      park: step.park,
      until: step.until.use,
      within: step.within,
      carry: step.carry,
      resume: step.resume,
      claimsAgain: claims,
      expired: planSteps(step.expired, `${path}.expired`),
    };
  }

  if (isReturn(step)) {
    return { id: path, path, kind: "return", return: step.return, with: step.with ?? {} };
  }

  if (isEnd(step)) {
    return planEnd(step, path);
  }

  if (isNext(step)) {
    return { id: path, path, kind: "next", next: step.next };
  }

  if (isExit(step)) {
    return { id: path, path, kind: "exit", exit: step.exit, with: step.with ?? {} };
  }

  if (isFirst(step)) {
    return { id: step.id, path, kind: "first", first: step.first };
  }

  if (isRepeat(step)) {
    return {
      id: step.id,
      path,
      kind: "repeat",
      state: step.repeat.state,
      steps: planSteps(step.repeat.steps, `${path}.repeat.steps`),
      branches: branchesOf(step).map(([exit, branch]) => planBranch(planSteps, exit, branch, path)),
    };
  }

  if (isForEach(step)) {
    return {
      id: step.id,
      path,
      kind: "forEach",
      forEach: step.forEach,
      as: step.as,
      scope: step.scope,
      atOnce: step.atOnce,
      steps: planSteps(step.steps, `${path}.steps`),
    };
  }

  return planCall(library, planSteps, step, path);
};

// `claims`: whether the document claims its item, which a run taking a park
// up claims again.
const planStepsWith = (library: Library, claims = false): PlanSteps => {
  const planSteps: PlanSteps = (steps, path) =>
    steps.map((step, index) => planStep(library, planSteps, step, `${path}[${index}]`, claims));

  return planSteps;
};

// The blocks each node uses, down every branch, round and lane.
const blocksIn = (nodes: ReadonlyArray<PlanNode>): ReadonlyArray<string> =>
  nodes.flatMap((node): ReadonlyArray<string> => {
    switch (node.kind) {
      case "use":
        return [node.block, ...node.branches.flatMap((branch) => blocksIn(branch.steps))];
      case "stage":
        return node.branches.flatMap((branch) => blocksIn(branch.steps));
      case "repeat":
        return [
          ...blocksIn(node.steps),
          ...node.branches.flatMap((branch) => blocksIn(branch.steps)),
        ];
      case "forEach":
      case "if":
        return blocksIn(node.steps);
      default:
        return [];
    }
  });

const byMolecule = Order.mapInput(
  Order.String,
  (entry: readonly [string, MoleculePlan]) => entry[0],
);

// Each molecule the nodes use, and those they use in turn, as the plan
// records it.
const moleculePlans = (
  library: Library,
  nodes: ReadonlyArray<PlanNode>,
): { readonly [name: string]: MoleculePlan } => {
  const found = new Map<string, MoleculePlan>();

  const visit = (inner: ReadonlyArray<PlanNode>) => {
    for (const name of blocksIn(inner)) {
      for (const molecule of Option.toArray(moleculeNamed(library, name))) {
        if (!found.has(name)) {
          found.set(name, {
            version: molecule.version,
            contract: molecule.hashes.contract,
            body: molecule.hashes.body,
            steps: molecule.plan,
          });
          visit(molecule.plan);
        }
      }
    }
  };

  visit(nodes);

  return Record.fromEntries(Arr.sort([...found], byMolecule));
};

// The plan of a document `check` finds nothing wrong with, with each
// molecule it reaches. Its hash covers the organism and the body hash of each
// of those (ADR 25, decision 7): a fix to a molecule's body is a new plan of
// exactly the flows that reach it, and a release that changes no body is none.
export const plan = (document: FlowDocument, library: Library = NO_MOLECULES): FlowPlan => {
  const steps = planStepsWith(library, claimsIn(document.steps, library))(
    withFailuresSaid(document, library).steps,
    "steps",
  );

  const molecules = Option.liftPredicate(
    moleculePlans(library, steps),
    (each) => Object.keys(each).length > 0,
  );

  // A plan with no molecules has none in its content, so its hash is as it was.
  const content = {
    flow: document.flow,
    subject: document.subject,
    steps,
    ...Option.match(molecules, {
      onNone: () => ({}),
      onSome: (each) => ({ molecules: Record.map(each, (molecule) => molecule.body) }),
    }),
  };

  return {
    flow: document.flow,
    subject: document.subject,
    hash: createHash("sha256").update(printJson(content)).digest("hex"),
    steps,
    ...Option.match(molecules, { onNone: () => ({}), onSome: (each) => ({ molecules: each }) }),
  };
};

// The identifier a generated file imports a molecule by: its name with each
// character an identifier can't hold spelled as its code, so two names are
// never one identifier.
export const moleculeImport = (name: string) =>
  `molecule_${name.replaceAll(/[^A-Za-z0-9]/g, (character) => `$${character.charCodeAt(0).toString(16).padStart(2, "0")}`)}`;

// What a generated file names its catalogue by: the SDK's blocks, and with
// molecules, those beside them, imported from their own generated modules.
export const catalogueLines = (
  library: Library,
  used: ReadonlyArray<string>,
  from: (found: Molecule) => string,
) => {
  const found = used.flatMap((name) =>
    Option.toArray(
      Option.map(moleculeNamed(library, name), (molecule) => [name, molecule] as const),
    ),
  );

  return {
    imports: found.map(
      ([name, molecule]) => `import ${moleculeImport(name)} from ${printJson(from(molecule))};`,
    ),
    catalogue: Option.match(
      Option.liftPredicate(found, (each) => each.length > 0),
      {
        onNone: () => [],
        onSome: (each) => [
          `const catalogue = { ...atoms, ${each.map(([name]) => `${printJson(name)}: ${moleculeImport(name)}`).join(", ")} };`,
        ],
      },
    ),
    named: Option.match(
      Option.liftPredicate(found, (each) => each.length > 0),
      {
        onNone: () => "catalogue",
        onSome: () => "catalogue: atoms",
      },
    ),
  };
};

// The block steps of a document, deep in its branches, rounds and lanes too.
const useStepsIn = (steps: ReadonlyArray<Step>): ReadonlyArray<UseStep> =>
  steps.flatMap((step) => [...Arr.filter([step], isUse), ...useStepsIn(inside(step))]);

const emit = (
  written: FlowDocument,
  sdk: string,
  stages: ReadonlyArray<string>,
  library: Library,
) => {
  const document = withFailuresSaid(written, library);
  const used = [...new Set(usedIn(document.steps))];

  // A molecule adds what its blocks add, so the flow assembles from those.
  const blocks = [
    ...new Set(
      used.flatMap((name) =>
        Option.match(moleculeNamed(library, name), {
          onNone: () => [name],
          onSome: (molecule) => molecule.atoms,
        }),
      ),
    ),
  ];

  // Generated beside the flow, in flows/molecules/.
  const lines = catalogueLines(library, used, (molecule) => `./molecules/${molecule.module}`);
  const nodes = resumeNodesOf(document, library);

  const emitting: Emitting = {
    remembered: document.failureContext ?? {},
    parkable: new Set(resumesOf(document, library).nodes.map((node) => node.step.id)),
    settles: true,
    library,
    inRepeat: false,
    passing: passingOf(document),
    flow: document.flow,
  };

  const tellsPullRequest = Option.exists(Record.get(subjectsByName, document.subject), (found) => {
    const fields: ReadonlyArray<string> = found.failureContext;

    return fields.includes("pr");
  });

  const resumes = Option.liftPredicate(nodes, (found) => found.length > 0);

  const usesResume = Option.isSome(resumes) || parksIn(document.steps).length > 0;

  const resumeImport = Option.getOrElse(
    Option.liftPredicate(", Resume", () => usesResume),
    () => "",
  );

  const staged = [...new Set(stagesIn(document.steps))];
  const subject = `subjects[${printJson(document.subject)}]`;

  // Each stage the document runs, for its input and output schemas, which type
  // its wires, from .chernabog/stages/ beside .chernabog/flows/.
  const stageImports = staged.flatMap((name) =>
    Option.toArray(stageFileOf(stages, name)).map(
      (file) => `import ${stageImport(name)} from ${printJson(`../stages/${file}`)};`,
    ),
  );

  const runStage = Option.getOrElse(
    Option.liftPredicate(" runStage,", () => staged.length > 0),
    () => "",
  );

  const settle = Option.getOrElse(
    Option.liftPredicate(" settle,", () => useStepsIn(document.steps).length > 0),
    () => "",
  );

  return [
    `// Generated from the flow document ${document.flow}; change the document, not this file.`,
    `import { Blocks, type Compose, NeedsHuman, PlanNodes${resumeImport} } from ${printJson(sdk)};`,
    `import * as Effect from "effect/Effect";`,
    `import * as Option from "effect/Option";`,
    ...stageImports,
    ...lines.imports,
    "",
    `const { assemble, ${lines.named}, laneScopes: lanes, loopStates,${runStage}${settle} sources, subjects } = Blocks;`,
    ...lines.catalogue,
    "",
    "export const plan = documentPlan();",
    "",
    "export default assemble({",
    `  subject: ${printJson(document.subject)},`,
    ...Option.toArray(Option.fromUndefinedOr(document.gate)).map(
      (gate) => `  gate: ${printJson(gate)},`,
    ),
    ...Option.toArray(Option.fromUndefinedOr(document.concurrency)).map(
      (concurrency) => `  concurrency: ${concurrency},`,
    ),
    ...emitTrigger(document),
    "  // steps",
    `  blocks: ${printJson(blocks)},`,
    "  plan,",
    ...Option.toArray(resumes).map(
      (found) =>
        `  resumes: { flow: ${printJson(document.flow)}, blocks: ${printJson([...new Set(found.map((node) => node.step.use))])} },`,
    ),
    "  workflow: (item) =>",
    "    Effect.gen(function* () {",
    `      const trigger = yield* ${subject}.read(item);`,
    ...Option.toArray(resumes).map(() => `      const ${RESUMED} = Resume.resumedAt(item);`),
    "",
    `      return yield* ${subject}.scope(trigger, { claims: ${blocks.some((block) => Option.isSome(claimsOf(library, block)))} }, (failureContext) =>`,
    "        Effect.gen(function* () {",
    ...emitTakingUp(document, library, "          "),
    ...nodes.flatMap((node) => emitResume(emitting, node, tellsPullRequest, "          ")),
    ...emitSteps(emitting, document.steps, "steps", "Option.none()", "          "),
    "        }),",
    "      );",
    "    }),",
    "});",
    "",
    // Last, so the flow reads first; a function declaration is there from the start.
    "// The document's tree as data, which a run is drawn on.",
    "function documentPlan(): Compose.FlowPlan {",
    `  return ${printJson(plan(document, library))};`,
    "}",
    "",
  ].join("\n");
};

// The flow file a document compiles to, or what is wrong with the document.
// `sdk` is where the file imports the SDK from, and `stages` the files in the
// repo's .chernabog/stages/.
export const generate = (
  document: FlowDocument,
  sdk = "@chernabog/sdk",
  stages: ReadonlyArray<string> = [],
  library: Library = NO_MOLECULES,
) => {
  const problems = check(document, stages, library);

  if (problems.length > 0) {
    return Result.fail(problems);
  }

  return Result.succeed(emit(document, sdk, stages, library));
};

// A phase a flow reads or records, and the source or block that does.
export type PhaseUse = {
  readonly flow: string;
  readonly item: ItemKind;
  readonly phase: string;
  readonly by: string;
};

// What a document's sources and blocks read and record.
export type FlowProgress = {
  readonly reads: ReadonlyArray<PhaseUse>;
  readonly records: ReadonlyArray<PhaseUse>;
};

const phaseKey = (use: { readonly item: ItemKind; readonly phase: string }) =>
  `${use.item} ${use.phase}`;

const useKey = (use: PhaseUse) => `${use.flow} ${use.by} ${phaseKey(use)}`;

const byUse = Order.mapInput(Order.String, useKey);

const distinctUses = (uses: ReadonlyArray<PhaseUse>) =>
  Arr.sort(
    Arr.dedupeWith(uses, (one, other) => useKey(one) === useKey(other)),
    byUse,
  );

const readingsOf = (
  flow: string,
  by: string,
  readings: ReadonlyArray<Reading>,
): ReadonlyArray<PhaseUse> =>
  readings.flatMap((reading) =>
    reading.phases
      .filter((phase) => phase !== NO_RECORD)
      .map((phase) => ({ flow, item: reading.item, phase, by })),
  );

// The phase a step of a block such as progress.advance records, as its
// document names it under with, on the item its subject is.
const namedPhaseOf = (document: FlowDocument, step: UseStep, block: Contract) =>
  Option.toArray(block.recordsInput).flatMap((input) =>
    Option.toArray(
      Option.all({
        item: Record.get(subjectItems, document.subject),
        phase: Option.filter(Record.get(step.with ?? {}, input), Predicate.isString),
      }),
    ),
  );

// What a document's sources and blocks read and record, as the catalogue
// declares them: a source's reads and what it reconciles, a block's records,
// the phase a progress.advance step names, and what a block's wakes read.
export const progressOf = (
  document: FlowDocument,
  library: Library = NO_MOLECULES,
): FlowProgress => {
  const flow = document.flow;

  const found = document.trigger.flatMap((entry) =>
    Option.toArray(Record.get(sourcesByName, entry.use)).map((source) => ({
      name: entry.use,
      source,
    })),
  );

  const used = useStepsIn(document.steps).flatMap((step) =>
    Option.toArray(blockNamed(library, step.use)).map((block) => ({ step, block })),
  );

  return {
    reads: distinctUses([
      ...found.flatMap(({ name, source }) => readingsOf(flow, name, source.reads)),
      ...used.flatMap(({ block }) =>
        readingsOf(flow, block.name, block.contributes.wakeReads ?? []),
      ),
    ]),
    records: distinctUses([
      ...used.flatMap(({ block, step }) => [
        ...block.records.map((recorded) => ({
          flow,
          item: recorded.item,
          phase: recorded.phase,
          by: block.name,
        })),
        ...namedPhaseOf(document, step, block).map((named) => ({ flow, by: block.name, ...named })),
      ]),
      ...found.flatMap(({ name, source }) =>
        source.reconciles.map((reconciled) => ({
          flow,
          item: reconciled.item,
          phase: reconciled.to,
          by: name,
        })),
      ),
    ]),
  };
};

// A phase read that no flow records, recorded that no flow reads though a
// source the SDK has would, or recorded on an item of a kind it isn't a phase
// of, which the ledger's check would hold as an anomaly (misplaced, by the
// one catalogue both go by, Phases.misplacedOn). Certain unless some flow
// declares nothing; a misplaced one always is.
export type PhaseGap = {
  readonly gap: "unrecorded" | "unread" | "misplaced";
  readonly item: ItemKind;
  readonly phase: string;
  readonly certain: boolean;
  readonly message: string;
};

const sorted = (names: ReadonlyArray<string>) => Arr.sort(Arr.dedupe(names), Order.String);

// A verb for one or for several: "reads" or "read".
const agreeing = (count: number, one: string, several: string) =>
  Option.getOrElse(
    Option.liftPredicate(one, () => count === 1),
    () => several,
  );

// Who in which flows: "issue.handOff and issue.handOffAdopted in implement".
const whoIn = (uses: ReadonlyArray<PhaseUse>) =>
  allOf(
    sorted(uses.map((use) => use.flow)).map(
      (flow) =>
        `${allOf(sorted(uses.flatMap((use) => Arr.filter([use.by], () => use.flow === flow))))} in ${flow}`,
    ),
  );

const countOf = (uses: ReadonlyArray<PhaseUse>) =>
  new Set(uses.map((use) => `${use.flow} ${use.by}`)).size;

// The catalogue's sources and blocks that record and read each phase, whatever
// the repo's flows use: where to look for one a flow is missing.
const catalogueRecords = (item: ItemKind, phase: string) =>
  sorted([
    ...Object.values(blocksByName)
      .filter((block) =>
        block.records.some((recorded) => recorded.item === item && recorded.phase === phase),
      )
      .map((block) => block.name),
    ...Object.entries(sourcesByName)
      .filter(([, source]) =>
        source.reconciles.some((reconciled) => reconciled.item === item && reconciled.to === phase),
      )
      .map(([name]) => name),
  ]);

const holds = (readings: ReadonlyArray<Reading>, item: ItemKind, phase: string) =>
  readings.some((reading) => reading.item === item && reading.phases.some((one) => one === phase));

const catalogueReads = (item: ItemKind, phase: string) =>
  sorted([
    ...Object.entries(sourcesByName)
      .filter(([, source]) => holds(source.reads, item, phase))
      .map(([name]) => name),
    ...Object.values(blocksByName)
      .filter((block) => holds(block.contributes.wakeReads ?? [], item, phase))
      .map((block) => block.name),
  ]);

// Whether what reads a phase also finds items with no record, as
// review.requested takes a pull request a person opened: it needs nothing
// recorded to find its work.
const takesNone = (library: Library, use: PhaseUse) =>
  [
    ...Option.toArray(Record.get(sourcesByName, use.by)).flatMap((source) => source.reads),
    ...Option.toArray(blockNamed(library, use.by)).flatMap(
      (block) => block.contributes.wakeReads ?? [],
    ),
  ].some(
    (reading) =>
      reading.item === use.item &&
      reading.phases.some((phase) => phase === use.phase) &&
      reading.phases.some((phase) => phase === NO_RECORD),
  );

const groupedBy = (uses: ReadonlyArray<PhaseUse>) =>
  Arr.dedupe(uses.map(phaseKey)).map((key) => uses.filter((use) => phaseKey(use) === key));

// Gaps between what a repo's flows read and record of phases: a phase a
// flow's source or wake reads that no flow's block records nor source
// reconciles, so the flow never finds the work, unless it also finds items
// with no record; and one a flow records that no
// flow reads, where the SDK has a source that would. A phase no source reads
// is for status, and recorded freely. `undeclared` names the repo's flows
// without a document, written in TypeScript, which declare nothing: with any,
// a gap is one they may fill, not certain.
export const phaseGaps = (
  documents: ReadonlyArray<FlowDocument>,
  undeclared: ReadonlyArray<string> = [],
  library: Library = NO_MOLECULES,
): ReadonlyArray<PhaseGap> => {
  const progress = documents.map((document) => progressOf(document, library));
  const reads = progress.flatMap((each) => each.reads);
  const records = progress.flatMap((each) => each.records);
  const recorded = new Set(records.map(phaseKey));
  const isRead = new Set(reads.map(phaseKey));
  const certain = undeclared.length === 0;

  const unsure = Option.getOrElse(
    Option.liftPredicate(
      `; ${allOf(sorted(undeclared))} ${agreeing(undeclared.length, "has no document and declares nothing, so it may", "have no document and declare nothing, so one of them may")}`,
      () => !certain,
    ),
    () => "",
  );

  // The phases recorded of the item near one read, and the flows that record them.
  const near = (item: ItemKind, phase: string) => {
    const ofItem = records.filter((use) => use.item === item);
    const names = nearest(phase, sorted(ofItem.map((use) => use.phase)));

    const flows = sorted(
      ofItem.flatMap((use) => Arr.filter([use.flow], () => names.includes(use.phase))),
    );

    return Option.map(
      Option.liftPredicate(names, (found) => found.length > 0),
      (found) =>
        `; did you mean ${oneOf(found)}, which ${allOf(flows)} ${agreeing(flows.length, "records", "record")}?`,
    );
  };

  const unrecorded = groupedBy(
    reads.filter((use) => !recorded.has(phaseKey(use)) && !takesNone(library, use)),
  ).flatMap((uses) =>
    Option.toArray(Arr.head(uses)).map(({ item, phase }): PhaseGap => {
      const recorders = catalogueRecords(item, phase);

      const where = Option.getOrElse(
        Option.liftPredicate(
          `: ${allOf(recorders)} ${agreeing(recorders.length, "records", "record")} it`,
          () => recorders.length > 0,
        ),
        () => "",
      );

      return {
        gap: "unrecorded",
        item,
        phase,
        certain,
        message: `${whoIn(uses)} ${agreeing(countOf(uses), "reads", "read")} the ${item} phase ${phase}, but no flow records it${where}${Option.getOrElse(near(item, phase), () => "")}${unsure}`,
      };
    }),
  );

  const unread = groupedBy(records.filter((use) => !isRead.has(phaseKey(use)))).flatMap((uses) =>
    Option.toArray(Arr.head(uses)).flatMap(({ item, phase }) => {
      const readers = catalogueReads(item, phase);

      return Arr.filter(
        [
          {
            gap: "unread" as const,
            item,
            phase,
            certain,
            message: `${whoIn(uses)} ${agreeing(countOf(uses), "records", "record")} the ${item} phase ${phase}, but no flow reads it: ${allOf(readers)} ${agreeing(readers.length, "reads", "read")} it${unsure}`,
          },
        ],
        () => readers.length > 0,
      );
    }),
  );

  const misplaced = groupedBy(records).flatMap((uses) =>
    Option.toArray(Arr.head(uses)).flatMap(({ item, phase }) =>
      Option.toArray(misplacedOn(item, phase)).map((why): PhaseGap => ({
        gap: "misplaced",
        item,
        phase,
        certain: true,
        message: `${whoIn(uses)} ${agreeing(countOf(uses), "records", "record")} ${phase} on a ${item}, but ${why}: the ledger's check holds such a record as an anomaly`,
      })),
    ),
  );

  return [...unrecorded, ...unread, ...misplaced];
};

const eventKey = (waking: WakingEvent) => printJson(eventJson(waking));

// The GitHub events that can change what a document's trigger finds, as the
// catalogue declares them: its sources' and its blocks' wakes'; and whether
// it reads phases, so a phase event wakes it too (events.ts). A compiled
// flow carries them.
export const eventsOf = (document: FlowDocument, library: Library = NO_MOLECULES): FlowEvents => {
  const found = document.trigger.flatMap((entry) =>
    Option.toArray(Record.get(sourcesByName, entry.use)),
  );

  const used = useStepsIn(document.steps).flatMap((step) =>
    Option.toArray(blockNamed(library, step.use)),
  );

  return {
    events: Arr.dedupeWith(
      [
        ...found.flatMap((source) => source.events),
        ...used.flatMap((block) => block.contributes.wakeEvents ?? []),
      ],
      (one, other) => eventKey(one) === eventKey(other),
    ),
    readsPhases: progressOf(document, library).reads.length > 0,
  };
};

// A molecule's body: its steps, as a generated module runs them.
export const emitMoleculeSteps = (
  steps: ReadonlyArray<Step>,
  indent: string,
  library: Library = NO_MOLECULES,
) =>
  emitSteps(
    {
      remembered: {},
      parkable: new Set(),
      settles: false,
      library,
      inRepeat: false,
      passing: NO_PASSING,
      flow: "",
    },
    steps,
    "steps",
    "Option.none()",
    indent,
  );

// A molecule's steps as plan nodes, which a chart expands its call into.
export const planOfSteps = (steps: ReadonlyArray<Step>, library: Library) =>
  planStepsWith(library)(steps, "steps");
