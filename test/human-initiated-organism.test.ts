// The human-initiated organism (ADR 25, #825), written over the molecules
// @chernabog/recipes ships, compiles to an ordinary flow file and runs each
// of its recipe's scenarios as the recipe does, but for the differences
// named here.

import { DEFAULT_LABELS, Settings } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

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

// The recipe's run as the organism tells it, its intended difference: it
// sets when its rounds of CI stop waiting, together (ci.deadline), once it
// opened the pull request, where the recipe waits each round anew.
const withDeadline = (steps: ReadonlyArray<string>) =>
  steps.flatMap((step) => [
    step,
    ...Option.toArray(
      Option.as(
        Option.liftPredicate(step, (said) => said === "open-pull-request"),
        "ci-deadline",
      ),
    ),
  ]);

const asTheOrganismSays = (run: Observed): Observed => ({
  ...run,
  steps: withDeadline(run.steps),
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
// waits for CI in its run, each round for the team's ciTimeout, but all its
// rounds together never past Settings.InRunWaitMost (an hour) from when it
// opened the pull request (ci.deadline), inside a spoke's phase bound.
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

  // ci.deadline bounds every round together, not each round: the time the
  // first round spent leaves the second only what is left of it.
  const waitingAtMost = (fake: ReturnType<typeof started>, most: Duration.Duration) => ({
    ...fake,
    services: Layer.merge(fake.services, Layer.succeed(Settings.InRunWaitMost, most)),
  });

  effect(
    "waits in a later round only for what is left of the run's time for CI",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("human-initiated")).default;
        const fake = started();
        fake.merge.ciReads.push({ state: "red", failedChecks: ["test"] });
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };

        const finished = yield* runToEnd(
          flowHandle(repo, "human-initiated", flow),
          waitingAtMost(fake, Duration.seconds(2)),
          HUMAN_INITIATED_WORK_ITEM,
        );

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("still pending after");
        // A round of its own would wait the whole two seconds again.
        expect(summaryOf(finished)).not.toContain("after 2s");
      }),
    60_000,
  );

  effect(
    "reads CI once in a round begun past the run's time for CI, and goes on when it passed",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("human-initiated")).default;
        const fake = started();
        fake.merge.ciReads.push({ state: "red", failedChecks: ["test"] });
        fake.merge.ci = { state: "green" };

        const finished = yield* runToEnd(
          flowHandle(repo, "human-initiated", flow),
          waitingAtMost(fake, Duration.zero),
          HUMAN_INITIATED_WORK_ITEM,
        );

        expect(finished.status).toBe("done");
      }),
    60_000,
  );
});
