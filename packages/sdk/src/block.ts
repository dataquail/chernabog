// What a block is, and the values blocks pass each other, each typed by what it
// means. See blocks.ts for the blocks.

import {
  activity,
  describeError,
  type DoctorCheck,
  type FlowError,
  type FlowLabel,
  type Json,
  type Markers,
  NeedsHuman,
  NothingCommitted,
  type Repo,
  type ReportedError,
  Skip,
  StepFailed,
  StepRunner,
  type TriggeredFlow,
  type TriggerServices,
  type WorkItem,
} from "@chernabog/core";
import * as Brand from "effect/Brand";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import type { WakingEvent } from "./events.ts";
import * as Implement from "./implement.ts";
import { type Reading, type Recorded, type SourceProgress } from "./phases.ts";
import type { FlowSettings } from "./settings.ts";

// What a scope's failures can tell a person beyond why: what the run got to.
export type FailureContext = { pr: Option.Option<PullRequestNumber> };

export type IssueNumber = number & Brand.Brand<"IssueNumber">;

export const IssueNumber = Brand.nominal<IssueNumber>();

export type PullRequestNumber = number & Brand.Brand<"PullRequestNumber">;

export const PullRequestNumber = Brand.nominal<PullRequestNumber>();

export type BranchName = string & Brand.Brand<"BranchName">;

export const BranchName = Brand.nominal<BranchName>();

export type BaseBranch = string & Brand.Brand<"BaseBranch">;

export const BaseBranch = Brand.nominal<BaseBranch>();

export type WorktreePath = string & Brand.Brand<"WorktreePath">;

export const WorktreePath = Brand.nominal<WorktreePath>();

// That the agent committed its work, that a branch was pushed, and that a
// review approved.
export class Committed extends Schema.TaggedClass<Committed, { readonly brand: "Committed" }>()(
  "Committed",
  {},
) {}

export class Pushed extends Schema.TaggedClass<Pushed, { readonly brand: "Pushed" }>()(
  "Pushed",
  {},
) {}

export class Approved extends Schema.TaggedClass<Approved, { readonly brand: "Approved" }>()(
  "Approved",
  {},
) {}

// A pull request a step can name, by the number it can only be.
export const pullRequestRef = <A extends Implement.PullRequestRef>(ref: A) => ({
  ...ref,
  number: PullRequestNumber(ref.number),
});

// Claim always settles a base; only a run claimed before bases resumes with none.
export const onBase = (base: Option.Option<BaseBranch>) =>
  Option.match(base, { onNone: () => ({}), onSome: (branch) => ({ base: branch }) });

// The line of work a step runs on beside others, which its step names carry:
// `implement#task-12`.
export type LaneId = string & Brand.Brand<"LaneId">;

export const LaneId = Brand.nominal<LaneId>();

export const inLane = (lane?: LaneId) =>
  Option.match(Option.fromUndefinedOr(lane), { onNone: () => ({}), onSome: (id) => ({ id }) });

// The agent session a lane's fixes resume, or this run's.
export const laneSession = (lane?: LaneId) =>
  Option.match(Option.fromUndefinedOr(lane), {
    onNone: () => Effect.succeed(Implement.thisRunsSession),
    onSome: (id) => Implement.sessionFor({ id }),
  });

// Any number of days, as a block's wait is written.
export type Days = `${number} days`;

// What a failure comes to, as an organism says it of a step or a scope of
// steps (ADR 25, decision 2):
// - person: a person is told why, and the enclosing scope ends needing them;
// - told: a person already knows, and the enclosing scope ends needing them;
// - skip: nothing is left to do, and the enclosing scope ends skipped;
// - fail: the enclosing scope ends failed.
export type Disposition = "person" | "told" | "skip" | "fail";

type Tagged = { readonly _tag: string };

type Tags<E> = E extends Tagged ? E["_tag"] : never;

export type Failures<E> = { readonly [Tag in Tags<E>]: Disposition };

