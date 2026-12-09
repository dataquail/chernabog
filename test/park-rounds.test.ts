// A repeat that parks, then fixes red CI, then parks again (#875, #876): the
// second park records its own round (awaiting-ci-2), not the first's, so the
// run that takes it up goes on in that round and the rounds the settings
// allow run out. Each organism whose repeat parks on CI.

import type { CiState, WorkItem } from "@chernabog/core";
import { Resume } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import {
  ADDRESS_REVIEW_SCENARIOS,
  ADDRESS_REVIEW_WORK_ITEM,
  IMPLEMENT_PARKING_SCENARIOS,
  IMPLEMENT_WORK_ITEM,
  RESOLVE_CONFLICTS_PARKING_SCENARIOS,
  RESOLVE_CONFLICTS_WORK_ITEM,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { type Fake, flowTriggered, ISSUE, PULL, repo, runToEnd } from "./sdk-fakes.ts";

const pending = (): CiState => ({ state: "pending", waitingOn: ["test"] });

const red = (): CiState => ({ state: "red", failedChecks: ["test"] });

const setupOf = (
  scenarios: ReadonlyArray<{ readonly title: string; readonly setup: () => Fake }>,
  titled: string,
) => Option.getOrThrow(Arr.findFirst(scenarios, (each) => each.title.includes(titled))).setup;

type Case = {
  readonly flow: string;
  readonly setup: () => Fake;
  readonly work: WorkItem;
  readonly item: string;
  readonly phase: string;
};

const CASES: ReadonlyArray<Case> = [
  {
    flow: "implement",
    setup: setupOf(IMPLEMENT_PARKING_SCENARIOS, "when CI is pending"),
    work: IMPLEMENT_WORK_ITEM,
    item: `issue-${ISSUE}`,
    phase: "awaiting-ci",
  },
  {
    flow: "implement",
    setup: setupOf(IMPLEMENT_PARKING_SCENARIOS, "adopted pull request's CI is pending"),
    work: IMPLEMENT_WORK_ITEM,
    item: `issue-${ISSUE}`,
    phase: "awaiting-adopted-ci",
  },
  {
    flow: "address-review",
    setup: setupOf(ADDRESS_REVIEW_SCENARIOS, "CI is green"),
    work: ADDRESS_REVIEW_WORK_ITEM,
    item: `pr-${PULL}`,
    phase: "awaiting-fix-ci",
  },
  {
    flow: "resolve-conflicts",
    setup: setupOf(RESOLVE_CONFLICTS_PARKING_SCENARIOS, "pending, then green"),
    work: RESOLVE_CONFLICTS_WORK_ITEM,
    item: `pr-${PULL}`,
    phase: "awaiting-conflict-ci",
  },
];

describe("a repeat that parks on CI, then fixes red, then parks again", () => {
  for (const { flow: name, item, phase, setup, work } of CASES) {
    effect(
      `${name}'s ${phase} records each round's park, and its rounds run out`,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism(name)).default;
          const handle = flowHandle(repo, name, flow);
          const fake = setup();
          fake.merge.ci = pending();

          const first = yield* runToEnd(handle, fake, work);

          expect(first.status).toBe("ended-at-park");
          expect(fake.phases()[item]).toBe(phase);

          const phases: Array<string> = [];
          let status = first.status;

          // CI went red, and once the fix is pushed, pends again: each run
          // that takes the park up fixes red in its round, and parks in the
          // next, until red has had every round.
          for (let take = 0; take < 12 && status === "ended-at-park"; take++) {
            fake.merge.ci = red();

            const taken = yield* Effect.fromOption(
              Arr.findFirst(yield* flowTriggered(fake, flow).pipe(Effect.orDie), (found) =>
                Option.isSome(Resume.takenUp(found)),
              ),
            ).pipe(Effect.orDie);

            fake.merge.ciReads.push(red());
            fake.merge.ci = pending();
            status = (yield* runToEnd(handle, fake, taken)).status;
            phases.push(String(fake.phases()[item]));
          }

          expect(phases[0]).toBe(`${phase}-2`);
          expect(status).not.toBe("ended-at-park");
        }),
      120_000,
    );
  }
});
