// The resolve-conflicts organism (ADR 25, #825), written over the molecules
// @chernabog/recipes ships, compiles to an ordinary flow file and runs each
// of its recipe's scenarios as the recipe does, but for the differences
// named here.

import { DEFAULT_LABELS, Resume } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import resolveConflicts from "../packages/recipes/flows/resolve-conflicts.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import {
  conflicting,
  observe,
  type Observed,
  RESOLVE_CONFLICTS_LAYER_SCENARIOS,
  RESOLVE_CONFLICTS_LAYER_WORK_ITEM,
  RESOLVE_CONFLICTS_PARKING_SCENARIOS,
  RESOLVE_CONFLICTS_SCENARIOS,
  RESOLVE_CONFLICTS_WORK_ITEM,
  type Scenario,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { flowTriggered, HEAD, PULL, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

// The steps that park, which each form names apart: the recipe's wait on its
// signal, and the organism's park on its phase.
const PARKING_STEP = /^(park-.+|await-.+|awaiting-conflict-ci.*)$/;

// The recipe's steps as the organism names them, its intended differences:
// - change.check pushes the merge as push-resolve, by its scope, where the
//   recipe's push was push-resolved;
// - the organism's read of CI is named by its round alone (ci-1-1), as
//   implement's and address-review's are, where the recipe's carried
//   #resolve;
// - a run that goes to a person while it waits on CI records with-person,
//   so the recipe's put-back of the review phase there, which the hand-off
//   then overwrites, the organism doesn't make.
const asTheOrganismNames = (run: Observed): Observed => ({
  ...run,
  steps: run.steps
    .map((step) => step.replace(/^push-resolved$/, "push-resolve"))
    .map((step) => step.replace(/^(ci-\d+-\d+)#resolve$/, "$1"))
    .filter((step) => run.status !== "needs-human" || step !== "review-restored#resolve"),
});

const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
});

const runsAsTheRecipe = (scenario: Scenario, work: typeof RESOLVE_CONFLICTS_WORK_ITEM) =>
  Effect.gen(function* () {
    const flow = (yield* organism("resolve-conflicts")).default;
    const { did, ends, settings, setup, wake } = scenario;

    const fromRecipe = yield* observe(
      resolveConflicts,
      "resolve-conflicts",
      setup,
      work,
      wake,
      settings,
    );

    const fromOrganism = yield* observe(flow, "resolve-conflicts", setup, work, wake, settings);

    expect(fromRecipe.status).toBe(ends);
    did(fromRecipe);
    expect(parkingApart(fromOrganism)).toEqual(parkingApart(asTheOrganismNames(fromRecipe)));

    return fromOrganism;
  });

describe("the resolve-conflicts organism runs as the recipe does", () => {
  for (const scenario of RESOLVE_CONFLICTS_SCENARIOS) {
    effect(scenario.title, () => runsAsTheRecipe(scenario, RESOLVE_CONFLICTS_WORK_ITEM), 60_000);
  }

  for (const scenario of RESOLVE_CONFLICTS_LAYER_SCENARIOS) {
    effect(
      scenario.title,
      () => runsAsTheRecipe(scenario, RESOLVE_CONFLICTS_LAYER_WORK_ITEM),
      60_000,
    );
  }
});

// The recipe parks too, but the run that takes its wait up is offered under a
// key of the record's (pr-7-awaiting-conflict-ci-1-…), where the organism's
// park keeps its work item's key, so only the organism is followed across
// the park here, against what the recipe's run does.
describe("the resolve-conflicts organism parks on its merge's CI", () => {
  for (const scenario of RESOLVE_CONFLICTS_PARKING_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism("resolve-conflicts")).default;
          const { did, ends, settings, setup, wake } = scenario;

          const run = yield* observe(
            flow,
            "resolve-conflicts",
            setup,
            RESOLVE_CONFLICTS_WORK_ITEM,
            wake,
            settings,
          );

          expect(run.status).toBe(ends);
          did(run);
          // It parked once, on its phase, over the review phase it put back.
          expect(run.steps).toContain("park-awaiting-conflict-ci");
          expect(run.steps).toContain("review-phase#resolve");
        }),
      60_000,
    );
  }
});

// A park on the merge's CI whose run parked long ago, as the source offers it.
describe("the resolve-conflicts organism's park on CI", () => {
  effect(
    "past the team's ciTimeout, goes to a person and asks no one again",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("resolve-conflicts")).default;
        const handle = flowHandle(repo, "resolve-conflicts", flow);
        const fake = conflicting();
        fake.submitted.push({ author: "data-quail", state: "APPROVED", commitSha: HEAD });
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };

        const parked = yield* runToEnd(handle, fake, RESOLVE_CONFLICTS_WORK_ITEM);

        expect(parked.status).toBe("ended-at-park");

        const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));

        expect(String(record.phase)).toBe("awaiting-conflict-ci");

        // Parked three hours ago, past the team's 2 hours.
        const since = DateTime.formatIso(
          DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - 3 * 60 * 60 * 1000),
        );

        fake.recordPhase(`pr-${PULL}`, "awaiting-conflict-ci", {
          data: { ...Option.getOrThrow(record.data), since },
        });

        // Offered to its author whoever review requests route the flow to,
        // as pr.conflicting offers a conflict, so its late hand-off runs.
        fake.people.requested = [];

        const [late] = (yield* flowTriggered(fake, flow, {
          ciTimeout: "2 hours",
          reviewRequested: "@me",
        }).pipe(Effect.orDie)).filter((found) => Option.isSome(Resume.takenUp(found)));

        expect(late.key).toBe(RESOLVE_CONFLICTS_WORK_ITEM.key);
        expect(late.elsewhere).toBeUndefined();
        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("CI on the merge didn't settle");
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.phases()[`pr-${PULL}`]).toBe("with-person");
        expect(fake.people.requested).toEqual([]);
      }),
    60_000,
  );
});