// The errors an atom can fail with, each by its tag. It settles none of them:
// what each means is the organism's. `Listed` must name every one of E's tags,
// so a listing never leaves out an error a document would then not say.
export type Raises<E, Listed extends ReadonlyArray<string> = ReadonlyArray<Tags<E>>> = Listed &
  ([Exclude<Tags<E>, Listed[number]>] extends [never]
    ? unknown
    : { readonly unlisted: Exclude<Tags<E>, Listed[number]> });

// The inner blocks each error came out of, innermost last, as a molecule's
// calls record them: settling it at the organism names where it failed
// (`implement.attempt/change.publish/branch.push`), not just the molecule.
const raisedFrom = new WeakMap<object, string>();

const pathOf = <E>(error: E) =>
  Option.flatMap(Option.liftPredicate(error, Predicate.isObject), (each) =>
    Option.fromUndefinedOr(raisedFrom.get(each)),
  );

// A molecule's call of a block: each error it raises records the block,
// under the blocks it passed through on the way out.
export const raisedIn = <A, E, R>(block: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (Predicate.isObject(error)) {
          raisedFrom.set(
            error,
            Option.match(pathOf(error), {
              onNone: () => block,
              onSome: (inner) => `${block}/${inner}`,
            }),
          );
        }
      }),
    ),
  );

// A block's failure on its way to a person. The scope around the blocks tells
// them, since what it can tell them depends on what the run got to.
export class ToPerson extends Schema.TaggedError<ToPerson, { readonly brand: "ToPerson" }>()(
  "ToPerson",
  { reason: Schema.String },
) {}

// A person already told why the run stopped: an atom that labelled and
// commented before it failed raises this, never NeedsHuman, so an organism
// can say told of it and person of a NeedsHuman nobody has been told of.
export class PersonTold extends Schema.TaggedError<PersonTold, { readonly brand: "PersonTold" }>()(
  "PersonTold",
  { reason: Schema.String },
) {}

// What an atom raises for a NeedsHuman that comes after it told a person:
// `Effect.catchTag("NeedsHuman", toldPerson)`.
export const toldPerson = (told: NeedsHuman) =>
  Effect.fail(new PersonTold({ reason: told.reason }));

const reasonOf = (error: Tagged) => {
  // Each says why in its reason; its message, as an Error's, is empty.
  if (error instanceof NeedsHuman || error instanceof Skip || error instanceof PersonTold) {
    return error.reason;
  }

  if (error instanceof NothingCommitted) {
    return `the agent finished without committing anything on ${error.branch}`;
  }

  return describeError(error);
};

const told = (error: Tagged) => {
  if (error instanceof NeedsHuman) {
    return error;
  }

  return new NeedsHuman({ reason: reasonOf(error) });
};

const skipped = (error: Tagged) => {
  if (error instanceof Skip) {
    return error;
  }

  return new Skip({ reason: reasonOf(error) });
};

const failed = (block: string, error: Tagged) => {
  if (error instanceof StepFailed) {
    return error;
  }

  const step = Option.match(pathOf(error), {
    onNone: () => block,
    onSome: (inner) => `${block}/${inner}`,
  });

  return new StepFailed({ step, message: reasonOf(error) });
};

const settled = (block: string, error: Tagged, disposition: Disposition): FlowError | ToPerson => {
  switch (disposition) {
    case "person":
      return new ToPerson({ reason: reasonOf(error) });
    case "told":
      return told(error);
    case "skip":
      return skipped(error);
    case "fail":
      return failed(block, error);
  }
};

// The fields of a flow's settings a block reads, none of which needs a service.
export type SettingsFields = {
  readonly [key: string]: Schema.Top & {
    readonly DecodingServices: never;
    readonly EncodingServices: never;
  };
};

