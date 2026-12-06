// The post-merge organism (ADR 25, #825), written over the molecules
// @chernabog/recipes ships, compiles to an ordinary flow file and runs each
// of its recipe's scenarios as the recipe does, but for the differences
// named here.

import { DEFAULT_LABELS, Events, Resume } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import postMerge from "../packages/recipes/flows/post-merge.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import {
  MERGE_SHA,
  mergedPull,
  observe,
  type Observed,
  POST_MERGE_PARKING_SCENARIOS,
  POST_MERGE_SCENARIOS,
  POST_MERGE_WORK_ITEM,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { flowTriggered, PULL, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

// The steps that park, which each form names apart, the intended
// difference: the recipe's wait on its signal (awaiting-merge-ci,
// await-merge-ci-settled), and the organism's park on its phase.
const PARKING_STEP = /^(awaiting-merge-ci|park-.+|await-.+)$/;

const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
});

describe("the post-merge organism runs as the recipe does", () => {
  for (const scenario of [...POST_MERGE_SCENARIOS, ...POST_MERGE_PARKING_SCENARIOS]) {
    effect(
      scenario.title,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism("post-merge")).default;
          const { did, ends, settings, setup, wake } = scenario;
          const work = POST_MERGE_WORK_ITEM;
          const fromRecipe = yield* observe(postMerge, "post-merge", setup, work, wake, settings);
          const fromOrganism = yield* observe(flow, "post-merge", setup, work, wake, settings);

          expect(fromRecipe.status).toBe(ends);
          did(fromRecipe);
          expect(parkingApart(fromOrganism)).toEqual(parkingApart(fromRecipe));
        }),
      60_000,
    );
  }
});

describe("the post-merge organism's park on push CI", () => {
  // A watch parked on push CI, as the source offers it once `since` is long
  // enough ago.
  const parkedFor = (hours: number) =>
    Effect.gen(function* () {
      const flow = (yield* organism("post-merge")).default;
      const handle = flowHandle(repo, "post-merge", flow);
      const fake = mergedPull();
      fake.commitCi.set(MERGE_SHA, { state: "pending", waitingOn: ["test"], failedRuns: [] });

      const parked = yield* runToEnd(handle, fake, POST_MERGE_WORK_ITEM);

      expect(parked.status).toBe("ended-at-park");

      const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));

      expect(String(record.phase)).toBe("awaiting-merge-ci");

      const since = DateTime.formatIso(
        DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - hours * 60 * 60 * 1000),
      );

      fake.recordPhase(`pr-${PULL}`, "awaiting-merge-ci", {
        data: { ...Option.getOrThrow(record.data), since },
      });

      const offered = yield* flowTriggered(fake, flow, { ciTimeout: "2 hours" }).pipe(Effect.orDie);

      return { fake, flow, handle, offered };
    });

  effect("wakes on push CI finishing on the default branch, and on a pull request closing", () =>
    Effect.gen(function* () {
      const flow = (yield* organism("post-merge")).default;
      const declared = Option.getOrThrow(Events.of(flow));

      expect(declared.events).toContainEqual(Events.mergeCiCompleted);
      expect(declared.events).toContainEqual(Events.pullRequestClosed);
    }),
  );

  // In CI, a finished run wakes only the items whose record names its head
  // commit (Events.parkedOn): push CI on the merge commit wakes this watch.
  effect(
    "is woken by push CI finishing on the merge commit",
    () =>
      Effect.gen(function* () {
        const { fake } = yield* parkedFor(0);

        const records = [...fake.records()].map(
          ([item, found]) => [item, Option.getOrElse(found.data, () => ({}))] as const,
        );

        expect(Events.parkedOn(records, { sha: MERGE_SHA, pullRequests: [] })).toEqual([
          `pr-${PULL}`,
        ]);
      }),
    60_000,
  );

  effect(
    "is held, with why, while push CI pends and the watch has time left",
    () =>
      Effect.gen(function* () {
        const { offered } = yield* parkedFor(0);

        // The source passes over a merge an organism's watch parked on, and
        // its park holds it.
        expect(offered.map((found) => [found.key, found.held])).toEqual([
          [POST_MERGE_WORK_ITEM.key, "waits on push CI on merge56: test"],
        ]);
      }),
    60_000,
  );

  effect(
    "past the team's ciTimeout, goes to a person and ends the watch",
    () =>
      Effect.gen(function* () {
        const { fake, handle, offered } = yield* parkedFor(3);
        const [late] = offered.filter((found) => Option.isSome(Resume.takenUp(found)));

        expect(late.key).toBe(POST_MERGE_WORK_ITEM.key);
        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("stayed pending for 2h");
        expect(fake.phases()[`pr-${PULL}`]).toBe("watched");
        expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.eligible);
      }),
    60_000,
  );
});
