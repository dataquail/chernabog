// The plan organism (ADR 25, #825), written over the atoms @chernabog/sdk
// ships, compiles to an ordinary flow file and runs each of its recipe's
// scenarios as the recipe does, but for the differences named here.

import { Compose, DEFAULT_LABELS, Events, Plan, Resume } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import plan from "../packages/recipes/flows/plan.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { documentOf } from "./compose-harness.ts";
import {
  observe,
  type Observed,
  PLAN,
  PLAN_SCENARIOS,
  PLAN_WORK_ITEM,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { flowTriggered, ISSUE, repo, repoFake, runToEnd, summaryOf } from "./sdk-fakes.ts";

// The steps that park, which each form names apart, the intended
// difference: the recipe's wait on its signals (plan-N-waits, await-…), and
// the organism's park on the spec's proposed record (park-proposed[-N]).
const PARKING_STEP = /^(plan-\d+-waits|park-.+|await-.+)$/;

const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
});

// The organism's run reads the answer once before it parks, and parks only
// on none yet, where the recipe's parks straight away: the other intended
// difference. A run's steps are listed once each, in the order they were
// first taken, so its readings come before the run that took it up claims
// the spec again; they are compared apart from the order.
const ANSWER_READ = /^plan-answer-(?:read-)?\d+$/;

const readingsApart = (run: Observed) => ({
  run: { ...run, steps: run.steps.filter((step) => !ANSWER_READ.test(step)) },
  // The organism's reading is plan-answer-read-<round>, the recipe's
  // plan-answer-<round>: compared by round.
  readings: run.steps
    .filter((step) => ANSWER_READ.test(step))
    .map((step) => step.replace("plan-answer-read-", "plan-answer-")),
});

describe("the plan organism runs as the recipe does", () => {
  for (const scenario of PLAN_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        Effect.gen(function* () {
          const flow = (yield* organism("plan")).default;
          const { did, ends, settings, setup, wake } = scenario;
          const fromRecipe = yield* observe(plan, "plan", setup, PLAN_WORK_ITEM, wake, settings);
          const fromOrganism = yield* observe(flow, "plan", setup, PLAN_WORK_ITEM, wake, settings);

          expect(fromRecipe.status).toBe(ends);
          did(fromRecipe);
          expect(readingsApart(parkingApart(fromOrganism))).toEqual(
            readingsApart(parkingApart(fromRecipe)),
          );
        }),
      60_000,
    );
  }
});

// The spec's record at the park: plan.propose's (the round, the plan's
// blob, where answers start) and the park's own.
const JoinedRecord = Schema.Struct({
  round: Schema.Finite,
  plan: Schema.String,
  after: Schema.Finite,
  flow: Schema.String,
  node: Schema.String,
  carried: Schema.Struct({ round: Schema.Finite }),
});