// What using a block adds to its flow, unasked.
export type Contribution = {
  readonly settings?: SettingsFields;
  readonly labels?: ReadonlyArray<FlowLabel>;
  // Labels named by the flow's settings, as a repo may rename them.
  readonly namedLabels?: ReadonlyArray<Effect.Effect<FlowLabel, never, FlowSettings | Repo>>;
  readonly doctor?: ReadonlyArray<DoctorCheck>;
  // A source added to the flow's trigger for the block's waits. A park ends
  // its run (ADR 23, decision 2), so nothing wakes a parked run: what counts
  // is a source that offers the item from its parked phase record, so a new
  // run takes it up, as implement.awaitReady's Implement.readied does. A
  // wake-only source here (its items `wakeOnly`), as pr.land's and
  // plan.awaitAnswer's are, starts nothing; they're kept, deprecated (#694),
  // so a document that uses those blocks still validates.
  readonly wakes?: TriggeredFlow["trigger"];
  // The phases its wakes read, as a source declares what it reads.
  readonly wakeReads?: ReadonlyArray<Reading>;
  // The GitHub events that settle the wait its wakes look for, so the flow
  // runs on them in CI (events.ts).
  readonly wakeEvents?: ReadonlyArray<WakingEvent>;
  readonly ownWork?: boolean;
};

const DispositionTable = Schema.Record(
  Schema.String,
  Schema.Literals(["person", "told", "skip", "fail"]),
);

const InputNeeds = Schema.Record(Schema.String, Schema.Literals(["required", "optional"]));

const dispositionsOf = Schema.decodeUnknownSync(DispositionTable);

// Settles each failure of an organism's step as the organism says, by the
// table its document's scopes add up to at the step. `tsc` holds the table to
// name every error the step can raise, and no other.
export const settle = <A, E extends Tagged, R>(
  step: string,
  effect: Effect.Effect<A, E, R>,
  table: Failures<NoInfer<E>>,
): Effect.Effect<A, FlowError | ToPerson, R> => {
  const said = dispositionsOf(table);

  return effect.pipe(
    Effect.mapError((error) =>
      settled(
        step,
        error,
        Option.getOrElse(Record.get(said, error._tag), (): Disposition => "fail"),
      ),
    ),
  );
};

const inputNeedsOf = Schema.decodeUnknownSync(InputNeeds);

const Kinds = Schema.Record(Schema.String, Schema.String);

const kindsOf = Schema.decodeUnknownSync(Kinds);

const outputKindsOf = Schema.decodeUnknownSync(Schema.Union([Schema.String, Kinds]));

const opensOf = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Array(Schema.String)));

// How a block that parks is taken up by a run of a document that parked in it
// (ADR 0021, decision 4). A park is a phase boundary: the run that takes the
// item up reads only the record and the world, so the block's output, which is
// all the steps after it may read, is what it records (its facts), worked out
// again from there.
// - site: the phase it parks on (Phases.PARKS), which says where the run
//   that takes the item up starts.
// - offers: the items parked there that a run of `flow` may take up, built
//   from each record's thread and data, routed as its source routes them,
//   and held, with why, while what it waits on hasn't settled.
// - takeUp: the block's output for a run that takes such an item up, from
//   the record and the world, waiting on as it would have. `fixed` is what the
//   document gives it under `with`.
// - round: the round of the document's repeat the item parked in, for a block
//   that parks in one.
// - pullRequest: the pull request a failure taking the wait up tells a
//   person of, on a subject whose failures can say one.
// - polls: whether, where a run can't take it up, as in a forEach's lanes,
//   it waits inside the run instead. One that doesn't may only be where a run
//   can.
export type Parks<Input, Output, E, R> = {
  readonly site: string;
  readonly offers: (
    flow: string,
  ) => Effect.Effect<ReadonlyArray<WorkItem>, FlowError | ReportedError, TriggerServices>;
  readonly takeUp: (item: WorkItem, fixed: Partial<Input>) => Effect.Effect<Output, E, R>;
  readonly round?: (item: WorkItem) => Option.Option<number>;
  readonly pullRequest?: (item: WorkItem) => Option.Option<PullRequestNumber>;
  readonly polls: boolean;
};

// What a block gives, as a listing says it: a word for a value, or a word for
// each field. It must name every field the block's output has, and no others.
type OutputKinds<Output> = [Output] extends [string | number | boolean | void]
  ? string
  : { readonly [Field in keyof Output]-?: string };

