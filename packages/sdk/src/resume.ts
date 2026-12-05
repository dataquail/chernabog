// How a run of a flow document takes up an item where a run before it parked
// (ADR 0021, decision 4). A run ends at every park, and a park is a phase
// boundary: each park site records a phase of its own (Phases.PARKS), so the
// phase alone says where the next run starts, and the record holds only the
// facts that run needs, never a step's output.
//
// The document's source of parked items (`parked`) offers, for each phase
// one of its nodes parks on, the items that node's block says a run may take
// up (Block.parks.offers): built from each record's thread and data, routed
// to a persona as its source routes them, and held, with why, while what it
// waits on hasn't settled. The run that takes one up starts at that node,
// whose block takes the wait up from the record and the world
// (Block.parks.takeUp), and goes on from there. Nothing before the park runs
// again, and nothing it gave carries over: the compiler holds the steps after
// a park to reading the trigger, what the park records (its block's output),
// and what comes after it.

import {
  activity,
  Claims,
  type FlowError,
  GitHub,
  type Json,
  Markers,
  NeedsHuman,
  type PhaseRecord,
  type ReportedError,
  Skip,
  StepFailed,
  type TriggerServices,
  type WorkItem,
} from "@chernabog/core";
import * as Arr from "effect/Array";
import type * as Brand from "effect/Brand";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as Phases from "./phases.ts";
import * as Settings from "./settings.ts";
import * as StatusLabels from "./status-labels.ts";

// Whether a block runs at a node its document can take its park up at: none
// in a recipe, or at a node a run can't be taken up at, such as in a
// forEach's lanes, where a wait that can waits inside the run instead.
export const Parkable = Context.Reference<boolean>("@chernabog/sdk/Parkable", {
  defaultValue: () => false,
});

// Runs a block at a node its document can take its park up at.
export const parkable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, Parkable, true);

// Where a block records its wait, and the facts it records: on the item the
// document's run works on, at a node a run can take it up at; none anywhere
// else, where the block waits inside the run.
export const parking = (data: { readonly [key: string]: Json }) =>
  Effect.gen(function* () {
    const can = yield* Parkable;
    const on = yield* Phases.RecordedOn;

    return Option.map(
      Option.filter(on, () => can),
      (item) => ({ item, data }),
    );
  });

// What a work item a run takes up carries, under `resume`: the phase it parked
// on, its site's, without the round of a wait for CI.
const Resuming = Schema.Struct({ resume: Schema.Struct({ site: Schema.String }) });

// The phase a work item from a parked record parked on, which says the node
// its run starts at; none for any other item.
export const resumedAt = (item: WorkItem): Option.Option<string> =>
  Option.map(Schema.decodeUnknownOption(Resuming)(item.data), (data) => data.resume.site);

const JsonObject = Schema.Record(Schema.String, Schema.Json);

// The item, as one a run takes up from a record parked on `site`: every
// block's items carry an object of data, which says what the item is.
const resuming = (item: WorkItem, site: string): WorkItem => {
  const data = Option.getOrElse(Schema.decodeUnknownOption(JsonObject)(item.data), () => ({}));

  return { ...item, data: { ...data, resume: { site } } };
};

// A block as a document's generated flow names it, by what it says of its park.
type Parking<P> = { readonly name: string; readonly parks: Option.Option<P> };

const noPark = (block: { readonly name: string }) =>
  new StepFailed({ step: `resume-${block.name}`, message: `${block.name} doesn't park` });

// The block's output for a run that takes up the item it parked (Block.parks),
// from the record and the world, given what the document gives it under
// `with`.
export const takeUp = <F, A, E, R>(
  block: Parking<{
    readonly takeUp: (item: WorkItem, fixed: F) => Effect.Effect<A, E, R>;
  }>,
  item: WorkItem,
  fixed: F,
): Effect.Effect<A, E | StepFailed, R> =>
  Option.match(block.parks, {
    onNone: () => Effect.fail(noPark(block)),
    onSome: (parks) => parks.takeUp(item, fixed),
  });

// The round of the repeat a taken-up item parked in, by its block's say: a
// step that fails for an item that says none.
export const round = (
  block: Parking<{
    readonly site: string;
    readonly round: Option.Option<(item: WorkItem) => Option.Option<number>>;
  }>,
  item: WorkItem,
) =>
  Effect.gen(function* () {
    const found = Option.flatMap(block.parks, (parks) =>
      Option.flatMap(parks.round, (roundOf) => roundOf(item)),
    );

    if (Option.isNone(found)) {
      return yield* new StepFailed({
        step: `resume-${block.name}`,
        message: `the item ${block.name} parked says no round of its repeat`,
      });
    }

    return found.value;
  });

// The pull request a failure taking up the item's park tells a person of, by
// its block's say.
export const pullRequestOf = <N>(
  block: Parking<{ readonly pullRequest: Option.Option<(item: WorkItem) => Option.Option<N>> }>,
  item: WorkItem,
): Option.Option<N> =>
  Option.flatMap(block.parks, (parks) => Option.flatMap(parks.pullRequest, (named) => named(item)));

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

