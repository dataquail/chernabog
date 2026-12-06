// The epic organism (ADR 25, #825), written over the atoms @chernabog/sdk
// ships, compiles to an ordinary flow file and runs each of its recipe's
// scenarios as the recipe does, but for the differences named here.

import {
  Epic,
  Events,
  type Flow,
  type Json,
  type PhaseRecord,
  Phases,
  Repo,
  Resume,
  Settings,
  triggerOf,
} from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import epic from "../packages/recipes/flows/epic.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import {
  EPIC,
  EPIC_SCENARIOS,
  EPIC_WORK_ITEM,
  observe,
  type Observed,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { type Fake, flowTriggered, quietLog, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

// The epic's waiting record at the park: what the round kept and the park's own.
const JoinedRecord = Schema.Struct({
  fingerprint: Schema.String,
  flow: Schema.String,
  node: Schema.String,
});

// The steps that park, which each form names apart, the intended
// difference: the recipe's wait on its signal (await-layer-changed:…), and
// the organism's park on the epic's waiting record (park-waiting[-n],
// await-waiting:…). The organism's run that takes the epic up takes back
// the claim the parked run held (claim-again, ADR 25, decision 13), where
// the recipe's claims it afresh, by a step both run first.
const PARKING_STEP = /^(park-.+|await-.+|claim-again)$/;

// A run that ends at its park names the step it parked in, in its summary.
const PARKED_IN = /; interrupted in await-[^ ]+$/;

const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
  summary: run.summary.replace(PARKED_IN, ""),
});

describe("the epic organism runs as the recipe does", () => {
  for (const scenario of EPIC_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism("epic")).default;
          const { did, ends, settings, setup, wake } = scenario;
          const fromRecipe = yield* observe(epic, "epic", setup, EPIC_WORK_ITEM, wake, settings);
          const fromOrganism = yield* observe(flow, "epic", setup, EPIC_WORK_ITEM, wake, settings);

          expect(fromRecipe.status).toBe(ends);
          did(fromRecipe);
          expect(parkingApart(fromOrganism)).toEqual(parkingApart(fromRecipe));
        }),
      120_000,
    );
  }
});

const DAY = 24 * 60 * 60 * 1000;