type BlockSpec<Input, Output, E, R, Outcomes> = {
  readonly name: string;
  // What it does, for someone choosing blocks.
  readonly about: string;
  // What each input takes, each output gives and each outcome binds, for the
  // same. The compiler makes these name exactly what the block has.
  readonly inputKinds: { readonly [Name in keyof Input]-?: string };
  readonly outputKinds: OutputKinds<NoInfer<Output>>;
  readonly outcomeKinds: { readonly [Name in keyof NoInfer<Outcomes>]: string };
  // The inputs a document gives as a fixed value, under `with`, rather than
  // wiring them to an earlier step's output, under `in`.
  readonly fixed?: ReadonlyArray<keyof Input & string>;
  // The inputs a document may give either way: a fixed value under `with`, or
  // an earlier step's output under `in`.
  readonly either?: ReadonlyArray<keyof Input & string>;
  // The blocks that, on a path with both, must run after this one.
  readonly before?: ReadonlyArray<string>;
  // The blocks that must already have run on any path to this one.
  readonly needs?: ReadonlyArray<string>;
  // What this leaves to be done on any path that goes on to finish well, and
  // what it does of that. A path that ends with a person is excused.
  readonly opens?: ReadonlyArray<string>;
  readonly closes?: ReadonlyArray<string>;
  // What taking an outcome leaves to be done, the same way.
  readonly opensOn?: { readonly [Name in keyof NoInfer<Outcomes>]?: ReadonlyArray<string> };
  // Each input and whether a document must wire it. An input it needn't wire
  // has a default.
  readonly inputs: { readonly [Name in keyof Input]-?: "required" | "optional" };
  readonly run: (input: Input) => Effect.Effect<Output, E, R>;
  // The branches a document can take on the block's output, each the value it
  // binds there, or none when the output didn't take it.
  readonly outcomes: Outcomes;
  // The outcomes a document must say what to do about.
  readonly mustRoute: ReadonlyArray<keyof Outcomes & string>;
  // Whether the block waits, so a loop through it doesn't spin.
  readonly waits?: boolean;
  // The input its round is wired to, for a block that bounds a repeat's
  // rounds (ADR 25, decision 12): it fails once that round passes a limit, so
  // a repeat with it on every way to `next` is bounded.
  readonly boundsRounds?: keyof Input & string;
  // For a block that claims its run's item (ADR 25, decision 13): the
  // subject's item it claims, and how a run that takes a park up takes the
  // claim again, keeping its markers on `keepOn` too, as the claim did.
  readonly claims?: Claims;
  // The outcomes that changed something, so a loop taking one doesn't spin.
  readonly progressOn?: ReadonlyArray<keyof Outcomes & string>;
  // The outcome it comes to when it changed nothing: any other way past it,
  // a loop doesn't spin.
  readonly progressUnless?: keyof Outcomes & string;
  // Whether every run comes to one of the outcomes, so a document whose
  // branches all end has nothing after the block.
  readonly exhaustive?: boolean;
  // The groups of step names its run uses that another block's also does, or
  // its own name when none are shared, and none for a block that runs no step.
  // A second use of a step name replays the first's result instead of doing
  // the work, so no path takes a group twice, and a block that runs steps in a
  // loop's rounds or beside others must carry the round or the lane in them.
  readonly stepNames?: ReadonlyArray<string>;
  // The subjects it suits, for a block whose inputs can't show them: one that
  // reads its run's work item itself, or leans on what only a subject's scope
  // does, such as letting its claim go. It suits none of the others, even
  // where what it takes could be wired; see suits.ts.
  readonly suits?: ReadonlyArray<string>;
  // The phases it may record on its way out, for the check across a repo's
  // flows and for listings: see phases.ts.
  readonly records?: ReadonlyArray<Recorded>;
  // The fixed input naming a phase it records on the run's item, for a block
  // that records the phase its document names: progress.advance.
  readonly recordsInput?: keyof Input & string;
  // For a block that parks: how a document's run takes its wait up (resume.ts).
  readonly parks?: Parks<Input, Output, E, R>;
  readonly contributes: Contribution;
};