// A first run parked on CI for its merge, over a record at `phase`, and the
// world `settle` makes once it ended there; then the run its trigger starts.
const parkedThenTakenUp = (
  phase: "merge-held" | "approved",
  data: Option.Option<{ readonly key: string }>,
  settle: (fake: ReturnType<typeof conflicting>) => void,
) =>
  Effect.gen(function* () {
    const flow = (yield* organism("resolve-conflicts")).default;
    const handle = flowHandle(repo, "resolve-conflicts", flow);
    const fake = conflicting();
    fake.recordPhase(`pr-${PULL}`, phase, {
      ...Option.match(data, { onNone: () => ({}), onSome: (given) => ({ data: given }) }),
    });
    fake.merge.afterPush = Option.some({ state: "pending", waitingOn: ["test"] });

    const parked = yield* runToEnd(handle, fake, RESOLVE_CONFLICTS_WORK_ITEM);

    expect(parked.status).toBe("ended-at-park");
    settle(fake);

    const [taken] = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter((found) =>
      Option.isSome(Resume.takenUp(found)),
    );

    expect(taken.key).toBe(RESOLVE_CONFLICTS_WORK_ITEM.key);

    return { fake, run: yield* runToEnd(handle, fake, taken) };
  });

describe("the resolve-conflicts organism, taking its park up", () => {
  effect(
    "puts back the record it parked over, data and all",
    () =>
      Effect.gen(function* () {
        const { fake, run } = yield* parkedThenTakenUp(
          "merge-held",
          Option.some({ key: "pr-7-approved" }),
          (world) => {
            world.merge.ci = { state: "green" };
          },
        );

        expect(run.status).toBe("done");
        expect(fake.git.pushes).toBe(1);

        const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));

        expect(String(record.phase)).toBe("merge-held");
        expect(Option.map(record.data, (data) => data.key)).toEqual(Option.some("pr-7-approved"));
      }),
    60_000,
  );

  effect(
    "keeps the review of the record it parks over once, and puts it back",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("resolve-conflicts")).default;
        const handle = flowHandle(repo, "resolve-conflicts", flow);
        const fake = conflicting();
        fake.recordReview({ sha: HEAD, round: 1, verdict: "approve" }, "merge-held");
        fake.merge.afterPush = Option.some({ state: "pending", waitingOn: ["test"] });

        expect((yield* runToEnd(handle, fake, RESOLVE_CONFLICTS_WORK_ITEM)).status).toBe(
          "ended-at-park",
        );

        const parked = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));
        const data = Option.getOrThrow(parked.data);

        // The park's record carries the review itself; what it kept of the
        // record it parked over doesn't hold it again.
        expect(data.review).toMatchObject({ round: 1, verdict: "approve" });
        expect(data.carried).toMatchObject({
          over: { $record: { phase: "merge-held", data: "{}" } },
        });

        fake.merge.ci = { state: "green" };

        const [taken] = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter((found) =>
          Option.isSome(Resume.takenUp(found)),
        );

        expect((yield* runToEnd(handle, fake, taken)).status).toBe("done");

        const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));

        expect(String(record.phase)).toBe("merge-held");
        expect(Option.getOrThrow(record.data).review).toMatchObject({ round: 1 });
      }),
    60_000,
  );

  effect(
    "a new conflict while it waits parks over the record the park kept, not a person's",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("resolve-conflicts")).default;
        const handle = flowHandle(repo, "resolve-conflicts", flow);
        const fake = conflicting();
        fake.recordPhase(`pr-${PULL}`, "merge-held", { data: { key: "pr-7-approved" } });
        fake.merge.afterPush = Option.some({ state: "pending", waitingOn: ["test"] });

        expect((yield* runToEnd(handle, fake, RESOLVE_CONFLICTS_WORK_ITEM)).status).toBe(
          "ended-at-park",
        );

        // The base moved again while CI pended: a new run resolves the new
        // conflict, and parks over the review phase the first park kept.
        const again = yield* runToEnd(handle, fake, RESOLVE_CONFLICTS_WORK_ITEM);

        expect(again.status).toBe("ended-at-park");
        expect(fake.phases()[`pr-${PULL}`]).toBe("awaiting-conflict-ci");

        fake.merge.ci = { state: "green" };

        const [taken] = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter((found) =>
          Option.isSome(Resume.takenUp(found)),
        );

        expect((yield* runToEnd(handle, fake, taken)).status).toBe("done");

        const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));

        expect(String(record.phase)).toBe("merge-held");
        expect(Option.map(record.data, (data) => data.key)).toEqual(Option.some("pr-7-approved"));
      }),
    60_000,
  );

  effect(
    "once CI went red, fixes it in the session that resolved the conflict, and pushes the fix",
    () =>
      Effect.gen(function* () {
        const { fake, run } = yield* parkedThenTakenUp("approved", Option.none(), (world) => {
          world.merge.ci = { state: "red", failedChecks: ["test"] };
          world.merge.afterPush = Option.some({ state: "green" });
        });

        expect(run.status).toBe("done");
        // The merge's push, then the fix's.
        expect(fake.git.pushes).toBe(2);

        const [resolving] = fake.requests;
        const fixing = fake.requests.at(-1);

        expect(fixing?.prompt).toContain(`CI failed on pull request #${PULL}`);
        expect(fixing?.sessionId).toBe(resolving.sessionId);
        expect(fake.phases()[`pr-${PULL}`]).toBe("approved");
      }),
    60_000,
  );
});
