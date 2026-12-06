// The land organism (ADR 25, #825), written over the molecules
// @chernabog/recipes ships, compiles to an ordinary flow file and runs each
// of its recipe's scenarios as the recipe does, but for the differences
// named here.

import { Events } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import land from "../packages/recipes/flows/land.ts";
import { LAND_SCENARIOS, LAND_WORK_ITEM, observe, type Observed } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";

// The steps that park, which each form names apart, as the review
// organisms' do (#824): the recipe's hold, waiting in its run, and the
// organism's park on merge-held, and its move back to approved where the
// landing doesn't merge, which takes a held merge up off merge-held and
// writes nothing on a first run, whose App review left it approved.
const PARKING_STEP =
  /^(held-since-pr-\d+|merge-hold-limit-pr-\d+|merge-held-pr-\d+-.+|merge-pr-\d+-\d+|park-.+|await-.+|progress-(unshipped|stacked|conflicts)Approved)$/;

const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
  waitedInRun: false,
});

describe("the land organism runs as the recipe does", () => {
  for (const scenario of LAND_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism("land")).default;
          const { did, ends, settings, setup, wake } = scenario;
          const fromRecipe = yield* observe(land, "land", setup, LAND_WORK_ITEM, wake, settings);
          const fromOrganism = yield* observe(flow, "land", setup, LAND_WORK_ITEM, wake, settings);

          expect(fromRecipe.status).toBe(ends);
          did(fromRecipe);
          expect(parkingApart(fromOrganism)).toEqual(parkingApart(fromRecipe));
        }),
      60_000,
    );
  }
});

// The App's approval is a phase advance, which wakes the flow in CI, and CI
// finishing on a base wakes a merge it held.
describe("the land organism's wake-ups", () => {
  effect("are a phase advance and CI finishing", () =>
    Effect.gen(function* () {
      const flow = (yield* organism("land")).default;
      const declared = Option.getOrThrow(Events.of(flow));

      expect(declared.readsPhases).toBe(true);
      expect(declared.events.map((event) => event.event)).toContain("workflow_run");
    }),
  );
});