// What a claiming block claims, and how a run that takes the item up after a
// park takes the claim again (Resume.claimAgainKeeping): it re-takes only the
// claim ref and the markers, and binds nothing.
export type Claims = {
  readonly item: string;
  readonly keepOn: ReadonlyArray<Markers.Ending>;
};

// Where a flow's work comes from.
export type Source = {
  readonly trigger: TriggeredFlow["trigger"];
  readonly contributes: Contribution;
  // The GitHub events that can change what it finds, and whether it reads
  // phases, so a phase event wakes its flow too: what defineSource declares,
  // for the flow assembled from it to carry.
  readonly events?: ReadonlyArray<WakingEvent>;
  readonly readsPhases?: boolean;
  // The phases it reads, as defineSource declares them, for the ledger's
  // check to hold an anomaly on one by (ledger-check.ts).
  readonly reads?: ReadonlyArray<Reading>;
};

// What a source declares beside what it finds: the phases it reads of its
// items, none when it decides by what GitHub says alone, and the GitHub
// events that can change what it finds (events.ts).
export type SourceDeclarations = Partial<SourceProgress> & {
  readonly events: ReadonlyArray<WakingEvent>;
};

// A source, by the name a document uses it by, the subject of the work items
// it finds, and what it declares.
export const defineSource = <Subject extends string, Input extends ReadonlyArray<unknown>>(
  name: string,
  subject: Subject,
  find: (...input: Input) => Source,
  declared: SourceDeclarations,
) => {
  const reads = declared.reads ?? [];

  return {
    name,
    subject,
    find: (...input: Input): Source => ({
      ...find(...input),
      events: declared.events,
      readsPhases: reads.length > 0,
      reads,
    }),
    reads,
    reconciles: declared.reconciles ?? [],
    events: declared.events,
  };
};

type Named = { readonly [key: string]: { readonly name: string } };

// What a document can use by name, gathered from the files that define it, a
// file at a time. Spreading the files together would let a later file's entry
// quietly replace an earlier one's, so a document compiled against a block its
// author didn't mean; a name defined twice, or kept under a key other than its
// own, is refused instead, when the module loads.
export type Gathered<Entries> = {
  readonly entries: Entries;
  readonly and: <More extends Named>(file: string, more: More) => Gathered<Entries & More>;
};

// What a catalogue gets wrong, refused the way a block's tables are: by
// decoding, when the module loads.
const refuseMistakes = Schema.decodeUnknownSync(
  Schema.Array(Schema.String).pipe(
    Schema.check(
      Schema.makeFilter(
        (mistakes: ReadonlyArray<string>) => mistakes.length === 0 || mistakes.join("; "),
      ),
    ),
  ),
);

const gatherOnto = <Before extends Named, Entries extends Named>(
  kind: string,
  where: ReadonlyMap<string, string>,
  before: Before,
  file: string,
  entries: Entries,
): Gathered<Before & Entries> => {
  const found = new Map(where);
  const mistakes: Array<string> = [];

  for (const [key, entry] of Object.entries(entries)) {
    if (entry.name !== key) {
      mistakes.push(
        `${kind} "${key}" in ${file} is named "${entry.name}"; its key must be its name`,
      );
    }

    const earlier = Option.fromUndefinedOr(found.get(key));

    if (Option.isSome(earlier)) {
      mistakes.push(`${kind} "${key}" is defined twice: in ${earlier.value} and in ${file}`);
    }

    found.set(key, file);
  }

  refuseMistakes(mistakes);

  const all = { ...before, ...entries };

  return {
    entries: all,
    and: (next, more) => gatherOnto(kind, found, all, next, more),
  };
};

export const gather = <Entries extends Named>(kind: string, file: string, entries: Entries) =>
  gatherOnto(kind, new Map(), {}, file, entries);

type OutcomeReaders<Output> = {
  readonly [Name in string]: (output: Output) => Option.Option<unknown>;
};

