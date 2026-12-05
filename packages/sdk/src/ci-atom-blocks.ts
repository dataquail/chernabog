// The atoms of a wait for CI, as an organism's own loop
// composes them. `ci.waitAndFix` decides everything in one block: how many
// rounds, what red means, when to give up. These only read, check or act,
// and say what happened; the organism's `repeat` decides.

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  type BaseBranch,
  type BranchName,
  defineAtom,
  onBase,
  type PullRequestNumber,
  type WorktreePath,
} from "./block.ts";
import * as Implement from "./implement.ts";
import * as Settings from "./settings.ts";

// What one round's reading of CI says: red with the checks that failed, or
// clear, which is green or a conflict with the base, where CI won't run.
const readingOf = (reading: {
  readonly state: string;
  readonly failedChecks?: ReadonlyArray<string>;
}) => ({
  state: Option.match(
    Option.liftPredicate(reading.state, (state) => state === "red"),
    { onNone: () => "clear", onSome: () => "red" },
  ),
  failedChecks: reading.failedChecks ?? [],
});

// The step names they share with ci.waitAndFix, which a path can't take twice.
const CI_STEPS = "ci";

export const ciAtomBlocks = {
  // It polls CI inside the run, holding its process until CI settles or
  // ciTimeout passes, and never parks: an organism's own park (#830, ADR 25's
  // amendment #837) replaces the polling, so the run ends while CI runs and a
  // new one takes the item up once it settles.
  "ci.await": defineAtom({
    name: "ci.await",
    about:
      "Waits for the pull request's CI to settle, in a round of its own, and says whether it is red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run.",
    inputKinds: { pr: "PullRequestNumber", round: "the round of the loop it reads in" },
    outputKinds: { state: "red or clear", failedChecks: "the checks that failed" },
    outcomeKinds: { red: "the checks that failed", clear: "nothing" },
    stepNames: [CI_STEPS],
    waits: true,
    inputs: { pr: "required", round: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly round: number }) =>
      Implement.awaitCiRound(input.pr, input.round, {}).pipe(Effect.map(readingOf)),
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

  "ci.withinRounds": defineAtom({
    name: "ci.withinRounds",
    about:
      "Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.",
    inputKinds: { round: "the round of the loop", failedChecks: "from ci.await's red" },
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
      "Has the agent fix red CI in this run's session, in the worktree, and pushes the fix, in steps of the round's own.",
    inputKinds: {
      pr: "PullRequestNumber",
      round: "the round of the loop",
      failedChecks: "from ci.await's red",
      worktree: "WorktreePath",
      branch: "BranchName",
      base: "Option<BaseBranch>",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    stepNames: ["fix-ci"],
    inputs: {
      pr: "required",
      round: "required",
      failedChecks: "required",
      worktree: "required",
      branch: "required",
      base: "required",
    },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly round: number;
      readonly failedChecks: ReadonlyArray<string>;
      readonly worktree: WorktreePath;
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
    }) =>
      Implement.fixCi(
        input.pr,
        input.round,
        input.failedChecks,
        input.worktree,
        { ...Implement.thisRunsSession, branch: input.branch, ...onBase(input.base) },
        {},
      ),
    raises: ["NeedsHuman", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
    contributes: {},
    outcomes: {},
    mustRoute: [],
  }),
};
