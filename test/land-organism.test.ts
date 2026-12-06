// The land organism (ADR 25, #825), written over the molecules
// @chernabog/recipes ships, compiles to an ordinary flow file and runs each
// of its recipe's scenarios as the recipe does, but for the differences
// named here.

import { DEFAULT_LABELS, Events, Phases } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import land from "../packages/recipes/flows/land.ts";
import { LAND_SCENARIOS, LAND_WORK_ITEM, observe, type Observed } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";

// The steps that park, which each form names apart, as the review
// organisms' do (#824): the recipe's hold, and its wait for a merge's checks
// after the first reading of them, waiting in its run, and the organism's
// park on its phase, and its move back to approved where the landing doesn't
// merge, which takes a held merge up off merge-held and writes nothing on a
// first run, whose App review left it approved.
const PARKING_STEP =
  /^(held-since-pr-\d+|merge-hold-limit-pr-\d+|merge-held-pr-\d+-.+|merge-pr-\d+-\d+|merge-ci-pr-\d+-1-(?:[2-9]|\d{2,})|merge-ci-wait-pr-\d+-.+|park-.+|await-.+|progress-(unshipped|stacked|conflicts)Approved)$/;

// The organism's wait for a merge's checks records merge-pending over
// approved, as the review organisms' does (#859), where the recipe, waiting
// in its run, leaves approved; a merged pull request's record ends there.
// The record projects auto:approved, which the App's review, in the fake,
// left unprojected.
const parkingApart = (run: Observed): Observed => {
  const pending = Object.values(run.phases).includes(Phases.PHASES.pullRequest.mergePending);

  return {
    ...run,
    steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
    phases: Object.fromEntries(
      Object.entries(run.phases).map(([item, phase]) => [
        item,
        Option.match(
          Option.liftPredicate(phase, (said) => said === Phases.PHASES.pullRequest.mergePending),
          { onNone: () => phase, onSome: () => Phases.PHASES.pullRequest.approved },
        ),
      ]),
    ),
    pullLabels: run.pullLabels.filter((label) => !(pending && label === DEFAULT_LABELS.approved)),
    waitedInRun: false,
  };
};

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
