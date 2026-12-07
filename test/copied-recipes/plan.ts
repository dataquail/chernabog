// Turns a spec into a body of work: claim the oldest issue labelled
// auto:plan, let the agent read it and the code in a read-only checkout and
// propose the tasks it splits into and which blocks which, check the plan,
// post it on the issue and wait for a person. Approved (auto:plan-approved),
// each task becomes a sub-issue of the spec, linked to the tasks that block
// it and labelled by its kind, and the spec becomes an epic (auto:epic). A
// comment asking for changes drafts it again. The agent answers with data
// only: the repo's other flows pick up its tasks by their labels.
//
// This file is chernabog's plan recipe, and this repo's to change:
// `chernabog recipes diff` shows how it differs from the recipe's current
// version. The names of its steps ("claim", "draft-plan-1") are the keys a
// run in flight resumes by, so renaming one restarts that step.

import {
  Blocks,
  Claims,
  defineFlow,
  Events,
  GitHub,
  Implement,
  NeedsHuman,
  Phases,
  Plan,
  reportAs,
  Resume,
  Routing,
  Settings,
  Skip,
  StatusLabels,
  type WorkItem,
} from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

// How long a posted plan waits for a person before the run hands it back.
const ANSWER_WITHIN = "14 days";

// Specs labelled auto:plan, oldest first, as work to start; with a board,
// only those whose Status is its readyStatus, routed by their assignees. Then
// specs whose posted plan a person has answered, or nobody answered within
// ANSWER_WITHIN: they wake the run still waiting on it, or a CI job's ended
// one is taken up by a new run, from the spec's record.
const trigger = Effect.gen(function* () {
  const github = yield* GitHub;
  const queued = yield* github.queuedIssuesLabelled(Plan.LABELS.plan);
  const answered = yield* Plan.answered(ANSWER_WITHIN);

  const specs = yield* Effect.forEach(queued, (issue) =>
    Implement.routed(issue, Implement.issueItem(issue, Option.some(Plan.LABELS.plan))),
  );

  return [...specs, ...answered];
}).pipe(
  // Every record it reads is checked first, as its document's are (ADR 21, decision 5).
  Blocks.checked("plan.queued", "plan.awaitAnswer", ...Phases.parkReadings("plan")),
  reportAs("trigger"),
);

// Nobody answered the plan in time: a person's to pick up.
const unanswered = new NeedsHuman({
  reason: `nobody answered the plan within ${ANSWER_WITHIN}`,
});

// Drafts, checks and proposes the plan, and waits for a person's answer,
// round after round until they approve it. Returns the run's summary, or,
// for a spec that needs answers first, the agent's draft with its questions.
// A run that takes up an answer to a plan an earlier run posted (`resumed`)
// acts on it first: makes the approved plan, or drafts the next round.
const planUntilApproved = (spec: number, resumed: Option.Option<Plan.Resumed>) =>
  Effect.gen(function* () {
    let changes = Option.none<string>();
    let first = 1;

    if (Option.isSome(resumed)) {
      const { round } = resumed.value;

      // The answer as the spec's record has it now; none yet, as for a run
      // started before a person answered, which waits again.
      const answer = yield* Plan.answerNow(spec, round, ANSWER_WITHIN).pipe(
        Effect.flatMap(
          Option.match({
            onSome: Effect.succeed,
            onNone: () => Plan.awaitAnswer(spec, round, ANSWER_WITHIN),
          }),
        ),
      );

      if (answer === "timeout") {
        return yield* unanswered;
      }

      if (answer === "approved") {
        const plan = yield* Plan.posted(spec, round);
        const created = yield* Plan.create(spec, plan);

        return yield* Plan.becomeEpic(spec, plan, created);
      }

      changes = Option.some(yield* Plan.changesAsked(spec, round));
      first = round + 1;
    }

    for (let round = first; ; round++) {
      const draft = yield* Plan.checkedDraft(spec, round, changes);

      if (draft.status === "needs-clarification") {
        return draft;
      }

      const plan = yield* Plan.propose(spec, round, draft);
      const answer = yield* Plan.awaitAnswer(spec, round, ANSWER_WITHIN);

      if (answer === "approved") {
        const created = yield* Plan.create(spec, plan);

        return yield* Plan.becomeEpic(spec, plan, created);
      }

      if (answer === "timeout") {
        return yield* unanswered;
      }

      changes = Option.some(yield* Plan.changesAsked(spec, round));
    }
  });

const work = (spec: number, item: WorkItem) =>
  Effect.gen(function* () {
    const resumed = Plan.resuming(item);

    // A run that takes up a plan an earlier run posted claims the spec again
    // as that run held it, saying nothing new on it; a new spec is claimed.
    if (Option.isSome(resumed)) {
      yield* Resume.claimAgainOn(Claims.issue(spec));
    } else {
      yield* Implement.claim(spec, yield* Implement.queuedBy(item));
    }

    // Each ending removes the plan's checkout first.
    const toPerson = (reason: string) =>
      Plan.doneDrafting(spec).pipe(
        Effect.andThen(Plan.handToHuman(spec, reason)),
        Effect.flatMap(Implement.endForPerson),
      );

    const outcome = yield* planUntilApproved(spec, resumed).pipe(
      Effect.catchTags({
        NeedsHuman: (needsHuman) => toPerson(needsHuman.reason),
        // Any other failure once the spec is claimed hands it to a person,
        // rather than leaving it claimed with nobody working on it.
        StepFailed: (failed) => toPerson(`${failed.step}: ${failed.message}`),
      }),
    );

    yield* Plan.doneDrafting(spec);

    if (Predicate.isString(outcome)) {
      return outcome;
    }

    return yield* Plan.askForClarification(spec, outcome).pipe(
      Effect.flatMap(Implement.endForPerson),
    );
  });

const workflow = (item: WorkItem) =>
  Effect.gen(function* () {
    const spec = yield* Implement.issueOf(item);

    // However the run ends, its claim on the spec goes; a run waiting on an
    // answer to its plan keeps it.
    return yield* work(spec, item).pipe(StatusLabels.releasing(Claims.issue(spec)));
  }).pipe(
    // An issue deleted or transferred under the run leaves nothing to do.
    Effect.catchTag("NotFound", (gone) => Effect.fail(new Skip({ reason: gone.message }))),
  );

// What config.yaml may set for this flow, under settings: or flows.<name>.settings.
const settings = Schema.Struct({
  ...Routing.Settings.fields,
  ...Settings.Labels.fields,
  ...Settings.Base.fields,
  ...Settings.Board.fields,
  ...Settings.Rules.fields,
  ...Settings.Plans.fields,
});

const flow = defineFlow({
  trigger,
  gate: Implement.gate,
  concurrency: 1,
  labels: Effect.map(Settings.declaredLabels, (set) => [...set, ...Plan.flowLabels]),
  settings,
  // A spec closed, or claimed by another run, ends the run as superseded.
  stillValid: Plan.stillValid,
  workflow,
});

// The GitHub events that can change what its trigger finds, so it wakes in CI
// rather than only on the schedule: a spec labelled auto:plan, and a person's
// answer on one, which wakes its run.
export default Events.declare(flow, {
  events: [Events.issueLabelled, Events.commentCreated],
  readsPhases: false,
});
