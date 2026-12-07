// How a run of a flow document takes up an item where a run before it parked
// (ADR 0021, decision 4; ADR 25, decision 11). Only an organism parks, at a
// `park` step: the run records the park's phase on its item, with what the
// park carries, and ends there. The document's source of parked items
// (`parkedOn`) offers the item again once the park's `until` says it
// settled, or past its `within` as expired, and holds it, with why, until
// then. The run that takes it up claims it again (`claimAgainKeeping`),
// passes the steps before the park's resume node, each standing for what was
// carried of it, and goes on from there, or runs the park's expired steps.
// A block never parks: a wait in one waits inside the run.

import {
  activity,
  Claims,
  type FlowError,
  GitHub,
  type Json,
  Markers,
  NeedsHuman,
  type PhaseRecord,
  Progress,
  Repo,
  type ReportedError,
  Run,
  Skip,
  StepFailed,
  type TriggerServices,
  type WorkItem,
} from "@chernabog/core";
import * as Arr from "effect/Array";
import type * as Brand from "effect/Brand";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as Phases from "./phases.ts";
import * as Settings from "./settings.ts";
import * as StatusLabels from "./status-labels.ts";

const JsonObject = Schema.Record(Schema.String, Schema.Json);

// Holds what claiming issue `issue` puts on it, as markers the run releases
// however it ends: the board Status to move back to, if the repo has a board,
// and the persona's assignment. Kept when the run is done, when the pull
// request carries on, and on `keepOn` too. Implement.markClaimed holds them
// before putting them on; a run that takes the issue up holds them again,
// as its own, for what the run that parked put on (claimAgainOn).
export const holdClaimMarkers = (issue: number, options: Markers.HoldOptions = {}) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const board = yield* Settings.board;
    const keepOn: ReadonlyArray<Markers.Ending> = ["done", ...(options.keepOn ?? [])];

    for (const found of Option.toArray(board)) {
      yield* Markers.hold(
        Markers.boardStatus,
        { number: issue, status: found.readyStatus },
        { keepOn },
      );
    }

    yield* Markers.hold(
      Markers.assignment,
      { number: issue, login: yield* github.login },
      { keepOn },
    );

    return board;
  });

// The issue `item` names, if it names one.
const issueNumber = (item: string) =>
  Option.map(Option.fromNullOr(/^issue-(\d+)$/.exec(item)), (found) => Number(found[1]));

// A run that takes `item` up claims it again, as the run that parked held it
// until it ended: it takes the claim ref back, and says nothing on the item,
// which the parked run's claim did already. What that claim put on an issue,
// the persona's assignment and the board Status, the parked run kept for this
// one; this run holds them again (holdClaimMarkers, with `keepOn` as the claim
// gave it), so its ending lets them go as the parked run's would have.
export const claimAgainOn = (item: string, options: Markers.HoldOptions = {}) =>
  activity(
    "claim-again",
    Effect.gen(function* () {
      const claimed = yield* StatusLabels.acquire(item);

      if (!claimed.acquired) {
        return yield* new Skip({
          reason: `${item} is already claimed (${Claims.describeHolder(item, claimed.holder)})`,
        });
      }

      for (const issue of Option.toArray(issueNumber(item))) {
        yield* holdClaimMarkers(issue, options);
      }
    }),
  );

// claimAgainOn the item a document's run records on, which for an issue is
// its claim's, for a claim that kept its markers on `keepOn` too, as
// hybrid.claim does on failed.
export const claimAgainKeeping = (keepOn: ReadonlyArray<Markers.Ending>) =>
  Effect.gen(function* () {
    for (const item of Option.toArray(yield* Phases.RecordedOn)) {
      yield* claimAgainOn(item, { keepOn });
    }
  });

// An organism's park (ADR 25, decision 11). A `park` step records its phase
// on the run's item, with the values it carries as the record's data, and
// ends the run there. The document's source offers the item again once the
// park's `until` reader says it settled, or past `within` from the first
// park on the phase, as expired. The run that takes it up starts at the
// park's resume node with each carried value bound at its own name, or runs
// the park's expired steps. One body of code serves both: the steps before
// the resume node don't run again (`skips`), and stand for what they carry
// (`restore`).

