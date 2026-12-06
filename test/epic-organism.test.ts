// The epic organism (ADR 25, #825), written over the atoms @chernabog/sdk
// ships, compiles to an ordinary flow file and runs each of its recipe's
// scenarios as the recipe does, but for the differences named here.

import { Epic, Events, type Flow, Resume } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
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
import { type Fake, flowTriggered, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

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

describe("the epic organism's park between rounds", () => {
  const EPIC_RECORD = `epic-${EPIC}`;

  // An epic whose round found nothing to start, parked on, its wait begun
  // `days` ago.
  const parkedFor = (days: number) =>
    Effect.gen(function* () {
      const flow = (yield* organism("epic")).default;
      const handle = flowHandle(repo, "epic", flow);
      const [first] = EPIC_SCENARIOS;
      const fake = first.setup();

      const parked = yield* runToEnd(handle, fake, EPIC_WORK_ITEM);

      expect(parked.status).toBe("ended-at-park");

      const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(EPIC_RECORD)));

      const since = DateTime.formatIso(
        DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - days * 24 * 60 * 60 * 1000),
      );

      fake.recordPhase(EPIC_RECORD, `${record.phase}`, {
        data: { ...Option.getOrThrow(record.data), since },
      });

      return { fake, flow, handle, record };
    });

  const offeredEpic = (fake: Fake, flow: Flow) =>
    Effect.map(flowTriggered(fake, flow).pipe(Effect.orDie), (items) =>
      items.filter((found) => found.key === EPIC_WORK_ITEM.key),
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
