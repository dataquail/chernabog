// The atoms of a wait for CI, as an organism's own loop
// composes them. `ci.waitAndFix` decides everything in one block: how many
// rounds, what red means, when to give up. These only read, check or act,
// and say what happened; the organism's `repeat` decides.

import { activity, type FlowError, reportAs, StepFailed } from "@chernabog/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  type BaseBranch,
  type BranchName,
  defineAtom,
  givenScope,
  onBase,
  type PullRequestNumber,
  type StepScope,
  type WorktreePath,
} from "./block.ts";
import * as Ci from "./ci.ts";
import * as Events from "./events.ts";
import * as Implement from "./implement.ts";
import type { Settled } from "./resume.ts";
import * as Settings from "./settings.ts";

// What one round's reading of CI says: red with the checks that failed, or
// clear, which is green or a conflict with the base, where CI won't run.
const readingOf = (reading: {
  readonly state: string;
  readonly failedChecks?: ReadonlyArray<string>;
}) => ({
  state: Option.match(
    Option.liftPredicate(reading.state, (state) => state === "red"),
    { onNone: (): "clear" | "red" => "clear", onSome: (): "clear" | "red" => "red" },
  ),
  failedChecks: reading.failedChecks ?? [],
});

// The step names they share with ci.waitAndFix, which a path can't take twice.
const CI_STEPS = "ci";

// ci.deadline's step, and what it journals.
const DEADLINE_STEP = "ci-deadline";

const Deadline = Schema.Struct({ at: Schema.String });

// A reading of CI as ci.read journals it.
const Reading = Schema.Struct({
  state: Schema.Literals(["pending", "red", "clear"]),
  failedChecks: Schema.Array(Schema.String),
});

// A reading fails only as the step that read it: what else a journaled step
// may fail with, it can't.
const onlyStepFailed = (step: string) => (error: FlowError) => {
  if (error instanceof StepFailed) {
    return error;
  }

  return new StepFailed({ step, message: error.message });
};

// The blocks that ask a reviewer or an approver to look at a pull request
// again, which a document runs only after its wait for CI.
const ASKED_AGAIN_AFTER_CI = ["review.askReviewerAgain", "conflict.askApproverAgain"];