// What a value a park carries may be: ids and scalars, which encode to JSON
// and mean the same in another run, lists of them, options of those, a
// record of those, such as an agent session (its id, its adapter, whether a
// person is in it), which a fix after the park resumes, and a block's proof
// that something happened before the park (block.ts's Committed, Pushed,
// Approved), which holds nothing but its tag.
type Scalar = string | number | boolean;

type Plain = Scalar | ReadonlyArray<Scalar>;

type Field = Plain | Option.Option<Plain>;

type Proof = { readonly _tag: "Committed" | "Pushed" | "Approved" };

export type Carryable = Field | Proof | { readonly [field: string]: Field };

// A value local to the run that made it, which another run can't use: it
// makes its own again. A worktree's path (block.ts's WorktreePath), by its brand.
type LocalToRun = Brand.Brand<"WorktreePath">;

// Whether a value is local to the run, or a record with a field that is.
type HoldsLocal<V> = V extends LocalToRun
  ? true
  : V extends Option.Option<unknown> | ReadonlyArray<unknown>
    ? false
    : V extends object
      ? true extends { [K in keyof V]: V[K] extends LocalToRun ? true : false }[keyof V]
        ? true
        : false
      : false;

export type Carried<V> = HoldsLocal<V> extends true ? never : V extends Carryable ? V : never;

// A carried field as JSON: an option tagged, so it reads back as one.
const encodeField = (value: Field): Json => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: (): Json => ({ $option: "none" }),
      onSome: (inner): Json => ({ $option: "some", value: inner }),
    });
  }

  return value;
};

const isRecord = (value: Carryable): value is { readonly [field: string]: Field } =>
  Predicate.isObject(value) && !Option.isOption(value) && !Array.isArray(value);

// A carried value as JSON: a record field by field, under `$record`, so it
// reads back as one.
const encodeCarried = (value: Carryable): Json => {
  if (isRecord(value)) {
    return {
      $record: Object.fromEntries(
        Object.entries(value).map(([field, inner]) => [field, encodeField(inner)]),
      ),
    };
  }

  return encodeField(value);
};

const CarriedOption = Schema.Union([
  Schema.Struct({ $option: Schema.Literal("none") }),
  Schema.Struct({ $option: Schema.Literal("some"), value: Schema.Json }),
]);

const CarriedRecord = Schema.Struct({ $record: Schema.Record(Schema.String, Schema.Json) });

// What a run that passed a step has of it: a carried value, an option it
// carried, or an object of the fields it carried.
export type Restored = Json | Option.Option<Json> | RestoredObject;

export type RestoredObject = { readonly [field: string]: Restored };

const decodeField = (json: Json): Restored =>
  Option.match(Schema.decodeUnknownOption(CarriedOption)(json), {
    onNone: () => json,
    onSome: (tagged) => {
      if (tagged.$option === "none") {
        return Option.none();
      }

      return Option.some(tagged.value);
    },
  });

const decodeCarried = (json: Json): Restored =>
  Option.match(Schema.decodeUnknownOption(CarriedRecord)(json), {
    onNone: () => decodeField(json),
    onSome: (carried) =>
      Object.fromEntries(
        Object.entries(carried.$record).map(([field, inner]) => [field, decodeField(inner)]),
      ),
  });

// What a park carries, each value by the reference it carries, as JSON: the
// generated code passes them typed, so a value local to the run, or one that
// isn't an id or a scalar, is refused by tsc.
export const carry = <T extends { readonly [reference: string]: Carryable }>(values: {
  readonly [K in keyof T]: Carried<T[K]>;
}): { readonly [reference: string]: Json } =>
  Object.fromEntries(
    Object.entries<Carryable>(values).map(([reference, value]) => [
      reference,
      encodeCarried(value),
    ]),
  );