// The source a document whose nodes park gets: for each phase one of them
// parks on, the items its block offers, as work a run may start, never only
// a wake (ADR 0021, decision 4), each saying the phase it parked on.
export const parked = (
  flow: string,
  sites: ReadonlyArray<{
    readonly site: string;
    readonly offers: (
      flow: string,
    ) => Effect.Effect<ReadonlyArray<WorkItem>, FlowError | ReportedError, TriggerServices>;
  }>,
) =>
  Effect.gen(function* () {
    const items: Array<WorkItem> = [];

    for (const { offers, site } of sites) {
      for (const item of yield* offers(flow)) {
        items.push(resuming(item, site));
      }
    }

    return items;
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
// and mean the same in another run, lists of them, and options of those.
type Scalar = string | number | boolean;

type Plain = Scalar | ReadonlyArray<Scalar>;

export type Carryable = Plain | Option.Option<Plain>;

// A value local to the run that made it, which another run can't use: it
// makes its own again. A worktree's path (block.ts's WorktreePath), by its brand.
type LocalToRun = Brand.Brand<"WorktreePath">;

export type Carried<V> = V extends LocalToRun ? never : V extends Carryable ? V : never;

// A carried value as JSON: an option tagged, so it reads back as one.
const encodeCarried = (value: Carryable): Json => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: (): Json => ({ $option: "none" }),
      onSome: (inner): Json => ({ $option: "some", value: inner }),
    });
  }

  return value;
};

const CarriedOption = Schema.Union([
  Schema.Struct({ $option: Schema.Literal("none") }),
  Schema.Struct({ $option: Schema.Literal("some"), value: Schema.Json }),
]);

// What a run that passed a step has of it: a carried value, an option it
// carried, or an object of the fields it carried.
export type Restored = Json | Option.Option<Json> | RestoredObject;

export type RestoredObject = { readonly [field: string]: Restored };

const decodeCarried = (json: Json): Restored =>
  Option.match(Schema.decodeUnknownOption(CarriedOption)(json), {
    onNone: () => json,
    onSome: (tagged) => {
      if (tagged.$option === "none") {
        return Option.none();
      }

      return Option.some(tagged.value);
    },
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

// Records the park on the run's item, with the flow and the node that parked
// and what it carries, and ends the run there (Phases.park): a park on the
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
    const data = { flow: parkStep.flow, node: parkStep.node, carried: parkStep.carried };
    const item = yield* Phases.RecordedOn;

    if (Option.isNone(item)) {
      return yield* new StepFailed({ step, message: "this run has no item to record its park on" });
    }

    if (!Phases.fitsAPark(data)) {
      return yield* new NeedsHuman({
        reason: `what ${phase} carries doesn't fit its record's 4 KB: carry ids and scalars, and read the rest again after the park`,
      });
    }

    yield* Phases.park({ item: item.value, phase, data, step }, [parkStep.phase], step);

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
  readonly within: Duration.Input;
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
  carried: Schema.Record(Schema.String, Schema.Json),
});

// What `site` carried, from a record its own park wrote; none for any other.
const parkDataOf = (site: ParkedSite, found: PhaseRecord) =>
  Option.filter(
    Option.flatMap(found.data, Schema.decodeUnknownOption(ParkData)),
    (data) => data.flow === site.flow && data.node === site.node,
  );

const ROUND = /^\d+$/;

// The park of `parks` that `recorded` is the phase of, in any round.
const parkedAs = (parks: ReadonlyArray<ParkedSite>, recorded: string) =>
  Arr.findFirst(
    parks,
    (site) =>
      recorded === site.phase ||
      (recorded.startsWith(`${site.phase}-`) && ROUND.test(recorded.slice(site.phase.length + 1))),
  );

// The item `work` as a run takes `found`'s park up: past `within` from the
// first park on the phase, expired; held, with why, while until says it
// hasn't settled. An until that fails holds the item, saying so.
const offered = (
  site: ParkedSite,
  found: PhaseRecord,
  carried: { readonly [reference: string]: Json },
  work: WorkItem,
) =>
  Effect.gen(function* () {
    const pastWithin = yield* Phases.pastSince(
      Phases.sinceOf(found.data),
      Duration.fromInputUnsafe(site.within),
    );

    const data = Option.getOrElse(Schema.decodeUnknownOption(JsonObject)(work.data), () => ({}));
    const takenAs: TakenUp = { phase: site.phase, carried, expired: pastWithin };
    const item: WorkItem = { ...work, data: { ...data, park: takenAs } };

    if (pastWithin) {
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

    if (settled.settled) {
      return item;
    }

    return { ...item, held: settled.why };
  });

// The items a document's parks left, as its subject offers them.
export const parkedOn = (
  parks: ReadonlyArray<ParkedSite>,
  offer: (
    name: string,
  ) => Effect.Effect<Option.Option<WorkItem>, FlowError | ReportedError, TriggerServices>,
) =>
  Effect.gen(function* () {
    const items: Array<WorkItem> = [];

    for (const [name, found] of yield* Phases.records) {
      for (const site of Option.toArray(parkedAs(parks, found.phase))) {
        for (const data of Option.toArray(parkDataOf(site, found))) {
          for (const work of Option.toArray(yield* offer(name))) {
            items.push(yield* offered(site, found, data.carried, work));
          }
        }
      }
    }

    return items;
  });
