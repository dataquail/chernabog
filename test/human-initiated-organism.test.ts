// The human-initiated organism (ADR 25, #825), written over the molecules
// @chernabog/recipes ships, compiles to an ordinary flow file and runs each
// of its recipe's scenarios as the recipe does, but for the differences
// named here.

import { DEFAULT_LABELS, Settings } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import humanInitiated from "../packages/recipes/flows/human-initiated.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import {
  HUMAN_INITIATED_SCENARIOS,
  HUMAN_INITIATED_WORK_ITEM,
  observe,
  type Observed,
  started,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { type Fake, ISSUE, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

// The recipe's run as the organism tells it, its intended difference: a
// branch with nothing committed past its base goes to a person with the
// push's own words (the agent finished without committing anything), where
// the recipe caught it and said "before open-pr". The organism's failure
// table routes an error; it doesn't reword it.
const reworded = (text: string) =>
  text.replace(
    "nothing was committed on auto/issue-3 before open-pr",
    "the agent finished without committing anything on auto/issue-3",
  );

const asTheOrganismSays = (run: Observed): Observed => ({
  ...run,
  summary: reworded(run.summary),
  comments: run.comments.map(reworded),
});

describe("the human-initiated organism runs as the recipe does", () => {
  for (const scenario of HUMAN_INITIATED_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism("human-initiated")).default;
          const { did, ends, settings, setup, wake } = scenario;

          const fromRecipe = yield* observe(
            humanInitiated,
            "human-initiated",
            setup,
            HUMAN_INITIATED_WORK_ITEM,
            wake,
            settings,
          );

          const fromOrganism = yield* observe(
            flow,
            "human-initiated",
            setup,
            HUMAN_INITIATED_WORK_ITEM,
            wake,
            settings,
          );

          expect(fromRecipe.status).toBe(ends);
          did(fromRecipe);
          expect(fromOrganism).toEqual(asTheOrganismSays(fromRecipe));
        }),
      60_000,
    );
  }
});

// A person starts each run, so nothing would take a park up: the organism
// waits for CI in its run, for the team's ciTimeout but never past
// Settings.InRunWaitMost (an hour), inside a spoke's phase bound.
describe("the human-initiated organism's wait for CI", () => {
  effect(
    "stops at the most a run may wait, under a longer ciTimeout, and goes to a person",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("human-initiated")).default;
        const fake = started();
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };

        // No time at all in a test, where it is an hour outside one.
        const atMost: Fake = {
          ...fake,
          services: Layer.merge(
            fake.services,
            Layer.succeed(Settings.InRunWaitMost, Duration.zero),
          ),
        };

        const finished = yield* runToEnd(
          flowHandle(repo, "human-initiated", flow),
          atMost,
          HUMAN_INITIATED_WORK_ITEM,
        );

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("still pending after");
        expect(fake.labelsOf(ISSUE)).toContain(DEFAULT_LABELS.needsHuman);
      }),
    60_000,
  );
});