// What a work item from a park's source carries, under `park`: the phase,
// what the park carried, and whether it is past its within.
const TakenUpItem = Schema.Struct({
  park: Schema.Struct({
    phase: Schema.String,
    carried: Schema.Record(Schema.String, Schema.Json),
    expired: Schema.Boolean,
    // How long the park waits, in words, as its source read it, the team's
    // setting included: for the expired steps to say. Absent from an item
    // offered before parks said it.
    within: Schema.optionalKey(Schema.String),
  }),
});

export type TakenUp = (typeof TakenUpItem.Type)["park"];

// The park a run takes its item up from; none for a run of any other item.
export const takenUp = (item: WorkItem): Option.Option<TakenUp> =>
  Option.map(Schema.decodeUnknownOption(TakenUpItem)(item.data), (data) => data.park);

// Whether this run passes a place: it takes up a park in `resume` not
// expired, or one in `expired` past its within, which a run passes to.
export const passes = (
  taken: Option.Option<TakenUp>,
  resume: ReadonlyArray<string>,
  expired: ReadonlyArray<string>,
) =>
  Option.exists(taken, (park) => {
    if (park.expired) {
      return expired.includes(park.phase);
    }

    return resume.includes(park.phase);
  });

// Whether this run takes up one of `phases`, not expired: at their resume
// node, it stops passing and runs on.
export const resumes = (taken: Option.Option<TakenUp>, phases: ReadonlyArray<string>) =>
  passes(taken, phases, []);

// Whether this run takes `phase` up past its within, and runs its expired steps.
export const expired = (taken: Option.Option<TakenUp>, phase: string) => passes(taken, [], [phase]);

const carriedOf = (taken: Option.Option<TakenUp>) =>
  Option.match(taken, {
    onNone: (): { readonly [reference: string]: Json } => ({}),
    onSome: (park) => park.carried,
  });

// Each carried value whose reference is a field of `name`: the fields below
// it, and the value.
type Below = ReadonlyArray<readonly [ReadonlyArray<string>, Restored]>;

const nest = (below: Below): RestoredObject =>
  Object.fromEntries(
    Arr.dedupe(below.flatMap(([fields]) => fields.slice(0, 1))).map((field) => {
      const under = below.filter(([fields]) => fields[0] === field);

      return [
        field,
        Option.match(
          Arr.findFirst(under, ([fields]) => fields.length === 1),
          {
            onNone: () => nest(under.map(([fields, value]) => [fields.slice(1), value] as const)),
            onSome: ([, value]) => value,
          },
        ),
      ];
    }),
  );

const fieldsOf = (taken: Option.Option<TakenUp>, name: string): Below =>
  Object.entries(carriedOf(taken)).flatMap(([reference, json]) => {
    const [root, ...fields] = reference.split(".");

    if (root !== name || fields.length === 0) {
      return [];
    }

    return [[fields, decodeCarried(json)] as const];
  });

// What a name stands for in a run that passed the step binding it: what was
// carried of it, a value at its own path, its fields at theirs. The steps from
// the resume node read only that much of it (Compose.check); a name nothing
// was carried of is an empty object, which reads as no exit and no end.
export const restore = (taken: Option.Option<TakenUp>, name: string): Restored =>
  Option.match(Option.fromUndefinedOr(carriedOf(taken)[name]), {
    onNone: () => nest(fieldsOf(taken, name)),
    onSome: decodeCarried,
  });

// As restore, for a step whose branches always leave: the outcome they
// left, which the code after them reads.
export const restoreLeaving = (taken: Option.Option<TakenUp>, name: string, outcome: string) => ({
  ...nest(fieldsOf(taken, name)),
  $outcome: outcome,
});

// What a park's until reads at a carried reference: the value carried
// there, or a field of one carried whole.
export const carriedAt = (taken: Option.Option<TakenUp>, reference: string): Restored => {
  const [root = "", ...fields] = reference.split(".");

  return fields.reduce<Restored>(
    (value, field) =>
      Option.match(Schema.decodeUnknownOption(JsonObject)(value), {
        onNone: () => ({}),
        onSome: (object) => object[field] ?? {},
      }),
    restore(taken, root),
  );
};