describe("the plan organism's park on a person's answer", () => {
  const SPEC = `issue-${ISSUE}`;

  // A spec whose plan the organism posted and parked on, with its record's
  // wait begun `days` ago.
  const parkedFor = (days: number, personas: ReadonlyArray<string> = ["chernabog-bot"]) =>
    Effect.gen(function* () {
      const flow = (yield* organism("plan")).default;
      const handle = flowHandle(repo, "plan", flow);
      const fake = repoFake("approve", { personas });
      fake.setLabels(ISSUE, [Plan.LABELS.plan]);
      fake.plans.push(PLAN);

      const parked = yield* runToEnd(handle, fake, PLAN_WORK_ITEM);

      expect(parked.status).toBe("ended-at-park");

      const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(SPEC)));

      const since = DateTime.formatIso(
        DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - days * 24 * 60 * 60 * 1000),
      );

      fake.recordPhase(SPEC, `${record.phase}`, {
        data: { ...Option.getOrThrow(record.data), since },
        blobs: record.blobs,
      });

      return { fake, flow, handle, record };
    });

  effect(
    "keeps the spec's proposed record, its plan and where answers start, beside what it carries",
    () =>
      Effect.gen(function* () {
        const { record } = yield* parkedFor(0);

        expect(`${record.phase}`).toBe("proposed");

        const data = yield* Schema.decodeUnknownEffect(JoinedRecord)(
          Option.getOrThrow(record.data),
        );

        expect([data.round, data.flow, data.node, data.carried.round]).toEqual([
          1,
          "plan",
          "steps[1].repeat.steps[3].on.pending.steps[0]",
          1,
        ]);
        // The plan's blob, which plan.create makes the approved plan from.
        expect(record.blobs).toHaveLength(1);
      }),
    60_000,
  );

  effect(
    "is held, with why, until a person answers, then offered under the spec's key",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFor(0);
        const offeredNow = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(offeredNow.map((found) => [found.key, found.held])).toEqual([
          [SPEC, "waits on a person's answer to the plan of round 1"],
        ]);

        fake.comment("Split the API in two.", "zach");

        const answered = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(answered.map((found) => [found.key, Option.fromUndefinedOr(found.held)])).toEqual([
          [SPEC, Option.none()],
        ]);
      }),
    60_000,
  );

  effect(
    "wakes on a label, and on a comment",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("plan")).default;
        const declared = Option.getOrThrow(Events.of(flow));

        expect(declared.events).toContainEqual(Events.issueLabelled);
        expect(declared.events).toContainEqual(Events.commentCreated);
      }),
    60_000,
  );

  // Past within, the source reads the answer first, as the recipe's wait
  // read it before it timed out: an answer that came while the ticks were
  // late is taken up as an answer.
  effect(
    "past 14 days, takes up an answer given meanwhile rather than calling it unanswered",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* parkedFor(15);
        fake.comment("Split the API in two.", "zach");

        const [answered] = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(Option.map(Resume.takenUp(answered), (park) => park.expired)).toEqual(
          Option.some(false),
        );

        const finished = yield* runToEnd(handle, fake, answered);

        expect(summaryOf(finished)).not.toContain("nobody answered");
        expect(fake.labelsOf(ISSUE)).not.toContain(DEFAULT_LABELS.needsHuman);
      }),
    60_000,
  );

  // Only the persona that parked takes its park up while it waits; another
  // of the repo's personas leaves it, whoever the spec is assigned to.
  effect(
    "is left for the persona that parked by any other",
    () =>
      Effect.gen(function* () {
        const { fake, flow, record } = yield* parkedFor(0, ["chernabog-bot", "zach"]);

        fake.recordPhase(SPEC, `${record.phase}`, {
          data: { ...Option.getOrThrow(record.data), persona: "zach" },
          blobs: record.blobs,
        });
        fake.comment("Split the API in two.", "zach");

        const [theirs] = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(theirs.elsewhere).toBe("parked by zach");
      }),
    60_000,
  );

  // plan.propose's record, before the park joins it (or after a spoke was
  // killed between them), names no park: plan.queued offers the spec, and
  // the park source neither holds it for a person nor offers it again.
  effect(
    "is offered once, by plan.queued, while plan.propose's record has no park on it",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("plan")).default;
        const fake = repoFake("approve");
        fake.setLabels(ISSUE, [Plan.LABELS.plan]);
        fake.recordPhase(SPEC, "proposed", { data: { round: 1, plan: "abc", after: 0 } });

        const offered = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(offered.map((found) => [found.key, Option.fromUndefinedOr(found.held)])).toEqual([
          [SPEC, Option.none()],
        ]);
      }),
    60_000,
  );

  // An earlier version's wait on proposed names no park either, and nothing
  // puts auto:plan back on its spec: held for a person, once, saying why,
  // rather than offered by nobody.
  effect(
    "is held for a person, once, when an earlier version's wait left it on proposed",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("plan")).default;
        const fake = repoFake("approve");
        fake.setLabels(ISSUE, [Plan.LABELS.proposed]);
        fake.recordPhase(SPEC, "proposed", { data: { round: 1, plan: "abc", after: 0 } });

        const offered = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(offered.map((found) => [found.key, Option.fromUndefinedOr(found.held)])).toEqual([
          [SPEC, Option.some(Resume.fromBeforeWhy("proposed"))],
        ]);
      }),
    60_000,
  );

  effect(
    "past 14 days with no answer, hands the spec to a person",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* parkedFor(15);
        const [late] = yield* flowTriggered(fake, flow).pipe(Effect.orDie);

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("nobody answered the plan within 14 days");
        expect(fake.labelsOf(ISSUE)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.labelsOf(ISSUE)).not.toContain(Plan.LABELS.proposed);
        // Nothing offers it again until a person queues it.
        expect(yield* flowTriggered(fake, flow).pipe(Effect.orDie)).toEqual([]);
        expect(fake.phases()[SPEC]).toBe("with-person");
      }),
    60_000,
  );
});

// The park carries only round: a way round to the next round sets the change
// comments anew (next: { changes }), so the next round never reads the ones
// the park was taken up with, and the record stays small. A way round that
// didn't set them would need them carried.
describe("what the plan organism's park carries", () => {
  const planText = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* path.fromFileUrl(new URL("../packages/recipes", import.meta.url));

    return yield* fs.readFileString(path.join(root, "documents", "plan.yaml"));
  });

  const problemsOf = (source: string) =>
    Result.match(Compose.generate(documentOf(source)), {
      onFailure: (problems) => problems.map((problem) => problem.message),
      onSuccess: () => [],
    });

  effect("is round alone, since every way round sets the change comments anew", () =>
    Effect.gen(function* () {
      const text = yield* planText;

      expect(text).toContain("carry: [round]");
      expect(problemsOf(text)).toEqual([]);
    }),
  );

  effect("is the change comments too, where a way round keeps them", () =>
    Effect.gen(function* () {
      const text = yield* planText;
      const keeping = text.replace("- next: { changes: asked.changes }", "- next: {}");

      expect(keeping).not.toBe(text);
      expect(problemsOf(keeping)).toContain(
        "answer and the steps after it read state.changes, from before it, and a run that takes up proposed starts at answer without it: carry it, or read it again after answer",
      );
    }),
  );
});
