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
import { closing, IMPLEMENT_SCENARIOS, IMPLEMENT_WORK_ITEM } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { type Fake, flowTriggered, ISSUE, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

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

// An issue an earlier version of implement left on awaiting-ready, pr.awaitReady's
// record, which names no park, begun `days` ago and waiting 14.
const leftBefore = (days: number) =>
  Effect.gen(function* () {
    const flow = (yield* organism("implement")).default;
    const handle = flowHandle(repo, "implement", flow);
    const fake = adoptedDraft.setup();
    // Its claim took the queue's label off, as an earlier run's did.
    fake.setLabels(ISSUE, []);

    const began = (yield* Clock.currentTimeMillis) - days * 24 * 60 * 60 * 1000;

    fake.recordPhase(ISSUE_ITEM, "awaiting-ready", {
      data: {
        since: DateTime.formatIso(DateTime.makeUnsafe(began)),
        pullRequest: 7,
        withinMillis: 14 * 24 * 60 * 60 * 1000,
      },
    });

    return { fake, flow, handle };
  });

const readyNow = (fake: Fake) => {
  fake.authored.draft = false;
  fake.closing.splice(0, fake.closing.length, closing({ isDraft: false }));
};

describe("an adopted draft an earlier version waited on", () => {
  effect(
    "is left to its author while still a draft, and held for no person",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* leftBefore(1);
        const offered = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(offered.filter((found) => found.key === ISSUE_ITEM)).toEqual([]);
      }),
    60_000,
  );

  effect(
    "starts a run from the top, once, when its author marks it ready",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* leftBefore(1);
        readyNow(fake);

        const offered = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
          (found) => found.key === ISSUE_ITEM,
        );

        expect(offered.map((found) => Option.fromUndefinedOr(found.held))).toEqual([Option.none()]);
        expect(Resume.takenUp(offered[0])).toEqual(Option.none());
        expect((yield* runToEnd(handle, fake, offered[0])).status).toBe("done");
      }),
    60_000,
  );

  // Past its wait, still a draft: a run starts and parks on it afresh, as
  // the organism does, its wait beginning then rather than when the old one
  // began, so it doesn't expire at once.
  effect(
    "past its wait, parks afresh, counting from when it parked",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* leftBefore(20);

        const [started] = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
          (found) => found.key === ISSUE_ITEM,
        );

        expect((yield* runToEnd(handle, fake, started)).status).toBe("ended-at-park");

        const [held] = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
          (found) => found.key === ISSUE_ITEM,
        );

        expect(Option.map(Resume.takenUp(held), (park) => park.expired)).toEqual(
          Option.some(false),
        );
        expect(held.held).toBe("waits on its author to mark #7 ready for review");
      }),
    60_000,
  );
});

// A draft its author closes waits on nobody: the park is taken up, and the
// run finds the pull request closed.
describe("the implement organism's park on a draft its author closed", () => {
  effect(
    "is taken up, not held",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFor(0);
        fake.states.pull = "closed";

        const offered = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
          (found) => found.key === ISSUE_ITEM,
        );

        expect(offered.map((found) => Option.fromUndefinedOr(found.held))).toEqual([Option.none()]);
      }),
    60_000,
  );
});
