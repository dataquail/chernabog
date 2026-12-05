// A flow document's waits on a person and on a red base, in its run (ADR 25,
// decision 11): a block never parks, so plan.awaitAnswer reads the answer
// again, durably, and pr.land holds a merge on a red base, until the wait
// settles in the run or runs out. One that runs out ends with what it means,
// named: nobody answered the plan within `within` (NeedsHuman), or CI on the
// base stayed red past mergeHoldTimeout (MergeRefused), each a person's.
// Interim: #824 and #825 make the plan and review organisms park instead.

import { type CiState, DEFAULT_LABELS, type Flow, type Json, Plan } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { documentOf, loadFlow, PLAN_DOCUMENT, REVIEW_DOCUMENT } from "./compose-harness.ts";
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

const SPEC_ITEM = `issue-${ISSUE}`;
const PR_ITEM = `pr-${PULL}`;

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

describe("the plan document's wait on a person's answer", () => {
  const work = item(SPEC_ITEM, { issue: ISSUE, label: Plan.LABELS.plan });

  const task = (key: string, kind: string, blockedBy: ReadonlyArray<string> = []) => ({
    key,
    title: `Do ${key}`,
    body: `What ${key} is.`,
    kind,
    blockedBy: [...blockedBy],
  });

  const PLAN: Json = {
    status: "plan",
    summary: "The schema first, then the API on it.",
    nodes: [task("api-schema", "auto"), task("api", "hybrid", ["api-schema"])],
  };

  // The plan document, with a person given `within` to answer.
  const within = (days: string) =>
    loadFlow(
      documentOf(
        PLAN_DOCUMENT.replace(
          "          with: { within: 14 days }\n",
          `          with: { within: ${days} }\n`,
        ),
      ),
    );

  const queued = () => {
    const fake = makeFake("approve");
    fake.setLabels(ISSUE, [Plan.LABELS.plan]);
    fake.plans.push(PLAN);

    return fake;
  };

  const planned = (flow: Flow) => flowHandle(repo, "plan", flow);

  effect(
    "takes an answer a person gives while it waits, and goes on in the same run",
    () =>
      Effect.gen(function* () {
        // About nine seconds to answer, read again about every second.
        const flow = yield* within("0.0001 days");
        const fake = queued();

        const finished = yield* changedWhile(
          planned(flow),
          fake,
          work,
          () => fake.phases()[SPEC_ITEM] === "proposed",
          () => {
            fake.setLabels(ISSUE, [...fake.labelsOf(ISSUE), Plan.LABELS.approved]);
          },
        );

        expect(finished.status).toBe("done");
        // An epic of every sub-issue it made, as the plan's tasks.
        expect(summaryOf(finished)).toBe(
          `#${ISSUE}: an epic of ${fake.graph.made.size} sub-issues`,
        );
        expect(fake.graph.made.size).toBeGreaterThan(0);
        expect(fake.phases()[SPEC_ITEM]).toBe("became-epic");
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "once nobody answered within, ends needing a person, saying so, and makes nothing",
    () =>
      Effect.gen(function* () {
        const flow = yield* within("0.00001 days");
        const fake = queued();

        const finished = yield* runUntil(planned(flow), fake, work, (run) =>
          Effect.succeed(run.status !== "running"),
        );

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("nobody answered the plan within 0.00001 days");
        expect(fake.graph.made.size).toBe(0);
        expect(fake.labelsOf(ISSUE)).toContain(DEFAULT_LABELS.needsHuman);
      }),
    ENGINE_TIMEOUT,
  );
});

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
});