// The round a run that takes a park in a repeat's round up goes on in, as
// it carried; `first` if it carried none.
export const roundOf = (taken: Option.Option<TakenUp>, first: number) =>
  Option.getOrElse(
    Option.filter(Option.fromUndefinedOr(carriedOf(taken).round), (carried): carried is number =>
      Predicate.isNumber(carried),
    ),
    () => first,
  );

// The phase a park records in its round: the phase in the first, `-n` after.
export const phaseInRound = (phase: string, inRound: Option.Option<number>) =>
  Option.match(
    Option.filter(inRound, (n) => n > 1),
    {
      onNone: () => phase,
      onSome: (n) => `${phase}-${n}`,
    },
  );

// A record on a park's phase that no organism's park wrote: no `node` names
// the park it came from. Only an earlier version of the flow writes one, a
// block's park before #855 (ADR 25, decision 11), since a phase two flows
// park on is refused at compile.
const NamesAPark = Schema.Struct({ node: Schema.String, flow: Schema.optionalKey(Schema.String) });

export const fromBefore = (found: PhaseRecord) =>
  !Option.exists(found.data, (data) => Option.isSome(Schema.decodeUnknownOption(NamesAPark)(data)));

// What a park joins: the record its item holds on the park's own phase,
// which a step of the flow wrote before it parked (plan.propose's proposed,
// with the plan as a blob), so the park keeps that record's data and blobs
// beside its own and its phase's labels stay, but not when it began, since
// the park's wait begins now; or this park's own record in the same round,
// on a run that took the park up and parks again, which it keeps as it is.
// None for any other record, which the park writes over in its round: its
// own from an earlier round included, so a repeat that parks again in a
// later round records that round, and its rounds run out.
type Joined = {
  readonly data: { readonly [key: string]: Json };
  readonly blobs: ReadonlyArray<Uint8Array>;
};

const NOTHING_JOINED: Joined = { data: {}, blobs: [] };

const isParkOf = (parkStep: { readonly flow: string; readonly node: string }, found: PhaseRecord) =>
  Option.exists(
    Option.flatMap(found.data, Schema.decodeUnknownOption(NamesAPark)),
    (data) => data.node === parkStep.node && data.flow === parkStep.flow,
  );

// The round a park's record was written in, as it carried it: the first
// for one that carried none.
const CarriedRound = Schema.Struct({
  carried: Schema.Struct({ round: Schema.Finite }),
});

const roundRecorded = (found: PhaseRecord) =>
  Option.getOrElse(
    Option.map(
      Option.flatMap(found.data, Schema.decodeUnknownOption(CarriedRound)),
      (data) => data.carried.round,
    ),
    () => 1,
  );

const joining = (
  item: string,
  parkStep: {
    readonly flow: string;
    readonly node: string;
    readonly phase: string;
    readonly round: Option.Option<number>;
  },
) =>
  Effect.gen(function* () {
    const inRound = Option.getOrElse(parkStep.round, () => 1);

    const found = Option.filter(
      yield* Progress.use((progress) => progress.read(item)),
      (there) =>
        there.phase === parkStep.phase &&
        (fromBefore(there) || (isParkOf(parkStep, there) && roundRecorded(there) === inRound)),
    );

    if (Option.isNone(found)) {
      return Option.none<Joined>();
    }

    const blobs: Array<Uint8Array> = [];

    for (const hash of found.value.blobs) {
      for (const bytes of Option.toArray(
        yield* Progress.use((progress) => progress.blob(item, hash)),
      )) {
        blobs.push(bytes);
      }
    }

    const all = Option.getOrElse(found.value.data, (): { readonly [key: string]: Json } => ({}));

    // Without its `since`, so the park records its own, now, unless this run
    // wrote the record: a step that records the phase the park joins says
    // when its wait began, as the epic's waiting record does across looks
    // again. An earlier run's or version's `since` is never the park's.
    const { since: _began, ...data } = all;

    if (`${found.value.by}` === `${(yield* Run).runId}`) {
      return Option.some<Joined>({ data: all, blobs });
    }

    return Option.some<Joined>({ data, blobs });
  }).pipe(
    Effect.mapError(
      (error) =>
        new StepFailed({
          step: `park-${parkStep.phase}`,
          message: `the record couldn't be read: ${error.message}`,
        }),
    ),
  );

