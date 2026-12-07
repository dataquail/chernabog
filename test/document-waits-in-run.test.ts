// A flow document's wait on a red base, in its run (ADR 25, decision 11): a
// block never parks, so pr.land holds a merge on a red base until the base
// turns green in the run or the hold runs out, which ends with what it
// means, named: CI on the base stayed red past mergeHoldTimeout
// (MergeRefused), a person's. It waits no longer than a run may
// (Settings.InRunWaitMost), well inside a spoke's phase bound, and stops once
// a person has the pull request. The organisms park instead
// (organism-park.test.ts); plan.awaitAnswer, which waited here for a
// person's answer, is gone (#825), and the plan organism parks on it.

import { type CiState, DEFAULT_LABELS, type Flow, Phases, Settings } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { documentOf, loadFlow, REVIEW_DOCUMENT } from "./compose-harness.ts";
import { effect } from "./effect-test.ts";
import {
  type EngineRun,
  type Fake,
  HEAD,
  ISSUE,
  item,
  makeFake,
  PULL,
  repo,
  runUntil,
  summaryOf,
} from "./sdk-fakes.ts";

// A wait in the run sleeps between its readings, so these take seconds.
const ENGINE_TIMEOUT = 60_000;

const PR_ITEM = `pr-${PULL}`;

// The fake, where a block waits in its run for at most `most`, as it waits
// an hour at most outside a test (Settings.InRunWaitMost).
const waitingAtMost = (fake: Fake, most: Duration.Duration): Fake => ({
  ...fake,
  services: Layer.merge(fake.services, Layer.succeed(Settings.InRunWaitMost, most)),
});

// Follows a run to its end, making `change` once `ready` says the run waits.
const changedWhile = (
  handle: ReturnType<typeof flowHandle>,
  fake: Fake,
  work: ReturnType<typeof item>,
  ready: () => boolean,
  change: () => void,
) => {
  let changed = false;

  return runUntil(handle, fake, work, (run: EngineRun) =>
    Effect.sync(() => {
      if (!changed && ready()) {
        changed = true;
        change();
      }

      return run.status !== "running";
    }),
  );
};

describe("pr.land's merge hold on a red base", () => {
  const SHIP = "auto:ship";
  const RED: CiState = { state: "red", failedChecks: ["test"] };
  const GREEN: CiState = { state: "green" };
  const loaded = loadFlow(documentOf(REVIEW_DOCUMENT));

  const work = item(PR_ITEM, {
    pullRequest: PULL,
    headRef: `auto/issue-${ISSUE}`,
    agentWritten: true,
  });

  // A repo whose config.yaml holds merges on a red base, for at most `limit`.
  const holding = (flow: Flow, limit: string) =>
    flowHandle(
      {
        ...repo,
        personas: Arr.map(repo.personas, (persona) => ({
          ...persona,
          shared: { holdMergesOnBrokenBase: true, mergeHoldTimeout: limit },
        })),
      },
      "review",
      flow,
    );

  // An auto:ship pull request to review, whose base's CI is red.
  const onRedBase = () => {
    const fake = makeFake("approve");
    fake.setLabels(PULL, [DEFAULT_LABELS.needsReview, SHIP]);
    fake.merge.baseCi = Option.some(RED);

    return fake;
  };

  const holdingComments = (fake: Fake) =>
    fake.comments.filter((comment) => comment.body.startsWith("Holding the merge"));

  effect(
    "holds the merge in its run, saying so once, and merges once the base is green",
    () =>
      Effect.gen(function* () {
        const fake = onRedBase();

        const finished = yield* changedWhile(
          holding(yield* loaded, "8 seconds"),
          fake,
          work,
          () => holdingComments(fake).length > 0,
          () => {
            fake.merge.baseCi = Option.some(GREEN);
          },
        );

        expect(finished.status).toBe("done");
        expect(fake.merge.requests).toEqual([{ method: "squash", sha: HEAD }]);
        expect(holdingComments(fake)).toHaveLength(1);
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "held past mergeHoldTimeout, hands it to a person without merging",
    () =>
      Effect.gen(function* () {
        const fake = onRedBase();

        yield* runUntil(holding(yield* loaded, "1 second"), fake, work, (run) =>
          Effect.succeed(run.status !== "running"),
        );

        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(
          fake.comments.some((comment) => comment.body.includes("CI on main stayed red for 1s")),
        ).toBe(true);
      }),
    ENGINE_TIMEOUT,
  );

  // As the plan's wait: a mergeHoldTimeout longer than a run may wait holds
  // no longer than it may, then hands the pull request to a person.
  effect(
    "holds no longer than a run may, then hands it to a person, saying so",
    () =>
      Effect.gen(function* () {
        const fake = waitingAtMost(onRedBase(), Duration.seconds(2));

        yield* runUntil(holding(yield* loaded, "10 hours"), fake, work, (run) =>
          Effect.succeed(run.status !== "running"),
        );

        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(
          fake.comments.some((comment) =>
            comment.body.includes(
              "CI on main stayed red for 2s, as long as a run holds a merge in place",
            ),
          ),
        ).toBe(true);
        expect(holdingComments(fake)).toHaveLength(1);
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "stops holding once a person has the pull request, and merges nothing",
    () =>
      Effect.gen(function* () {
        const fake = onRedBase();

        const finished = yield* changedWhile(
          holding(yield* loaded, "8 seconds"),
          fake,
          work,
          () => holdingComments(fake).length > 0,
          () => {
            fake.recordPhase(PR_ITEM, Phases.PHASES.issue.withPerson, { by: "zach" });
          },
        );

        expect(finished.status).toBe("skipped");
        expect(summaryOf(finished)).toContain("was handed to a person while its merge held");
        expect(fake.merge.requests).toEqual([]);
      }),
    ENGINE_TIMEOUT,
  );
});