// What a document's checks read of a block, an atom or a molecule alike (ADR
// 25): all but its run and how a run takes its wait up. An atom's is written
// in its spec; a molecule's is worked out from its body. Each field is as wide
// as any block's, so the compiler reads the two the same way.
export type Contract = {
  readonly name: string;
  readonly about: string;
  // The errors it can fail with, by tag, which its organism says the meaning
  // of (ADR 25, decision 2).
  readonly raises: ReadonlyArray<string>;
  readonly inputKinds: { readonly [input: string]: string };
  readonly outputKinds: string | { readonly [field: string]: string };
  readonly outcomeKinds: { readonly [outcome: string]: string };
  readonly fixed: ReadonlyArray<string>;
  readonly either: ReadonlyArray<string>;
  readonly before: ReadonlyArray<string>;
  readonly needs: ReadonlyArray<string>;
  // What it leaves to do on every way out, and what only an outcome leaves.
  readonly opens: ReadonlyArray<string>;
  readonly opensOn: { readonly [outcome: string]: ReadonlyArray<string> };
  // What it does on every way out, and what only an outcome does.
  readonly closes: ReadonlyArray<string>;
  readonly closesOn: { readonly [outcome: string]: ReadonlyArray<string> };
  readonly inputs: { readonly [input: string]: "required" | "optional" };
  // Each outcome: an atom's reader of its output, or that a molecule has it.
  readonly outcomes: {
    readonly [outcome: string]: true | ((output: never) => Option.Option<unknown>);
  };
  readonly mustRoute: ReadonlyArray<string>;
  readonly exhaustive: boolean;
  readonly waits: boolean;
  // The input a round limit's round is wired to; none for any other block.
  readonly boundsRounds: Option.Option<string>;
  // What it claims, for a block that claims its run's item; none otherwise.
  readonly claims: Option.Option<Claims>;
  readonly progressOn: ReadonlyArray<string>;
  readonly progressUnless: Option.Option<string>;
  readonly stepNames: ReadonlyArray<string>;
  readonly suits: Option.Option<ReadonlyArray<string>>;
  readonly records: ReadonlyArray<Recorded>;
  readonly recordsInput: Option.Option<string>;
  readonly contributes: Contribution;
};

const described = <Input, Output, E extends Tagged, R, Outcomes>(
  spec: BlockSpec<Input, Output, E, R, Outcomes> & { readonly raises: Raises<E> },
) => ({
  name: spec.name,
  // The errors it can fail with, by tag, which its document's organism says
  // the meaning of (ADR 25, decision 2).
  raises: [...new Set(spec.raises)].toSorted(),
  about: spec.about,
  inputKinds: kindsOf(spec.inputKinds),
  outputKinds: outputKindsOf(spec.outputKinds),
  outcomeKinds: kindsOf(spec.outcomeKinds),
  fixed: (spec.fixed ?? []).map(String),
  either: (spec.either ?? []).map(String),
  before: spec.before ?? [],
  needs: spec.needs ?? [],
  opens: spec.opens ?? [],
  closes: spec.closes ?? [],
  // An atom closes what it closes however it comes out.
  closesOn: {},
  opensOn: opensOf(spec.opensOn ?? {}),
  inputs: inputNeedsOf(spec.inputs),
  outcomes: spec.outcomes,
  mustRoute: spec.mustRoute,
  exhaustive: spec.exhaustive === true,
  waits: spec.waits === true,
  boundsRounds: Option.fromUndefinedOr(spec.boundsRounds),
  claims: Option.fromUndefinedOr(spec.claims),
  progressOn: spec.progressOn ?? [],
  progressUnless: Option.fromUndefinedOr(spec.progressUnless),
  stepNames: spec.stepNames ?? [spec.name],
  suits: Option.fromUndefinedOr(spec.suits),
  records: spec.records ?? [],
  recordsInput: Option.fromUndefinedOr(spec.recordsInput),
  contributes: spec.contributes,
});