// Records the park on the run's item, with the flow and the node that parked,
// the run's work item's key, which its source offers the item again under
// (a re-review's `pr-7-review-2` on the record `pr-7`), and what it carries,
// and ends the run there (Phases.park): a park on the
// phase it already holds keeps its record, so the time since the first park
// on it runs on. What it carries must fit the record, or the step fails for
// a person.
export const park = (parkStep: {
  readonly flow: string;
  readonly node: string;
  readonly phase: string;
  readonly round: Option.Option<number>;
  readonly carried: { readonly [reference: string]: Json };
}) =>
  Effect.gen(function* () {
    const phase = phaseInRound(parkStep.phase, parkStep.round);
    const step = `park-${phase}`;
    const run = yield* Run;

    // The persona that parked, by its login, so only it takes the wait up.
    const persona = yield* GitHub.use((github) => github.login).pipe(
      Effect.mapError(
        (error) =>
          new StepFailed({ step, message: `who parks couldn't be read: ${error.message}` }),
      ),
    );

    const own = {
      flow: parkStep.flow,
      node: parkStep.node,
      key: run.item.key,
      persona,
      carried: parkStep.carried,
    };

    const item = yield* Phases.RecordedOn;

    if (Option.isNone(item)) {
      return yield* new StepFailed({ step, message: "this run has no item to record its park on" });
    }

    const joined = yield* joining(item.value, parkStep);
    const data = { ...Option.getOrElse(joined, () => NOTHING_JOINED).data, ...own };

    if (!Phases.fitsAPark(data)) {
      return yield* new NeedsHuman({
        reason: `what ${phase} carries doesn't fit its record's 4 KB: carry ids and scalars, and read the rest again after the park`,
      });
    }

    const parking: Phases.Parking = Option.match(joined, {
      onNone: () => ({ item: item.value, phase, data, step }),
      // On the phase it joins, in any round, and kept while it is this
      // park's own record.
      onSome: (record) => ({
        item: item.value,
        phase: parkStep.phase,
        data,
        step,
        keeps: (there) => isParkOf(parkStep, there),
        carries: Effect.succeed({ data: {}, blobs: record.blobs }),
      }),
    });

    yield* Phases.park(parking, [parkStep.phase], step);

    return yield* new StepFailed({
      step,
      message: `${phase} woke inside its run, which a park ends`,
    });
  });

// Whether a park's until says its item may be taken up, and if not, why
// (empty once it has).
export type Settled = { readonly settled: boolean; readonly why: string };

// A run past a park's within records the park's expired phase on its item
// before anything else, so its source never offers the item again, however
// the expired steps end: done, skipped or failed alike.
export const expire = (phase: string) =>
  Effect.gen(function* () {
    for (const item of Option.toArray(yield* Phases.RecordedOn)) {
      yield* activity(`expire-${phase}`, Phases.record(item, Phases.expiredPhase(phase)));
    }
  });

// A document's parks, as its source offers their items: the flow and the
// node that parks, its phase, how long it waits, and its until, asked with
// the item and what was carried.
export type ParkedSite = {
  readonly flow: string;
  readonly node: string;
  readonly phase: string;
  // How long it waits, or how long when the team sets none of withinSetting.
  readonly within: Duration.Input;
  // The flow's duration setting that says how long it waits, when the team
  // sets it (#860).
  readonly withinSetting?: string;
  readonly until: (
    item: WorkItem,
    taken: Option.Option<TakenUp>,
  ) => Effect.Effect<Settled, ReportedError | FlowError, TriggerServices>;
};

// A park's record as it writes it, `since` added: a record on the phase that
// some other flow's park, or anything else, wrote doesn't decode as this.
const ParkData = Schema.Struct({
  since: Schema.String,
  flow: Schema.String,
  node: Schema.String,
  key: Schema.optionalKey(Schema.String),
  // The login of the persona that parked; absent from a park recorded before
  // parks named it, which its source routes by what the item says instead.
  persona: Schema.optionalKey(Schema.String),
  carried: Schema.Record(Schema.String, Schema.Json),
});