describe("the epic organism's park between rounds", () => {
  const EPIC_RECORD = `epic-${EPIC}`;

  // An epic whose round found nothing to start, parked on, its wait begun
  // `days` ago and last parked `lastDays` ago (then too, by default).
  const parkedFor = (days: number, lastDays = days) =>
    Effect.gen(function* () {
      const flow = (yield* organism("epic")).default;
      const handle = flowHandle(repo, "epic", flow);
      const [first] = EPIC_SCENARIOS;
      const fake = first.setup();

      const parked = yield* runToEnd(handle, fake, EPIC_WORK_ITEM);

      expect(parked.status).toBe("ended-at-park");

      const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(EPIC_RECORD)));

      const now = yield* Clock.currentTimeMillis;
      const since = DateTime.formatIso(DateTime.makeUnsafe(now - days * DAY));

      fake.recordPhase(EPIC_RECORD, `${record.phase}`, {
        at: DateTime.makeUnsafe(now - lastDays * DAY),
        data: { ...Option.getOrThrow(record.data), since },
      });

      return { fake, flow, handle, record };
    });

  const offeredEpic = (fake: Fake, flow: Flow) =>
    Effect.map(flowTriggered(fake, flow).pipe(Effect.orDie), (items) =>
      items.filter((found) => found.key === EPIC_WORK_ITEM.key),
    );

  // The parked record's data, with `changes` made to it, written when the
  // record was.
  const rewritten = (
    fake: Fake,
    record: PhaseRecord,
    changes: (data: { readonly [key: string]: Json }) => { readonly [key: string]: Json },
  ) => {
    const now = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(EPIC_RECORD)));

    fake.recordPhase(EPIC_RECORD, `${record.phase}`, {
      at: now.at,
      data: changes(Option.getOrThrow(now.data)),
    });
  };

  // The trigger as the first of these personas runs it.
  const triggeredAs = (fake: Fake, flow: Flow, personas: ReadonlyArray<string>) =>
    Effect.provide(
      triggerOf(flow).pipe(
        Effect.updateService(Repo, (settings) => Repo.of({ ...settings, personas })),
      ),
      Layer.mergeAll(fake.services, quietLog, Layer.succeed(Settings.FlowSettings, { input: {} })),
    ).pipe(Effect.orDie);

  // Only the persona that parked takes its park up while it waits.
  effect(
    "is left for the persona that parked by any other",
    () =>
      Effect.gen(function* () {
        const { fake, flow, record } = yield* parkedFor(2);

        rewritten(fake, record, (data) => ({ ...data, persona: "zach" }));

        const offered = (yield* triggeredAs(fake, flow, ["chernabog-bot", "zach"])).filter(
          (found) => found.key === EPIC_WORK_ITEM.key,
        );

        expect(offered.map((found) => found.elsewhere)).toEqual(["parked by zach"]);
      }),
    60_000,
  );

  // Taking auto:epic off an epic stops it, parked or not.
  effect(
    "is offered no more once its epic loses auto:epic",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFor(2);

        fake.setLabels(EPIC, []);

        expect(yield* offeredEpic(fake, flow)).toEqual([]);
      }),
    60_000,
  );

  // A park at a node a later version renamed is held for a person, saying
  // why, once: neither stranded nor offered as fresh work.
  effect(
    "is held, once, when its node is no longer the document's",
    () =>
      Effect.gen(function* () {
        const { fake, flow, record } = yield* parkedFor(2);

        rewritten(fake, record, (data) => ({ ...data, node: "steps[99]" }));

        expect((yield* offeredEpic(fake, flow)).map((found) => found.held)).toEqual([
          Resume.fromBeforeWhy("waiting"),
        ]);
      }),
    60_000,
  );

  // The old recipe's Epic.park wrote the epic's waiting record with no
  // park's node: epic.queued offers it, once, a day after it parked, with
  // what it kept, and the park's source leaves it alone.
  effect(
    "takes up the old recipe's wait once, by epic.queued",
    () =>
      Effect.gen(function* () {
        const { fake, flow, record } = yield* parkedFor(2);

        rewritten(
          fake,
          record,
          ({
            carried: _carried,
            flow: _flow,
            key: _key,
            node: _node,
            persona: _persona,
            since: _since,
            ...kept
          }) => kept,
        );

        const offered = yield* offeredEpic(fake, flow);

        expect(
          offered.map((found) => [
            Option.fromUndefinedOr(found.held),
            Option.isSome(Epic.resuming(found)),
          ]),
        ).toEqual([[Option.none(), true]]);
      }),
    60_000,
  );

  effect(
    "keeps what the round kept on the epic's waiting record, beside the park's own",
    () =>
      Effect.gen(function* () {
        const { record } = yield* parkedFor(0);

        const data = yield* Schema.decodeUnknownEffect(JoinedRecord)(
          Option.getOrThrow(record.data),
        );

        expect(`${record.phase}`).toBe("waiting");
        expect([data.flow, data.node.endsWith(".on.none.steps[1]")]).toEqual(["epic", true]);
      }),
    60_000,
  );

  effect(
    "is held, with why, while nothing changed and a day hasn't passed, then offered once one has",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFor(0);
        const held = yield* offeredEpic(fake, flow);

        expect(held.map((found) => Option.isSome(Option.fromUndefinedOr(found.held)))).toEqual([
          true,
        ]);

        const { fake: later, flow: again } = yield* parkedFor(2);
        const due = yield* offeredEpic(later, again);

        expect(due.map((found) => Option.fromUndefinedOr(found.held))).toEqual([Option.none()]);
        // What the parked round kept rides with it, as the recipe's does.
        expect(due.map((found) => Option.isSome(Epic.resuming(found)))).toEqual([true]);
      }),
    60_000,
  );

  // A look again a day on that finds nothing changed parks again, its wait
  // counted from when the epic began waiting, not from the look: the epic
  // still goes to a person once waitWithin passes with nothing changing.
  effect(
    "keeps when the wait began across a look again that finds nothing changed",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* parkedFor(20, 2);
        const began = Phases.sinceOf(fake.records().get(EPIC_RECORD)?.data ?? Option.none());
        const [due] = yield* offeredEpic(fake, flow);

        expect(Option.map(Resume.takenUp(due), (park) => park.expired)).toEqual(Option.some(false));
        expect((yield* runToEnd(handle, fake, due)).status).toBe("ended-at-park");

        const again = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(EPIC_RECORD)));

        expect(Phases.sinceOf(again.data)).toEqual(began);
        // Held now, a look again just made.
        expect(
          (yield* offeredEpic(fake, flow)).map((found) =>
            Option.isSome(Option.fromUndefinedOr(found.held)),
          ),
        ).toEqual([true]);
      }),
    60_000,
  );

  // Past waitWithin, the daily look again is the park's expiry: only a
  // change takes the epic up as work then.
  effect(
    "past waitWithin, a look again hands the epic to a person, however recently it parked",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFor(31, 2);
        const [late] = yield* offeredEpic(fake, flow);

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));
      }),
    60_000,
  );

  effect("wakes when a layer changes and when CI finishes", () =>
    Effect.gen(function* () {
      const flow = (yield* organism("epic")).default;
      const declared = Option.getOrThrow(Events.of(flow)).events;

      for (const event of [...Events.layerChanged, Events.ciRunCompleted]) {
        expect(declared).toContainEqual(event);
      }
    }),
  );

  effect(
    "past waitWithin, 30 days by default, hands the epic to a person",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* parkedFor(31);
        const [late] = yield* offeredEpic(fake, flow);

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("the epic waited 30 days");
        expect(fake.phases()[EPIC_RECORD]).toBe("with-person");
        expect(yield* offeredEpic(fake, flow)).toEqual([]);
      }),
    60_000,
  );
});
