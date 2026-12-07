// The implement organism's park on an adopted draft (ADR 25, decision 11,
// #825): where pr.awaitReady waited, parked by a block, the organism reads
// the draft once (pr.readDraft) and parks on awaiting-ready until its
// author marks it ready (pr.markedReady); past 14 days, pr.stillDraft hands
// it to a person.

import { Events, Resume } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { IMPLEMENT_SCENARIOS, IMPLEMENT_WORK_ITEM } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { flowTriggered, ISSUE, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

const ISSUE_ITEM = `issue-${ISSUE}`;

// The scenario whose issue a draft pull request closes.
const adoptedDraft = Option.getOrThrow(
  Option.fromUndefinedOr(
    IMPLEMENT_SCENARIOS.find(
      (scenario) => scenario.title === "when the adopted draft is marked ready",
    ),
  ),
);

// An issue whose adopted draft the organism parked on, the wait begun
// `days` ago.
const parkedFor = (days: number) =>
  Effect.gen(function* () {
    const flow = (yield* organism("implement")).default;
    const handle = flowHandle(repo, "implement", flow);
    const fake = adoptedDraft.setup();

    const parked = yield* runToEnd(handle, fake, IMPLEMENT_WORK_ITEM);

    expect(parked.status).toBe("ended-at-park");

    const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(ISSUE_ITEM)));

    expect(`${record.phase}`).toBe("awaiting-ready");

    const since = DateTime.formatIso(
      DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - days * 24 * 60 * 60 * 1000),
    );

    fake.recordPhase(ISSUE_ITEM, "awaiting-ready", {
      data: { ...Option.getOrThrow(record.data), since },
    });

    return { fake, flow, handle };
  });

describe("the implement organism's park on an adopted draft", () => {
  effect(
    "is held, with why, while the pull request is a draft",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFor(0);
        const offered = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(
          offered
            .filter((found) => found.key === ISSUE_ITEM)
            .map((found) => Option.fromUndefinedOr(found.held)),
        ).toEqual([Option.some("waits on its author to mark #7 ready for review")]);
      }),
    60_000,
  );

  effect("wakes when a pull request is marked ready for review", () =>
    Effect.gen(function* () {
      const flow = (yield* organism("implement")).default;

      expect(Option.getOrThrow(Events.of(flow)).events).toContainEqual(Events.readyForReview);
    }),
  );

  effect(
    "past 14 days, goes to a person, and records that the wait ran out",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* parkedFor(15);

        const [late] = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
          (found) => found.key === ISSUE_ITEM,
        );

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("#7 is still a draft after 14 days");
        // A person who queues it again starts a fresh wait.
        expect(fake.phases()[ISSUE_ITEM]).not.toBe("awaiting-ready");
        expect(
          (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
            (found) => found.key === ISSUE_ITEM,
          ),
        ).toEqual([]);
      }),
    60_000,
  );
});