// What `site` carried, from a record its own park wrote; none for any other.
const parkDataOf = (site: ParkedSite, found: PhaseRecord) =>
  Option.filter(
    Option.flatMap(found.data, Schema.decodeUnknownOption(ParkData)),
    (data) => data.flow === site.flow && data.node === site.node,
  );

// Whether `found` is a park of this flow's at a node none of `parks` is,
// renamed or removed since it parked.
const strayed = (parks: ReadonlyArray<ParkedSite>, found: PhaseRecord) =>
  Option.exists(
    Option.flatMap(found.data, Schema.decodeUnknownOption(ParkData)),
    (data) =>
      parks.some((site) => site.flow === data.flow) &&
      !parks.some((site) => site.flow === data.flow && site.node === data.node),
  );

// Why an item parked by an earlier version of the flow is held: this one
// can't take its wait up, and a person decides what it needs.
export const fromBeforeWhy = (phase: string) =>
  `parked on ${phase} by an earlier version of this flow, whose wait this one can't take up: a person moves it on`;

const ROUND = /^\d+$/;

// The park of `parks` that `recorded` is the phase of, in any round.
const parkedAs = (parks: ReadonlyArray<ParkedSite>, recorded: string) =>
  Arr.findFirst(
    parks,
    (site) =>
      recorded === site.phase ||
      (recorded.startsWith(`${site.phase}-`) && ROUND.test(recorded.slice(site.phase.length + 1))),
  );

// A limit in words, as a document writes one, such as `1 day`.
const limitText = (limit: Duration.Input) => {
  if (Predicate.isString(limit)) {
    return limit;
  }

  return Duration.format(Duration.fromInputUnsafe(limit));
};

// How long `site` waits, and in words: the team's setting it names, else its
// within.
const limitOf = (site: ParkedSite) =>
  Effect.map(
    Option.match(Option.fromUndefinedOr(site.withinSetting), {
      onNone: () => Effect.succeedNone,
      onSome: (setting) => Settings.durationNamed(setting),
    }),
    (set) =>
      Option.getOrElse(set, () => ({
        duration: Duration.fromInputUnsafe(site.within),
        text: limitText(site.within),
      })),
  );

// The item `work` as a run takes `found`'s park up: once until says it
// settled, at the park's resume node, past `within` too; past `within` from
// the first park on the phase and still waiting, expired; otherwise held,
// with why. An until that fails holds the item, saying so, or past within
// lets it expire.
const offered = (
  site: ParkedSite,
  found: PhaseRecord,
  carried: { readonly [reference: string]: Json },
  work: WorkItem,
) =>
  Effect.gen(function* () {
    const limit = yield* limitOf(site);
    const pastWithin = yield* Phases.pastSince(Phases.sinceOf(found.data), limit.duration);

    const data = Option.getOrElse(Schema.decodeUnknownOption(JsonObject)(work.data), () => ({}));

    const takenAs: TakenUp = {
      phase: site.phase,
      carried,
      expired: pastWithin,
      within: limit.text,
    };

    const item: WorkItem = { ...work, data: { ...data, park: takenAs } };

    // One its source holds already, as one whose wait it can't take up yet,
    // or leaves for another persona, whose source reads it there.
    if (Predicate.isString(work.held) || Predicate.isString(work.elsewhere)) {
      return item;
    }

    const settled = yield* site.until(item, Option.some(takenAs)).pipe(
      Effect.catchCause((cause) =>
        Effect.succeed<Settled>({
          settled: false,
          why: `until couldn't say: ${Cause.pretty(cause)}`,
        }),
      ),
    );

    // Settled, it is taken up as any park is, past within too: the world is
    // read first, as a recipe's wait read it before it timed out, so a merge
    // whose CI went red, or a plan answered, while the ticks were late isn't
    // told it waited too long.
    if (settled.settled) {
      return { ...work, data: { ...data, park: { ...takenAs, expired: false } } };
    }

    // Past within and still waiting, as its source offers it: a source holds
    // only what must wait for a person (a park nobody can say whose), never
    // for the wait, which is over.
    if (pastWithin) {
      return item;
    }

    return { ...item, held: settled.why };
  });

