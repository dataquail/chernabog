// What a flow document's trigger reads of its own parks (ADR 25, decision
// 11). Its trigger declares the SDK's phases its parks record, as a recipe
// declares its own (Phases.parkReadings), so a record on one that no run
// could have made is held as an anomaly, saying why, rather than dropping out
// of status. And an item an earlier version of the flow parked on that
// phase, with a block's record that no organism's park wrote, is held,
// saying why, rather than never offered again. And a draft read back after
// a park is still a draft, which nobody is asked to review.

import { DEFAULT_LABELS, Phases, Resume, type WorkItem } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { documentOf, loadFlow } from "./compose-harness.ts";
import { IMPLEMENT_WORK_ITEM, observe, queued } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { PARKING_DOCUMENT } from "./organism-park-harness.ts";
import { EARLIER_RUN } from "./progress-fake.ts";
import { type Fake, flowTriggered, ISSUE, makeFake } from "./sdk-fakes.ts";

const ISSUE_ITEM = `issue-${ISSUE}`;

// An implement organism that parks on the SDK's awaiting-ci, as the one
// @chernabog/recipes ships does.
const organism = loadFlow(
  documentOf(PARKING_DOCUMENT.replace("park: checks-pending", "park: awaiting-ci")),
);

// An issue no source finds: it isn't queued.
const unqueued = () => {
  const fake = makeFake("approve");
  fake.setLabels(ISSUE, []);

  return fake;
};

const found = (fake: Fake) =>
  Effect.flatMap(organism, (flow) => flowTriggered(fake, flow).pipe(Effect.orDie));

const heldOf = (items: ReadonlyArray<WorkItem>) =>
  items.flatMap((one) => Option.toArray(Option.fromUndefinedOr(one.held)));

describe("an organism's trigger, on the phase its park records", () => {
  effect("holds a record no run could have made as an anomaly, though no source reports it", () =>
    Effect.gen(function* () {
      const fake = unqueued();
      fake.recordPhase(ISSUE_ITEM, Phases.PHASES.issue.awaitingCi, { by: "mallory" });

      const items = yield* found(fake);

      expect(items.map((one) => [one.key.startsWith(`${ISSUE_ITEM}-anomaly-`), one.data])).toEqual([
        [true, { anomaly: ISSUE_ITEM }],
      ]);
      expect<unknown>(heldOf(items)).toEqual([
        expect.stringContaining("(none -> awaiting-ci, by mallory) is an anomaly"),
      ]);
    }),
  );

  effect("holds an item an earlier version of the flow parked there, saying why", () =>
    Effect.gen(function* () {
      const fake = unqueued();
      fake.recordPhase(ISSUE_ITEM, Phases.PHASES.issue.awaitingCi, {
        by: EARLIER_RUN,
        data: { pullRequest: 7, round: 1 },
      });

      const items = yield* found(fake);

      expect(items.map((one) => one.key)).toEqual([ISSUE_ITEM]);
      expect(heldOf(items)).toEqual([Resume.fromBeforeWhy(Phases.PHASES.issue.awaitingCi)]);
    }),
  );

  // The control: a queued issue with no record is offered, holding nothing.
  effect("offers a queued issue with no record, and holds nothing", () =>
    Effect.gen(function* () {
      const fake = unqueued();
      fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);

      const items = yield* found(fake);

      expect(items.map((one) => one.key)).toEqual([ISSUE_ITEM]);
      expect(heldOf(items)).toEqual([]);
    }),
  );
});

// An organism that opens a draft, parks on its CI, and hands it off once CI
// is green: the run that takes it up reads the pull request back with
// pr.read, which says it is a draft, so the hand-off asks nobody to review it.
const DRAFTING = PARKING_DOCUMENT.replace(
  "      pushed: push.pushed\n",
  "      pushed: push.pushed\n    with: { draft: true }\n",
).replace(
  `      clear:
        steps:
          - id: ready
            use: pr.readyForPerson
            in: { pr: opened.number }
            with: { message: "CI is green: merge it." }
          - end: done
            summary: ready`,
  `      clear:
        steps:
          - id: read
            use: pr.read
            in: { pr: opened.number }
          - id: ready
            use: issue.handOff
            in: { issue: trigger.issue, pr: read, summary: read.description }
            failure: { PullRequestClosed: person }
          - end: done
            summary: ready`,
);

describe("an organism that opens a draft and parks on its CI", () => {
  effect(
    "hands the draft off, once a new run reads it back, without asking for a review",
    () =>
      Effect.gen(function* () {
        const observed = yield* observe(
          yield* loadFlow(documentOf(DRAFTING)),
          "implement",
          () => {
            const fake = queued();
            fake.merge.ci = { state: "pending", waitingOn: ["test"] };

            return fake;
          },
          IMPLEMENT_WORK_ITEM,
          {
            signal: "checks-pending",
            change: (fake) => {
              fake.merge.ci = { state: "green" };
            },
          },
        );

        expect(observed.status).toBe("done");
        expect(observed.steps).toContain("claim-again");
        expect(observed.requested).toBe(0);
        expect(observed.pullLabels).not.toContain(DEFAULT_LABELS.needsReview);
        expect(observed.summary).toContain("is a draft, for a person to mark ready");
      }),
    60_000,
  );
});