export const ciAtomBlocks = {
  // When a run that waits for CI in itself, over rounds, must stop waiting,
  // so all its rounds together stay inside a spoke's phase bound: a flow no
  // park can serve, as human-initiated, which a person starts. Journaled, so
  // a replay reads the same deadline.
  "ci.deadline": defineAtom({
    name: "ci.deadline",
    about:
      "Sets when this run stops waiting for CI: Settings.InRunWaitMost (an hour) from now, well inside a spoke's phase bound. ci.await given it as until waits no longer, in every round together.",
    inputKinds: {},
    outputKinds: { at: "when the run stops waiting for CI, as an ISO time" },
    outcomeKinds: {},
    stepNames: [DEADLINE_STEP],
    inputs: {},
    run: () =>
      activity(
        DEADLINE_STEP,
        Effect.gen(function* () {
          const most = yield* Settings.InRunWaitMost;

          return { at: DateTime.formatIso(DateTime.addDuration(yield* DateTime.now, most)) };
        }),
        Deadline,
      ).pipe(Effect.mapError(onlyStepFailed(DEADLINE_STEP))),
    raises: ["StepFailed"],
    contributes: {},
    outcomes: {},
    mustRoute: [],
  }),

  // It polls CI inside the run, holding its process until CI settles or
  // ciTimeout passes, and never parks: an organism's own park (#830, ADR 25's
  // amendment #837) replaces the polling, so the run ends while CI runs and a
  // new one takes the item up once it settles. A run that waits over rounds
  // gives it ci.deadline's time as `until`, so all its rounds stay inside a
  // spoke's phase bound.
  "ci.await": defineAtom({
    name: "ci.await",
    about:
      "Waits for the pull request's CI to settle, in a round of its own, and says whether it is red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run. It waits in its run for ciTimeout, and given until (from ci.deadline), never past it, reading CI once at least; then it raises CiTimedOut. A flow that can park reads CI with ci.read instead.",
    inputKinds: {
      pr: "PullRequestNumber",
      round: "the round of the loop it reads in",
      until: "from ci.deadline: when the run stops waiting for CI",
    },
    outputKinds: { state: "red or clear", failedChecks: "the checks that failed" },
    outcomeKinds: { red: "the checks that failed", clear: "nothing" },
    // Asking a reviewer or an approver to look again comes once CI on the
    // push has settled, never before.
    before: ASKED_AGAIN_AFTER_CI,
    stepNames: [CI_STEPS],
    waits: true,
    inputs: { pr: "required", round: "required", until: "optional" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly round: number;
      readonly until?: string;
    }) =>
      Implement.awaitCiRound(input.pr, input.round, {
        until: Option.map(Option.fromUndefinedOr(input.until), DateTime.makeUnsafe),
      }).pipe(Effect.map(readingOf)),
    raises: ["CiTimedOut", "NeedsHuman", "Skip", "StepFailed"],
    contributes: { settings: Settings.Ci.fields },
    outcomes: {
      red: (read: { readonly state: string; readonly failedChecks: ReadonlyArray<string> }) =>
        Option.liftPredicate(read.failedChecks, () => read.state === "red"),
      clear: (read: { readonly state: string }) =>
        Option.liftPredicate(read, () => read.state === "clear"),
    },
    mustRoute: ["clear"],
    exhaustive: true,
  }),

  // One reading, now, which never waits: an organism that parks while CI
  // pends (ADR 25, decision 11) reads it again in the run that takes the
  // park up. Journaled in its round, as a wait's first reading is
  // (ci-<round>-1).
  "ci.read": defineAtom({
    name: "ci.read",
    about:
      "Reads the pull request's CI once, now, in a round of its own (ci-<round>-1), and says whether it is pending, red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run.",
    inputKinds: { pr: "PullRequestNumber", round: "the round of the loop it reads in" },
    outputKinds: {
      state: "pending, red or clear",
      failedChecks: "the checks that failed",
    },
    outcomeKinds: { pending: "nothing", red: "the checks that failed", clear: "nothing" },
    // Asking a reviewer or an approver to look again comes once CI on the
    // push has settled, never before.
    before: ASKED_AGAIN_AFTER_CI,
    stepNames: [CI_STEPS],
    inputs: { pr: "required", round: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly round: number }) => {
      const step = `ci-${input.round}-1`;

      return activity(
        step,
        Effect.gen(function* () {
          const reading = yield* Ci.pullRequestState(input.pr);

          if (reading.state === "pending" && !(yield* Ci.conflicting(input.pr))) {
            return { state: "pending" as const, failedChecks: [] };
          }

          return readingOf(reading);
        }),
        Reading,
      ).pipe(Effect.mapError(onlyStepFailed(step)));
    },
    raises: ["StepFailed"],
    contributes: { settings: Settings.Ci.fields },
    outcomes: {
      pending: (read: { readonly state: string }) =>
        Option.liftPredicate(read, () => read.state === "pending"),
      red: (read: { readonly state: string; readonly failedChecks: ReadonlyArray<string> }) =>
        Option.liftPredicate(read.failedChecks, () => read.state === "red"),
      clear: (read: { readonly state: string }) =>
        Option.liftPredicate(read, () => read.state === "clear"),
    },
    mustRoute: ["pending", "clear"],
    exhaustive: true,
  }),

  // A park's until (ADR 25, decision 11): the parked item's source asks it,
  // outside any run, whether CI on the pull request has settled, so the item
  // is offered again; while it pends, the item is held, saying why.
  "ci.settled": defineAtom({
    name: "ci.settled",
    about:
      "Says whether the pull request's CI has settled: green, red, or conflicting with its base, where CI won't run. A park's until: its item is held while CI pends.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: {
      settled: "whether CI has settled",
      why: "why the item waits, while it does; empty once settled",
    },
    outcomeKinds: {},
    stepNames: [],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Implement.waitingOnCi(input.pr).pipe(
        Effect.map((pending): Settled =>
          Option.match(pending, {
            onNone: () => ({ settled: true, why: "" }),
            onSome: (why) => ({ settled: false, why }),
          }),
        ),
        reportAs("ci-settled"),
      ),
    raises: ["StepFailed"],
    // A CI run that finished on the pull request's branch may settle it, so it
    // wakes the flow whose park asks it.
    contributes: { settings: Settings.Ci.fields, wakeEvents: [Events.ciCompleted] },
    outcomes: {},
    mustRoute: [],
  }),

  "ci.withinRounds": defineAtom({
    name: "ci.withinRounds",
    about:
      "Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.",
    inputKinds: {
      round: "the round of the loop",
      failedChecks: "from ci.read's or ci.await's red",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    stepNames: [],
    // A round limit: with round wired to its repeat's, it bounds the repeat.
    boundsRounds: "round",
    inputs: { round: "required", failedChecks: "required" },
    run: (input: { readonly round: number; readonly failedChecks: ReadonlyArray<string> }) =>
      Implement.ciRoundsLeft(input.round, input.failedChecks),
    raises: ["CiRoundsSpent"],
    contributes: { settings: Settings.Ci.fields },
    outcomes: {},
    mustRoute: [],
  }),

  "ci.fix": defineAtom({
    name: "ci.fix",
    about:
      "Has the agent fix red CI in the worktree, and pushes the fix, in steps of the round's own: in this run's session, or the session given, such as the author's that answers a review, whose steps a scope names (fix-ci-1#review-2).",
    inputKinds: {
      pr: "PullRequestNumber",
      round: "the round of the loop",
      failedChecks: "from ci.read's or ci.await's red",
      worktree: "WorktreePath",
      branch: "BranchName",
      base: "Option<BaseBranch>",
      session: "AgentSession: the session the fix resumes, such as author.session's",
      scope: "StepScope: what its step names carry, such as review.scope's",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    stepNames: ["fix-ci"],
    // It waits on the agent's fix and pushes it, which CI then reads again,
    // so a loop through it doesn't spin.
    waits: true,
    inputs: {
      pr: "required",
      round: "required",
      failedChecks: "required",
      worktree: "required",
      branch: "required",
      base: "required",
      session: "optional",
      scope: "optional",
    },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly round: number;
      readonly failedChecks: ReadonlyArray<string>;
      readonly worktree: WorktreePath;
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
      readonly session?: Implement.AuthorSession;
      readonly scope?: StepScope;
    }) =>
      Implement.fixCi(
        input.pr,
        input.round,
        input.failedChecks,
        input.worktree,
        {
          ...Option.getOrElse(
            Implement.givenSession(input.session),
            () => Implement.thisRunsSession,
          ),
          branch: input.branch,
          ...onBase(input.base),
        },
        Option.match(givenScope(input.scope), {
          onNone: () => ({}),
          onSome: (id) => ({ id }),
        }),
      ),
    raises: ["NeedsHuman", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
    contributes: {},
    outcomes: {},
    mustRoute: [],
  }),
};