// What a source is told of a park it offers the item of: the key of the
// run's work item that parked, the persona that parked, and whether the
// park's within has passed, when the source must offer the item whatever it
// reads, so the expired steps run and nothing is stranded.
export type Parked = {
  readonly key: Option.Option<string>;
  readonly persona: Option.Option<string>;
  readonly expired: boolean;
  // The phase the record is on, for what a source says of it.
  readonly phase: string;
  // Whether no park of this flow wrote the record (fromBefore): an earlier
  // version's park, which the item is held for, or a step's record on the
  // park's phase that a source of the subject offers itself.
  readonly fromBefore?: boolean;
  // Every record, as the source read them, so it reads them once.
  readonly records: ReadonlyMap<string, PhaseRecord>;
};

const sameLogin = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

// A park's item as the persona that parked it takes it up: only that persona,
// while its wait lasts. Past within, or when the persona that parked is none
// of the repo's any more (gone from its personas, or the flow moved
// elsewhere), the item goes as `ordinary` routes it, so its expired steps run
// somewhere and no park is stranded. A park recorded before parks named a
// persona goes as `ordinary` routes it too.
export const routeParked = <E, R>(
  item: WorkItem,
  parked: Parked,
  ordinary: Effect.Effect<WorkItem, E, R>,
) =>
  Option.match(parked.persona, {
    onNone: () => ordinary,
    onSome: (persona) =>
      Effect.gen(function* () {
        const repo = yield* Repo;

        if (parked.expired || !repo.personas.some((each) => sameLogin(each, persona))) {
          return yield* ordinary;
        }

        const me = yield* GitHub.use((github) => github.login);

        if (sameLogin(persona, me)) {
          return item;
        }

        return { ...item, elsewhere: `parked by ${persona}` };
      }),
  });

// How a source offers the item a park left on the record `name`: as work,
// routed, held with why, or none.
export type OfferParked = (
  name: string,
  parked: Parked,
) => Effect.Effect<Option.Option<WorkItem>, FlowError | ReportedError, TriggerServices>;

// The items a document's parks left, as its subject offers them: by the
// record's name, and the key of the run's work item that parked. Those an
// earlier version of the flow parked on their phases are held (fromBefore).
export const parkedOn = (parks: ReadonlyArray<ParkedSite>, offer: OfferParked) =>
  Effect.gen(function* () {
    const items: Array<WorkItem> = [];

    const all = yield* Phases.records;

    for (const [name, found] of all) {
      // The park whose node wrote the record, among those on its phase.
      const wrote = Arr.findFirst(
        parks.filter((each) => Option.isSome(parkedAs([each], found.phase))),
        (each) => Option.isSome(parkDataOf(each, found)),
      );

      for (const site of Option.toArray(Option.orElse(wrote, () => parkedAs(parks, found.phase)))) {
        for (const data of Option.toArray(parkDataOf(site, found))) {
          const pastWithin = yield* Phases.pastSince(
            Phases.sinceOf(found.data),
            (yield* limitOf(site)).duration,
          );

          const parked: Parked = {
            key: Option.fromUndefinedOr(data.key),
            persona: Option.fromUndefinedOr(data.persona),
            expired: pastWithin,
            phase: found.phase,
            records: all,
          };

          for (const work of Option.toArray(yield* offer(name, parked))) {
            items.push(yield* offered(site, found, data.carried, work));
          }
        }

        // An earlier version's park is held, saying why, so it shows in
        // status rather than being dropped: one that names no node, or one
        // at a node this version renamed or removed, which no park here
        // takes up.
        if (fromBefore(found) || strayed(parks, found)) {
          const parked: Parked = {
            key: Option.none(),
            persona: Option.none(),
            expired: false,
            phase: found.phase,
            records: all,
            fromBefore: true,
          };

          for (const work of Option.toArray(yield* offer(name, parked))) {
            items.push({ ...work, held: fromBeforeWhy(found.phase) });
          }
        }
      }
    }

    return items;
  });