// How a document's run takes a parked wait up: as the block says, its errors
// passed through, typed, for the organism to settle.
const parksOf = <Input, Output, E, R>(parks: Option.Option<Parks<Input, Output, E, R>>) =>
  Option.map(parks, (each) => ({
    site: each.site,
    offers: each.offers,
    takeUp: (item: WorkItem, fixed: Partial<Input>) => each.takeUp(item, fixed),
    round: Option.fromUndefinedOr(each.round),
    pullRequest: Option.fromUndefinedOr(each.pullRequest),
    polls: each.polls,
  }));

// A flow compiled by an SDK from before atoms passes each step's failures
// beside its input, for the block to settle; an atom settles none, so such a
// flow would leave them unsaid.
const settledByOlderFlow = (older: ReadonlyArray<object>) =>
  older.some((overrides) => Object.keys(overrides).length > 0);

const COMPILED_BEFORE_ATOMS =
  "this flow was compiled by an older SDK, whose blocks settled their own failures; run chernabog recipes compile";

// An atom (ADR 25): it fails with the typed errors it lists under `raises`
// and settles none of them, so the organism that uses it, directly or through
// a molecule, says what each means.
export const defineAtom = <
  Input,
  Output,
  E extends Tagged,
  R,
  const Outcomes extends OutcomeReaders<Output>,
  const Listed extends ReadonlyArray<Tags<NoInfer<E>>>,
>(
  spec: BlockSpec<Input, Output, E, R, Outcomes> & {
    readonly raises: Raises<NoInfer<E>, Listed>;
  },
) => ({
  ...described(spec),
  parks: parksOf(Option.fromUndefinedOr(spec.parks)),
  run: (input: Input, ...older: ReadonlyArray<object>) =>
    Effect.suspend(() => {
      if (settledByOlderFlow(older)) {
        return Effect.die(new Error(COMPILED_BEFORE_ATOMS));
      }

      return spec.run(input);
    }),
});

// What a document says each failure of a stage means: a stage has no table of
// its own. Exit 78 is Skip; any other failure is StepFailed.
export type StageFailures = { readonly Skip: Disposition; readonly StepFailed: Disposition };

// What names a stage's step beside its name: the round of a loop it runs in,
// `find-work-2`, or the lane, `find-work#task-12`.
export type StageKey = { readonly round?: number; readonly lane?: LaneId };

const stageStep = (name: string, key: StageKey) =>
  [
    name,
    ...Option.toArray(Option.fromUndefinedOr(key.round)).map((round) => `-${round}`),
    ...Option.toArray(Option.fromUndefinedOr(key.lane)).map((lane) => `#${lane}`),
  ].join("");

const stageDisposition = (failures: StageFailures, error: FlowError): Disposition => {
  if (error instanceof Skip) {
    return failures.Skip;
  }

  if (error instanceof StepFailed) {
    return failures.StepFailed;
  }

  // A stage's process can't ask for a person; an activity's own can.
  return "told";
};

// Runs a step of the repo's own from .chernabog/stages/, as a document does:
// its input, typed by the stage's schema, crosses to its process as JSON, and
// what it prints comes back checked against its output schema. Each failure
// comes to what the document says.
export const runStage = <I, O>(
  name: string,
  stage: { readonly input: Schema.Codec<I, Json>; readonly output: Schema.Codec<O, Json> },
  input: NoInfer<I>,
  failures: StageFailures,
  key: StageKey,
) =>
  activity(
    stageStep(name, key),
    Effect.gen(function* () {
      const encoded = yield* Schema.encodeEffect(stage.input)(input).pipe(
        Effect.mapError(
          (issue) => new StepFailed({ step: name, message: `input: ${issue.message}` }),
        ),
      );

      const raw = yield* StepRunner.use((runner) => runner.run(name, encoded));

      return yield* Schema.decodeEffect(stage.output)(raw).pipe(
        Effect.mapError(
          (issue) => new StepFailed({ step: name, message: `output: ${issue.message}` }),
        ),
      );
    }),
    stage.output,
  ).pipe(Effect.mapError((error) => settled(name, error, stageDisposition(failures, error))));
