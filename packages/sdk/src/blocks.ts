// Blocks: the pieces a flow document is composed from, each a step of the SDK
// with its inputs, outputs and failures declared. What a block's inputs and
// outputs are is typed by what they mean, so a document that wires a branch
// where a worktree goes doesn't compile. Its raises must name only errors
// its effect can raise, and the flow that uses it says what each means
// (ADR 25, decision 2).
//
// A value proves what happened to the world where a value alone can't show it:
// a pull request opens only from a push's `pushed`, and a push only from the
// agent's `committed`. These prove what must be true for a step to work, never
// what a team chooses: nothing here demands the local gate or CI.

import {
  activity,
  Claims,
  defineFlow,
  type FlowError,
  GitHub,
  type ItemLookup,
  NeedsHuman,
  Repo,
  reportAs,
  Run,
  type StillValid,
  type WorkflowServices,
  type WorkItem,
} from "@chernabog/core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  addressReviewBlocks,
  addressReviewSources,
  changesAskedSubject,
} from "./address-review-blocks.ts";
import * as Backfill from "./backfill.ts";
import {
  Approved,
  BaseBranch,
  BranchName,
  Committed,
  type Contribution,
  type Days,
  defineAtom,
  defineSource,
  type FailureContext,
  gather,
  givenScope,
  inLane,
  IssueNumber,
  type LaneId,
  laneSession,
  onBase,
  PersonTold,
  PullRequestNumber,
  pullRequestRef,
  Pushed,
  raisedIn,
  runStage,
  settle,
  type Source,
  stepIdOf,
  type StepScope,
  toldPerson,
  ToPerson,
  WorktreePath,
} from "./block.ts";
import { ciAtomBlocks } from "./ci-atom-blocks.ts";
import * as Epic from "./epic.ts";
import {
  epicBlocks,
  epicSources,
  epicSubject,
  laneScopes,
  loopStates as epicLoopStates,
} from "./epic-blocks.ts";
import * as Events from "./events.ts";
import { humanInitiatedBlocks } from "./human-initiated-blocks.ts";
import * as Hybrid from "./hybrid.ts";
import * as Implement from "./implement.ts";
import * as Ledger from "./ledger-check.ts";
import * as Phases from "./phases.ts";
import { NO_RECORD, PHASES } from "./phases.ts";
import { parkedSpec, queuedAgain } from "./plan.ts";
import { planBlocks, planLoopStates, planSources, specSubject } from "./plan-blocks.ts";
import {
  mergedSubject,
  parkedMerge,
  postMergeBlocks,
  postMergeSources,
} from "./post-merge-blocks.ts";
import * as PullRequest from "./pull-request.ts";
import { reReviewBlocks, reReviewSources } from "./re-review-blocks.ts";
import {
  conflictSubject,
  resolveConflictsBlocks,
  resolveConflictsSources,
} from "./resolve-conflicts-blocks.ts";
import * as Resume from "./resume.ts";
import * as Review from "./review.ts";
import { roundsBlocks } from "./rounds.ts";
import * as Routing from "./routing.ts";
import * as Settings from "./settings.ts";
import * as StatusLabels from "./status-labels.ts";
import { suited } from "./suits.ts";

const summaryOf = (pullRequest: PullRequestNumber, round: number) =>
  `#${pullRequest}: review ${round} requested changes`;

// What a step scope gives a block's steps.
const scoped = (scope?: StepScope, lane?: LaneId) =>
  Option.match(stepIdOf(scope, lane), {
    onNone: () => ({}),
    onSome: (id) => ({ id }),
  });

// The pull request whose description a fix keeps, when there is one.
const forPullRequest = (pr?: PullRequestNumber) =>
  Option.match(Option.fromUndefinedOr(pr), {
    onNone: () => ({}),
    onSome: (pullRequest) => ({ pullRequest }),
  });

// A push's step: `push`, or in a scope, `push-review-2`.
const pushStep = (scope?: StepScope) =>
  Option.match(givenScope(scope), {
    onNone: () => "push",
    onSome: (named) => `push-${named}`,
  });

// Whether a person was in the session that made the change; nothing said
// for a push given no session, as before sessions.
const madeWithPerson = (session?: Implement.AuthorSession) =>
  Option.match(Implement.givenSession(session), {
    onNone: () => ({}),
    onSome: (given) => ({ withPerson: given.withPerson === true }),
  });

const MergeState = Schema.Struct({ mergeable_state: Schema.String });

// Whether GitHub says the pull request conflicts with its base. Recorded, so
// a run that resumes takes the same path.
const conflicts = (pullRequest: number) =>
  activity(
    `conflicts-pr-${pullRequest}`,
    Effect.gen(function* () {
      const repo = yield* Repo;

      const pull = yield* (yield* GitHub).request(
        "GET",
        `/repos/${repo.slug}/pulls/${pullRequest}`,
        Option.none(),
      );

      return Schema.decodeUnknownOption(MergeState)(pull).pipe(
        Option.exists((state) => state.mergeable_state === "dirty"),
      );
    }),
    Schema.Boolean,
  );

// A pull request a step opened or published, as the steps after it name it.
type OpenedPullRequest = {
  readonly number: PullRequestNumber;
  readonly url: string;
  readonly draft?: boolean;
};

// Waits for CI on an adopted pull request inside the run, making a worktree
// only for a fix.
const waitPreparing = (pullRequest: number, branch: BranchName, base: Option.Option<BaseBranch>) =>
  Implement.waitForCiMaking(
    pullRequest,
    // The worktree is made only for a fix.
    Implement.prepareWorktree(branch, onBase(base)),
    { ...Implement.thisRunsSession, branch, ...onBase(base) },
    {},
  );

type MergeMethod = "squash" | "merge" | "rebase";

// Merges an approved pull request, for pr.land: only one on the automated
// path, and only when that's safe. While CI on its base is red the merge
// holds, inside the run (PullRequest.holdInRun); one refused because it
// conflicts with its base is left to resolve-conflicts.
const land = (pr: PullRequestNumber, method: MergeMethod) =>
  Effect.gen(function* () {
    if (!(yield* PullRequest.shipping(pr))) {
      return `#${pr} approved; a person merges`;
    }

    const waiting = yield* PullRequest.waitingOnLayer(pr);

    if (Option.isSome(waiting)) {
      return `#${pr} approved; ${waiting.value}`;
    }

    return yield* PullRequest.mergeHolding(pr, { method, inRun: true }).pipe(
      Effect.catchTag("MergeRefused", (refused) =>
        Effect.gen(function* () {
          if (yield* conflicts(pr)) {
            return `#${pr} approved, but it conflicts with its base; resolve-conflicts takes it`;
          }

          return yield* PullRequest.handToPerson(pr, refused.message);
        }),
      ),
    );
  });

type Merging = {
  readonly state: "merged" | "held" | "conflicts" | "pending";
  readonly summary: string;
  readonly base: string;
};

// One merge, for pr.merge: merged, pending while its checks run, held for a
// base that turned red, or, for a
// refusal because it conflicts with its base, left to resolve-conflicts. Any
// other refusal hands it to a person, as land does.
const mergeOnce = (pr: PullRequestNumber, method: MergeMethod) =>
  PullRequest.mergeOnce(pr, method).pipe(
    Effect.map((merged): Merging => {
      if (merged.state === "held") {
        return { state: "held", summary: "", base: merged.base };
      }

      if (merged.state === "pending") {
        return {
          state: "pending",
          summary: `#${pr} approved; its checks are still running, so it merges once they settle`,
          base: "",
        };
      }

      return { state: "merged", summary: merged.summary, base: "" };
    }),
    Effect.catchTag("MergeRefused", (refused) =>
      Effect.gen(function* () {
        if (yield* conflicts(pr)) {
          return {
            state: "conflicts",
            summary: `#${pr} approved, but it conflicts with its base; resolve-conflicts takes it`,
            base: "",
          } satisfies Merging;
        }

        return yield* PullRequest.handToPerson(pr, refused.message);
      }),
    ),
  );

// Step names more than one block uses.
const CI_STEPS = "ci";
const CLAIM_STEPS = "claim";
const HAND_OFF_STEPS = "hand-off";
const LOCAL_GATE_STEPS = "local-gate";
const OPEN_STEPS = "open-pull-request";
const PUSH_STEPS = "push";
const READ_PR_STEPS = "read-pr";
const WORKTREE_STEPS = "prepare-worktree";

// The blocks of the files beside this one.
const elsewhere = gather("block", "epic-blocks.ts", epicBlocks)
  .and("re-review-blocks.ts", reReviewBlocks)
  .and("address-review-blocks.ts", addressReviewBlocks)
  .and("resolve-conflicts-blocks.ts", resolveConflictsBlocks)
  .and("post-merge-blocks.ts", postMergeBlocks)
  .and("human-initiated-blocks.ts", humanInitiatedBlocks)
  .and("plan-blocks.ts", planBlocks)
  .and("ci-atom-blocks.ts", ciAtomBlocks)
  .and("rounds.ts", roundsBlocks);

// Everything a document can use, by the name it uses it by.
export const catalogue = elsewhere.and("blocks.ts", {
  "issue.claim": defineAtom({
    name: "issue.claim",
    // Only these let its claim go: an issue's and a spec's scopes, and the
    // engine for an epic's tasks.
    suits: ["epic", "issue", "spec"],
    fixed: ["adopt"],
    about:
      "Claims the issue, so only this run works on it, and settles its branch and base. With adopt, takes on an open pull request that already closes the issue instead.",
    inputKinds: {
      issue: "IssueNumber",
      queued: "how the issue was queued, from the trigger",
      adopt: "boolean: adopt a pull request that closes the issue",
      base: "Option<BaseBranch>: the base to build on",
      lane: "LaneId",
    },
    outputKinds: {
      branch: "BranchName",
      base: "Option<BaseBranch>",
      adopted: "the adopted pull request, if any",
    },
    outcomeKinds: {
      adopted:
        "an object: with as: adopted, adopted.number (PullRequestNumber), adopted.url, adopted.draft",
    },
    opensOn: { adopted: ["hand-off"] },
    // A run that takes the issue up after a park claims it again.
    claims: { item: "issue", keepOn: [] },
    stepNames: [CLAIM_STEPS],
    inputs: {
      issue: "required",
      queued: "optional",
      adopt: "optional",
      base: "optional",
      lane: "optional",
    },
    run: (input: {
      readonly issue: IssueNumber;
      readonly queued?: Implement.QueueOptions;
      readonly adopt?: boolean;
      readonly base?: Option.Option<BaseBranch>;
      readonly lane?: LaneId;
    }) =>
      Implement.claim(input.issue, {
        ...input.queued,
        ...onBase(input.base ?? Option.none()),
        ...inLane(input.lane),
        adopt: input.adopt === true,
      }).pipe(
        // An issue it won't take on is labelled, and its author told why.
        Effect.catchTag("NeedsHuman", toldPerson),
        Effect.map((claim) => ({
          branch: BranchName(claim.branch),
          base: Option.map(Option.fromUndefinedOr(claim.base), BaseBranch),
          adopted: claim.adopted,
        })),
      ),
    raises: ["PersonTold", "Skip", "StepFailed"],
    outcomes: {
      adopted: (claim: { readonly adopted?: Implement.Adopted }) =>
        Option.map(Option.fromUndefinedOr(claim.adopted), pullRequestRef),
    },
    contributes: { settings: Settings.Base.fields },
    mustRoute: [],
  }),

  "pr.awaitReady": defineAtom({
    name: "pr.awaitReady",
    fixed: ["within"],
    about:
      "Waits, parked, for the author of an adopted draft to mark it ready, up to `within`; goes to a person if they don't. Doesn't wait for one that isn't a draft.",
    inputKinds: {
      issue: "IssueNumber",
      adopted: "the adopted pull request, from issue.claim's adopted",
      within: 'how long, as "14 days"',
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    before: ["ci.waitPreparing", "issue.handOffAdopted"],
    inputs: { issue: "required", adopted: "required", within: "required" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly adopted: Implement.Adopted;
      readonly within: Days;
    }) =>
      Effect.gen(function* () {
        // A draft is its author's until they mark it ready.
        if (
          input.adopted.draft &&
          (yield* Implement.awaitReady(input.issue, input.adopted.number, input.within)) ===
            "timeout"
        ) {
          return yield* new NeedsHuman({
            reason: `#${input.adopted.number} is still a draft after ${input.within}`,
          });
        }
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    records: [
      { item: "issue", phase: PHASES.issue.awaitingReady },
      { item: "issue", phase: PHASES.issue.readyTimedOut },
    ],
    contributes: {
      labels: Implement.adoptionLabels,
      wakes: Implement.readied.pipe(reportAs("trigger")),
      wakeEvents: [Events.readyForReview],
      wakeReads: [{ item: "issue", phases: [PHASES.issue.awaitingReady] }],
    },
    outcomes: {},
    mustRoute: [],
  }),

  "pr.readDraft": defineAtom({
    name: "pr.readDraft",
    about:
      "Reads once whether the adopted pull request is still a draft (draft-read-<n>), and never waits: ready when its author has marked it ready, or it never was a draft; draft while it is, for a park on awaiting-ready with pr.markedReady as its until. A draft is its author's until they mark it ready.",
    inputKinds: { adopted: "the adopted pull request, from issue.claim's adopted" },
    outputKinds: { draft: "whether it is still a draft" },
    outcomeKinds: {
      ready: "nothing: go on with the adopted pull request",
      draft: "nothing: park until its author marks it ready",
    },
    before: ["ci.waitPreparing", "issue.handOffAdopted"],
    inputs: { adopted: "required" },
    run: (input: { readonly adopted: Implement.Adopted }) =>
      Effect.map(
        Option.match(
          Option.liftPredicate(input.adopted, (adopted) => adopted.draft),
          {
            onNone: () => Effect.succeed(false),
            onSome: (adopted) => Implement.draftRead(adopted.number),
          },
        ),
        (draft) => ({ draft }),
      ).pipe(reportAs("draft-read")),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    contributes: { labels: Implement.adoptionLabels },
    outcomes: {
      ready: (read: { readonly draft: boolean }) => Option.liftPredicate({}, () => !read.draft),
      draft: (read: { readonly draft: boolean }) => Option.liftPredicate({}, () => read.draft),
    },
    mustRoute: ["draft"],
  }),

  "pr.markedReady": defineAtom({
    name: "pr.markedReady",
    about:
      "Says whether the author has marked the adopted draft ready for review. A park's until: the issue is held, with why, while it is still a draft.",
    inputKinds: { pr: "PullRequestNumber: the adopted pull request, adopted.number" },
    outputKinds: {
      settled: "whether it is ready",
      why: "why the issue waits, while it does; empty once settled",
    },
    outcomeKinds: {},
    stepNames: [],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Implement.readySettled(input.pr).pipe(reportAs("ready-settled")),
    raises: ["StepFailed"],
    contributes: { wakeEvents: [Events.readyForReview] },
    outcomes: {},
    mustRoute: [],
  }),

  "pr.stillDraft": defineAtom({
    name: "pr.stillDraft",
    about:
      "Records the issue's ready-timed-out phase (ready-timed-out-<n>), so a person who queues it again starts a fresh wait, and stops the run for a person, saying the adopted pull request is still a draft past the park's within: a park's expired.",
    inputKinds: {
      issue: "IssueNumber",
      pr: "PullRequestNumber: the adopted pull request, adopted.number",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: { issue: "required", pr: "required" },
    run: (input: { readonly issue: IssueNumber; readonly pr: PullRequestNumber }) =>
      Effect.gen(function* () {
        const run = yield* Run;

        const within = Option.getOrElse(
          Option.map(Resume.takenUp(run.item), (park) => park.within),
          () => "its time",
        );

        yield* Implement.readyTimedOut(input.issue, input.pr);

        return yield* new NeedsHuman({ reason: `#${input.pr} is still a draft after ${within}` });
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    records: [{ item: "issue", phase: PHASES.issue.readyTimedOut }],
    contributes: {},
    outcomes: {},
    mustRoute: [],
  }),

  "ci.waitPreparing": defineAtom({
    name: "ci.waitPreparing",
    about:
      "Waits for CI on an adopted pull request with no worktree yet, making one only if CI needs a fix. It waits inside the run and never parks; CI that stays pending past ciTimeout raises CiTimedOut. Its output, the adopted pull request and its branch, is what the steps after it read.",
    inputKinds: {
      adopted: "the adopted pull request, from issue.claim's adopted",
      branch: "BranchName",
      base: "Option<BaseBranch>",
    },
    outputKinds: {
      adopted: "the adopted pull request, for issue.handOffAdopted",
      branch: "BranchName: its branch, for issue.handOffAdopted",
    },
    outcomeKinds: {},
    before: ["issue.handOffAdopted"],
    stepNames: [CI_STEPS, WORKTREE_STEPS],
    inputs: { adopted: "required", branch: "required", base: "required" },
    run: (input: {
      readonly adopted: Implement.Adopted;
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
    }) =>
      waitPreparing(input.adopted.number, input.branch, input.base).pipe(
        Effect.as({ adopted: input.adopted, branch: input.branch }),
      ),
    raises: ["CiTimedOut", "NeedsHuman", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
    contributes: { settings: Settings.Ci.fields },
    outcomes: {},
    mustRoute: [],
  }),

  "issue.handOffAdopted": defineAtom({
    name: "issue.handOffAdopted",
    about:
      "Hands an adopted pull request to review, marks it the persona's to answer reviews on, and tells the issue.",
    inputKinds: {
      issue: "IssueNumber",
      adopted: "the adopted pull request: issue.claim's adopted, or pr.read's",
      branch: "BranchName",
    },
    outputKinds: "a summary of the hand-off, for `end`'s summary",
    outcomeKinds: {},
    closes: ["hand-off"],
    stepNames: [HAND_OFF_STEPS],
    inputs: { issue: "required", adopted: "required", branch: "required" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly adopted: { readonly number: number; readonly url: string };
      readonly branch: BranchName;
    }) =>
      Implement.handOff(input.issue, input.adopted, Implement.adoptedOutcome(input.adopted), {
        needsReview: true,
        adoptedBranch: input.branch,
      }),
    raises: ["NeedsHuman", "NotFound", "PullRequestClosed", "Skip", "StepFailed"],
    records: [
      { item: "pull-request", phase: PHASES.pullRequest.reviewAsked },
      { item: "issue", phase: PHASES.issue.handedOff },
    ],
    contributes: { settings: Settings.Reviewers.fields, doctor: [Review.poolCheck] },
    outcomes: {},
    mustRoute: [],
  }),

  "worktree.prepare": defineAtom({
    name: "worktree.prepare",
    about:
      "Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.",
    inputKinds: {
      branch: "BranchName",
      base: "Option<BaseBranch>",
      lane: "LaneId",
      round: "the round of the loop it makes the worktree in",
    },
    outputKinds: "WorktreePath",
    outcomeKinds: {},
    stepNames: [WORKTREE_STEPS],
    inputs: { branch: "required", base: "required", lane: "optional", round: "optional" },
    run: (input: {
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
      readonly lane?: LaneId;
      readonly round?: number;
    }) =>
      Implement.prepareWorktree(input.branch, {
        ...onBase(input.base),
        ...inLane(input.lane),
      }).pipe(Effect.map(WorktreePath)),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "agent.implement": defineAtom({
    name: "agent.implement",
    about:
      "Has the agent implement the issue in the worktree and commit. It finishes done, or with questions for a person.",
    inputKinds: {
      issue: "IssueNumber",
      worktree: "WorktreePath",
      base: "Option<BaseBranch>",
      lane: "LaneId",
    },
    outputKinds: {
      outcome: "what the agent said: status, summary, title, body, questions",
      committed: "Committed: proof for a push",
    },
    outcomeKinds: { "needs-clarification": "what the agent said, with its questions" },
    before: ["gate.local"],
    opensOn: { "needs-clarification": ["ask-questions"] },
    inputs: { issue: "required", worktree: "required", base: "required", lane: "optional" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly worktree: WorktreePath;
      readonly base: Option.Option<BaseBranch>;
      readonly lane?: LaneId;
    }) =>
      Implement.implementWithAgent(input.issue, input.worktree, {
        ...onBase(input.base),
        ...inLane(input.lane),
      }).pipe(Effect.map((outcome) => ({ outcome, committed: new Committed({}) }))),
    raises: ["NeedsHuman", "NotFound", "Skip", "StepFailed"],
    outcomes: {
      "needs-clarification": (done: { readonly outcome: Implement.ImplementOutcome }) =>
        Option.liftPredicate(done.outcome, (outcome) => outcome.status === "needs-clarification"),
    },
    mustRoute: ["needs-clarification"],
    contributes: { settings: Settings.Rules.fields },
  }),

  "issue.askClarification": defineAtom({
    name: "issue.askClarification",
    about:
      "Posts the agent's questions as a comment on the issue, where its author sees them. Its output is the reason to end with. On a run's main path, end: needs-human and the run lets the claim go; in a lane, which goes on, follow it with issue.releaseClaim.",
    inputKinds: {
      issue: "IssueNumber",
      outcome: "what the agent said, from agent.implement's needs-clarification",
      queued: "how the issue was queued",
      lane: "LaneId",
    },
    outputKinds: "the reason, for `end: needs-human`",
    outcomeKinds: {},
    opens: ["release-claim"],
    closes: ["ask-questions"],
    inputs: { issue: "required", outcome: "required", queued: "optional", lane: "optional" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly outcome: Implement.ImplementOutcome;
      readonly queued?: Implement.QueueOptions;
      readonly lane?: LaneId;
    }) =>
      Implement.askForClarification(input.issue, input.outcome, {
        ...input.queued,
        ...inLane(input.lane),
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    records: [{ item: "issue", phase: PHASES.issue.askedQuestions }],
    contributes: {},
  }),

  "gate.local": defineAtom({
    name: "gate.local",
    about:
      "Runs the repo's local gate in the worktree, resuming the agent to fix a failure: this run's session, or its lane's, or the session given, such as the author's that answers a review. A scope names its steps (local-gate-1#review-2), and a pull request given has its description kept up to date by a fix.",
    inputKinds: {
      worktree: "WorktreePath",
      lane: "LaneId",
      session: "AgentSession: the session a fix resumes, such as author.session's",
      scope: "StepScope: what its step names carry, such as review.scope's",
      pr: "PullRequestNumber: the pull request whose description a fix keeps",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    before: ["branch.push", "pr.open", "stack.publish"],
    stepNames: [LOCAL_GATE_STEPS],
    inputs: {
      worktree: "required",
      lane: "optional",
      session: "optional",
      scope: "optional",
      pr: "optional",
    },
    run: (input: {
      readonly worktree: WorktreePath;
      readonly lane?: LaneId;
      readonly session?: Implement.AuthorSession;
      readonly scope?: StepScope;
      readonly pr?: PullRequestNumber;
    }) =>
      Effect.gen(function* () {
        const session = yield* Option.match(Implement.givenSession(input.session), {
          onNone: () => laneSession(input.lane),
          onSome: (given) => Effect.succeed(given),
        });

        return yield* Implement.localGate(input.worktree, {
          session,
          ...scoped(input.scope, input.lane),
          ...forPullRequest(input.pr),
        });
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    contributes: { settings: Settings.LocalGate.fields },
    outcomes: {},
    mustRoute: [],
  }),

  "branch.push": defineAtom({
    name: "branch.push",
    about:
      "Pushes the branch. Given the session that made the change, only one a person worked in may touch humanOnlyPaths; a scope names its step (push-review-2).",
    inputKinds: {
      worktree: "WorktreePath",
      branch: "BranchName",
      base: "Option<BaseBranch>",
      committed: "Committed: from agent.implement or author.address",
      session: "AgentSession: the session that made the change, such as author.session's",
      scope: "StepScope: what its step name carries, such as review.scope's",
    },
    outputKinds: { pushed: "Pushed: proof for pr.open" },
    outcomeKinds: {},
    stepNames: [PUSH_STEPS],
    inputs: {
      worktree: "required",
      branch: "required",
      base: "required",
      committed: "required",
      session: "optional",
      scope: "optional",
    },
    run: (input: {
      readonly worktree: WorktreePath;
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
      readonly committed: Committed;
      readonly session?: Implement.AuthorSession;
      readonly scope?: StepScope;
    }) =>
      Implement.push(pushStep(input.scope), input.worktree, input.branch, {
        ...onBase(input.base),
        ...madeWithPerson(input.session),
      }).pipe(Effect.as({ pushed: new Pushed({}) })),
    raises: ["NeedsHuman", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    // The push reads the integration base it pushes against, and the rules
    // that keep humanOnlyPaths to a change made in front of a person.
    contributes: { settings: { ...Settings.Base.fields, ...Settings.Rules.fields } },
  }),

  // A pull request as GitHub has it now. A run reads it back rather than
  // carry it across a park, which carries only ids and scalars (ADR 25,
  // decision 11), so the steps after it read alike whether or not it parked.
  "pr.read": defineAtom({
    name: "pr.read",
    about:
      "Reads the pull request as GitHub has it now: its number, URL, title, body and whether it is a draft. A step after a park reads it back by the number the park carried, rather than carry its text, as issue.handOff's summary is its description, and its draft state, which says whether issue.handOff asks for a review.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: {
      number: "PullRequestNumber",
      url: "its URL",
      title: "its title",
      body: "its whole body, as GitHub has it",
      description:
        "what its body says of the change, without the Closes lines and the footer Chernabog wrote: for issue.handOff's summary",
      draft: "whether it is a draft, which a person marks ready",
    },
    outcomeKinds: {},
    stepNames: [],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Effect.gen(function* () {
        const pull = yield* (yield* GitHub).pullRequest(input.pr);

        return {
          number: PullRequestNumber(pull.number),
          url: pull.url,
          title: pull.title,
          body: pull.body,
          description: Implement.descriptionOf(pull.body),
          draft: yield* PullRequest.isDraft(input.pr),
        };
      }).pipe(reportAs(READ_PR_STEPS)),
    raises: ["NotFound", "StepFailed"],
    contributes: {},
    outcomes: {},
    mustRoute: [],
  }),

  "pr.open": defineAtom({
    name: "pr.open",
    fixed: ["draft"],
    about:
      "Opens the pull request for the pushed branch, ready for review, or with draft: true as a draft. It leaves the hand-off to do: issue.handOff, which asks nobody to review a draft and tells the issue a person marks it ready; pr.readyForPerson, which gives it to a person as the run's success; or pr.handToPerson and end: needs-human.",
    inputKinds: {
      issue: "IssueNumber",
      outcome: "what the agent said",
      queued: "how the issue was queued",
      base: "Option<BaseBranch>",
      pushed: "Pushed: from branch.push",
      draft: "boolean: open it as a draft; false unless given",
    },
    outputKinds: {
      number: "PullRequestNumber",
      url: "its URL",
      draft: "boolean: whether it opened as a draft, for issue.handOff",
    },
    outcomeKinds: {},
    opens: ["hand-off"],
    stepNames: [OPEN_STEPS],
    inputs: {
      issue: "required",
      outcome: "required",
      queued: "required",
      base: "required",
      pushed: "required",
      draft: "optional",
    },
    run: (input: {
      readonly issue: IssueNumber;
      readonly outcome: Implement.ImplementOutcome;
      readonly queued: Implement.QueueOptions;
      readonly base: Option.Option<BaseBranch>;
      readonly pushed: Pushed;
      readonly draft?: boolean;
    }) =>
      Implement.openPullRequest(input.issue, input.outcome, {
        ...input.queued,
        ...onBase(input.base),
        draft: input.draft === true,
      }).pipe(Effect.map((opened) => ({ ...pullRequestRef(opened), draft: input.draft === true }))),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "ci.waitAndFix": defineAtom({
    name: "ci.waitAndFix",
    about:
      "Waits for CI inside the run, having the agent fix red in the worktree, up to the repo's limit of rounds; CI that stays pending past ciTimeout raises CiTimedOut. It never parks: an organism that parks while CI runs reads it with ci.read and parks itself. Its output, the pull request, is what the steps after it read. In an epic's task lane, CI still pending ends the lane instead, recording the task's issue awaiting-task-ci (ci-left), and epic.settleCi takes the task up once CI settles.",
    inputKinds: {
      pr: "a pull request, from pr.open or stack.publish",
      worktree: "WorktreePath",
      branch: "BranchName",
      base: "Option<BaseBranch>",
      lane: "LaneId",
    },
    outputKinds: { pr: "the pull request, for issue.handOff" },
    outcomeKinds: {},
    before: ["issue.handOff"],
    stepNames: [CI_STEPS],
    inputs: {
      pr: "required",
      worktree: "required",
      branch: "required",
      base: "required",
      lane: "optional",
    },
    run: (input: {
      readonly pr: OpenedPullRequest;
      readonly worktree: WorktreePath;
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
      readonly lane?: LaneId;
    }) =>
      Effect.gen(function* () {
        const session = yield* laneSession(input.lane);
        const target = { ...session, branch: input.branch, ...onBase(input.base) };
        const epicLane = Option.all([yield* Epic.LaneCi, Option.fromUndefinedOr(input.lane)]);
        const facts = { pr: input.pr };

        // An epic's task can't park on its own: CI still pending ends its
        // lane, and a later round takes the task up (epic.settleCi).
        if (Option.isSome(epicLane)) {
          const [slot, lane] = epicLane.value;

          const left = yield* Implement.waitForCiLeaving(input.pr.number, input.worktree, target, {
            id: lane,
          });

          for (const round of Option.toArray(left)) {
            return yield* Epic.leaveLane(
              yield* Epic.leftOnCi(
                {
                  issue: slot.issue,
                  pullRequest: input.pr.number,
                  lane,
                  branch: input.branch,
                  ...Option.match(input.base, {
                    onNone: () => ({}),
                    onSome: (base) => ({ base }),
                  }),
                },
                round,
              ),
            );
          }

          return facts;
        }

        yield* Implement.waitForCi(input.pr.number, input.worktree, target, inLane(input.lane));

        return facts;
      }),
    raises: ["CiTimedOut", "NeedsHuman", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
    contributes: { settings: Settings.Ci.fields },
    outcomes: {},
    mustRoute: [],
  }),

  "issue.handOff": defineAtom({
    name: "issue.handOff",
    about:
      "Asks a reviewer from the pool for a review, and tells the issue, with the summary. A draft from pr.open asks nobody: the issue is told a person marks it ready for review.",
    inputKinds: {
      issue: "IssueNumber",
      pr: "a pull request, from pr.open, pr.read or stack.publish",
      summary: "what to tell the issue changed: the pull request's body, from pr.read",
      lane: "LaneId",
    },
    outputKinds: "a summary of the hand-off, for `end`'s summary",
    outcomeKinds: {},
    closes: ["hand-off"],
    stepNames: [HAND_OFF_STEPS],
    inputs: { issue: "required", pr: "required", summary: "required", lane: "optional" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly pr: {
        readonly number: PullRequestNumber;
        readonly url: string;
        readonly draft?: boolean;
      };
      readonly summary: string;
      readonly lane?: LaneId;
    }) =>
      Implement.handOff(
        input.issue,
        { number: input.pr.number, url: input.pr.url },
        { status: "done", summary: input.summary, title: "", body: "" },
        {
          // A draft is a person's to mark ready, and to ask for its review.
          needsReview: input.pr.draft !== true,
          draft: input.pr.draft === true,
          ...inLane(input.lane),
        },
      ),
    raises: ["NeedsHuman", "NotFound", "PullRequestClosed", "Skip", "StepFailed"],
    records: [
      { item: "pull-request", phase: PHASES.pullRequest.reviewAsked },
      { item: "pull-request", phase: PHASES.pullRequest.draft },
      { item: "issue", phase: PHASES.issue.handedOff },
    ],
    contributes: { settings: Settings.Reviewers.fields, doctor: [Review.poolCheck] },
    outcomes: {},
    mustRoute: [],
  }),

  "review.round": defineAtom({
    name: "review.round",
    fixed: ["role"],
    // A single review gives its round; a loop's rounds take theirs from the loop.
    either: ["round"],
    about: "Has a fresh agent session review the pull request and post a real GitHub review.",
    inputKinds: {
      pr: "PullRequestNumber",
      round:
        "it names the review's steps: 1 for a single review, and in a repeat, round from the loop, so each round's review is a new one",
      role: "any name, such as reviewer. Optional in config: flows.<flow>.agents.<role> picks the agent for it, and without that it's the flow's agent",
    },
    outputKinds: {
      verdict: "approve or request-changes",
      changesAsked: "a summary, for `end`'s summary",
    },
    outcomeKinds: {
      approve: "an object: with as: verdict, verdict.approved is the Approved proof for pr.land",
      changes: "nothing",
    },
    inputs: { pr: "required", round: "required", role: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly round: number;
      readonly role: string;
    }) =>
      Effect.gen(function* () {
        const review = yield* Review.round(input.pr, input.round, { role: input.role });
        yield* Review.doneReviewing(input.pr);

        return {
          verdict: review.verdict,
          changesAsked: summaryOf(input.pr, input.round),
        };
      }),
    raises: ["NeedsHuman", "NotFound", "PullRequestClosed", "Skip", "StepFailed"],
    outcomes: {
      approve: (review: { readonly verdict: string }) =>
        Option.liftPredicate({ approved: new Approved({}) }, () => review.verdict === "approve"),
      changes: (review: { readonly verdict: string }) =>
        Option.liftPredicate({}, () => review.verdict !== "approve"),
    },
    mustRoute: ["approve", "changes"],
    exhaustive: true,
    records: [
      { item: "pull-request", phase: PHASES.pullRequest.changesAsked, on: "changes" },
      { item: "pull-request", phase: PHASES.pullRequest.approved, on: "approve" },
    ],
    contributes: { settings: { ...Settings.Reviewers.fields, ...Settings.Rules.fields } },
  }),

  // A pull request that changes a behavior spec goes to a person before any
  // persona reviews, addresses or merges it (ADR 22, decision 3).
  "pr.specGuard": defineAtom({
    name: "pr.specGuard",
    about:
      "Hands the pull request to a person, labelled auto:needs-human with why, when it changes a behavior spec (a .feature file under test/features/) that no person approved as it stands, and the run ends needs-human. Only a person's approving review of a head with the same feature files clears it: a trusted login that isn't one of the repo's personas. Put it first in a flow that reviews, addresses or merges pull requests; pr.land's merge checks again.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: { pr: "required" },
    // A spec no person approved hands the pull request to one, saying why.
    run: (input: { readonly pr: PullRequestNumber }) =>
      PullRequest.specGuard(input.pr).pipe(Effect.catchTag("NeedsHuman", toldPerson)),
    raises: ["NotFound", "PersonTold", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // Chernabog merges only pull requests on the automated path (auto:ship), and
  // only when that's safe; a person merges any other. A layer of a stack waits,
  // approved, for the layer below. One refused because it conflicts with its
  // base is left to resolve-conflicts.
  "pr.land": defineAtom({
    name: "pr.land",
    fixed: ["method"],
    about:
      "Merges an approved pull request only if it is labelled auto:ship (the repo's ship label), and when that's safe. Without the label it merges nothing: a person does. With holdMergesOnBrokenBase, while CI on its base is red the merge holds inside the run, saying so once, for at most mergeHoldTimeout, or ciTimeout where that is unset, and then goes to a person; it never parks. One that conflicts is left to resolve-conflicts.",
    inputKinds: {
      pr: "PullRequestNumber",
      approved: "Approved: from review.round",
      method: "squash, merge or rebase",
    },
    outputKinds: "a summary, for `end`'s summary",
    outcomeKinds: {},
    inputs: { pr: "required", approved: "required", method: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly approved: Approved;
      readonly method: MergeMethod;
    }) =>
      // A merge GitHub refuses hands the pull request to a person, saying why.
      land(input.pr, input.method).pipe(Effect.catchTag("NeedsHuman", toldPerson)),
    raises: ["NotFound", "PersonTold", "PullRequestClosed", "Skip", "StepFailed"],
    contributes: {
      settings: { ...Settings.Base.fields, ...Settings.MergeHold.fields },
      // Wakes nothing, and starts nothing: a document's hold waits inside
      // the run. Kept, deprecated (#694), so a document's pr.land still
      // validates.
      wakes: PullRequest.baseTurnedGreen.pipe(reportAs("trigger")),
    },
    outcomes: {},
    mustRoute: [],
  }),

  // The atoms of a landing, which an organism composes itself (ADR 25): what
  // pr.land decides in one block, each says what it found, and the organism's
  // own park holds a merge while the base is red. Only a pull request labelled
  // auto:ship merges, and every one of merge's checks runs before it does.
  "pr.ships": defineAtom({
    name: "pr.ships",
    about:
      "Says whether chernabog may merge the pull request: only one labelled auto:ship (the repo's ship label), and never as the reviewer App. Without the label, its outcome unshipped says a person merges it.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: { ships: "whether it may merge", summary: "a summary, for `end`'s summary" },
    outcomeKinds: { unshipped: "an object: summary, that a person merges it" },
    // It reads in ships-pr-7.
    stepNames: ["ships"],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Effect.map(PullRequest.shipping(input.pr), (ships) => ({
        ships,
        summary: `#${input.pr} approved; a person merges`,
      })),
    raises: ["NeedsHuman", "NotFound", "Skip", "StepFailed"],
    outcomes: {
      unshipped: (read: { readonly ships: boolean; readonly summary: string }) =>
        Option.liftPredicate({ summary: read.summary }, () => !read.ships),
    },
    mustRoute: ["unshipped"],
    contributes: {},
  }),

  "pr.waitingOnLayer": defineAtom({
    name: "pr.waitingOnLayer",
    about:
      "Says whether the pull request, a layer of a stack, waits for the layer below rather than merging: its outcome stacked says why. The epic run that stacked it merges it once the layer below has merged and it is on the base.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: { waiting: "whether it waits", summary: "a summary, for `end`'s summary" },
    outcomeKinds: { stacked: "an object: summary, what it waits on" },
    // It reads in layer-below-pr-7.
    stepNames: ["layer-below"],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Effect.map(PullRequest.waitingOnLayer(input.pr), (waiting) => ({
        waiting: Option.isSome(waiting),
        summary: `#${input.pr} approved; ${Option.getOrElse(waiting, () => "")}`,
      })),
    raises: ["NeedsHuman", "NotFound", "Skip", "StepFailed"],
    outcomes: {
      stacked: (read: { readonly waiting: boolean; readonly summary: string }) =>
        Option.liftPredicate({ summary: read.summary }, () => read.waiting),
    },
    mustRoute: ["stacked"],
    contributes: { settings: Settings.Base.fields },
  }),

  "pr.baseRed": defineAtom({
    name: "pr.baseRed",
    about:
      "Says whether the pull request's merge holds for its base: with holdMergesOnBrokenBase, while CI on its base branch is red, its outcome red names the base. It holds nothing itself: the organism says so (pr.sayHeld) and parks, with pr.baseSettled as the park's until.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: { red: "whether the base is red", base: "the base branch, while it is" },
    outcomeKinds: { red: "an object: base, the branch whose CI is red" },
    stepNames: ["base-ci"],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Effect.map(PullRequest.baseHolding(input.pr), (held) => ({
        red: Option.isSome(held),
        base: Option.getOrElse(held, () => ""),
      })),
    raises: ["NeedsHuman", "NotFound", "Skip", "StepFailed"],
    outcomes: {
      red: (read: { readonly red: boolean; readonly base: string }) =>
        Option.liftPredicate({ base: read.base }, () => read.red),
    },
    mustRoute: ["red"],
    contributes: { settings: { ...Settings.Base.fields, ...Settings.MergeHold.fields } },
  }),

  "pr.sayHeld": defineAtom({
    name: "pr.sayHeld",
    about:
      "Says on the pull request that its merge holds while CI on its base is red, and merges once CI there is green again.",
    inputKinds: { pr: "PullRequestNumber", base: "the base branch, from pr.baseRed's red" },
    outputKinds: "nothing",
    outcomeKinds: {},
    // It comments in comment-pr-7-<hash>.
    stepNames: ["comment"],
    inputs: { pr: "required", base: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly base: string }) =>
      PullRequest.sayHeld(input.pr, input.base),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // A held merge's park's expired steps say why it goes to a person by the
  // limit its source read (#860): the team's mergeHoldTimeout, or the
  // document's default. It reads the run's item and writes nothing.
  "pr.heldTooLong": defineAtom({
    name: "pr.heldTooLong",
    about:
      "Says why a held merge goes to a person once its park's within has passed, by how long it held: the team's setting the park reads, or its default. For a held merge's expired steps, before pr.handToPerson; outside them it says only that the merge held too long.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: "the reason, for pr.handToPerson",
    outcomeKinds: {},
    stepNames: [],
    inputs: { pr: "required" },
    run: (_input: { readonly pr: PullRequestNumber }) =>
      Effect.map(Run.use(Effect.succeed), (run) =>
        Option.match(
          Option.flatMap(Resume.takenUp(run.item), (park) => Option.fromUndefinedOr(park.within)),
          {
            onNone: () =>
              "The merge held too long while CI on its base was red, and didn't go on: a person decides whether it lands.",
            onSome: (within) =>
              `The merge held for ${within} while CI on its base was red, and didn't go on: a person decides whether it lands.`,
          },
        ),
      ),
    raises: [],
    outcomes: {},
    mustRoute: [],
    contributes: { settings: Settings.MergeHold.fields },
  }),

  // A park's until: the parked item's source asks it, outside any run.
  "pr.baseSettled": defineAtom({
    name: "pr.baseSettled",
    about:
      "Says whether a held merge may go on: CI on the pull request's base is no longer red, or the pull request closed or merged. A park's until: its item is held while the base is red.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: {
      settled: "whether the merge may go on",
      why: "why the item waits, while it does; empty once settled",
    },
    outcomeKinds: {},
    stepNames: [],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      PullRequest.baseSettled(input.pr).pipe(reportAs("base-settled")),
    raises: ["NotFound", "StepFailed"],
    // A CI run that finished on the base may turn it green, so it wakes the
    // flow whose park asks it.
    contributes: {
      settings: { ...Settings.Base.fields, ...Settings.MergeHold.fields },
      wakeEvents: [Events.ciCompleted],
    },
    outcomes: {},
    mustRoute: [],
  }),

  "pr.merge": defineAtom({
    name: "pr.merge",
    fixed: ["method"],
    about:
      "Merges the pull request with every one of merge's checks: its spec guard, its checks green, the review its record keeps on its head, no humanOnlyPaths, and GitHub's rules. Merge only what pr.ships says ships. It waits for nothing: checks still running are its outcome pending, which an organism parks on until ci.settled, then merges again from the start. A base that turned red since pr.baseRed looked is its outcome held; one that conflicts with its base is its outcome conflicts, left to resolve-conflicts; any other refusal hands it to a person, saying why.",
    inputKinds: { pr: "PullRequestNumber", method: "squash, merge or rebase" },
    outputKinds: {
      state: "merged, pending, held or conflicts",
      summary: "a summary, for `end`'s summary",
      base: "the base branch, while the merge holds",
    },
    outcomeKinds: {
      held: "an object: base, the branch whose CI turned red",
      conflicts: "an object: summary, that resolve-conflicts takes it",
      pending: "an object: summary, that it merges once its checks settle",
    },
    // The families of the steps it writes (merge-pr-7, merge-ci-pr-7-1-1,
    // spec-guard-merge-pr-7, conflicts-pr-7), and pr.land's, which merges in
    // merge-pr-7 too, so compose refuses the two on one path. A hand-off it
    // makes (needs-human-pr-7) ends the run, so nothing after it shares that.
    stepNames: ["merge", "merge-ci", "spec-guard-merge", "conflicts", "pr.land"],
    inputs: { pr: "required", method: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly method: MergeMethod }) =>
      mergeOnce(input.pr, input.method).pipe(Effect.catchTag("NeedsHuman", toldPerson)),
    raises: ["NotFound", "PersonTold", "PullRequestClosed", "Skip", "StepFailed"],
    outcomes: {
      held: (merged: { readonly state: string; readonly base: string }) =>
        Option.liftPredicate({ base: merged.base }, () => merged.state === "held"),
      conflicts: (merged: { readonly state: string; readonly summary: string }) =>
        Option.liftPredicate({ summary: merged.summary }, () => merged.state === "conflicts"),
      pending: (merged: { readonly state: string; readonly summary: string }) =>
        Option.liftPredicate({ summary: merged.summary }, () => merged.state === "pending"),
    },
    mustRoute: ["held", "conflicts", "pending"],
    contributes: { settings: { ...Settings.Base.fields, ...Settings.MergeHold.fields } },
  }),

  // A team's own phase, recorded on the run's item where a document's own
  // stage stands in for the block that would record one, or a phase no block
  // has. What it declares is what the check across the repo's flows reads.
  "progress.advance": defineAtom({
    name: "progress.advance",
    fixed: ["phase"],
    about:
      "Records that the run's item has reached phase: an issue's on an issue or spec, a pull request's on a flow about one, an epic's on an epic. Use it for a team's own phase, or where a stage of the repo's own does what a block that records a phase would, so the flow that reads that phase still finds the item. chernabog recipes compile warns when a phase is read that no flow records.",
    inputKinds: {
      phase:
        "a phase's name, lower-case words joined by hyphens: one of the SDK's, which the listing's records and reads name, or the team's own",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: { phase: "required" },
    run: (input: { readonly phase: string }) => Phases.advanceRun(input.phase),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    stepNames: [],
    recordsInput: "phase",
    contributes: {},
  }),
}).entries;

export type BlockName = keyof typeof catalogue;

// The sources of the files beside this one.
const sourcesElsewhere = gather("source", "epic-blocks.ts", epicSources)
  .and("re-review-blocks.ts", reReviewSources)
  .and("address-review-blocks.ts", addressReviewSources)
  .and("resolve-conflicts-blocks.ts", resolveConflictsSources)
  .and("post-merge-blocks.ts", postMergeSources)
  .and("plan-blocks.ts", planSources);

// The labels issues.queued queues by, by what each means.
const QUEUE_LABELS = ["eligible", "ship"] as const;

type QueueLabel = (typeof QUEUE_LABELS)[number];

// Where a flow's work comes from, by the name a document uses it by.
export const sources = sourcesElsewhere.and("blocks.ts", {
  // Issues carrying each of `labels` of the repo's labels, oldest first but a
  // post-merge follow-up before the rest, the first label's before the next's.
  // One carrying several comes under the first. Any label but eligible queues
  // its issue by that label, which its pull request carries too.
  "issues.queued": defineSource(
    "issues.queued",
    "issue",
    (input: { readonly labels: ReadonlyArray<QueueLabel> }) => ({
      trigger: Effect.gen(function* () {
        const github = yield* GitHub;
        const names = yield* Settings.labels;
        const found = new Set<number>();
        const items: Array<WorkItem> = [];

        for (const key of input.labels) {
          const issues = (yield* github.queuedIssuesLabelled(names[key])).filter(
            (issue) => !found.has(issue.number),
          );

          for (const issue of issues) {
            found.add(issue.number);
          }

          const queuedAs = Option.liftPredicate(names[key], () => key !== "eligible");

          for (const item of yield* Implement.queued(Implement.followUpsFirst(issues), queuedAs)) {
            items.push(item);
          }
        }

        return items;
      }).pipe(reportAs("trigger")),
      contributes: {
        settings: { ...Routing.Settings.fields, ...Settings.Board.fields },
      },
    }),
    { events: [Events.issueLabelled] },
  ),

  // Issues an earlier version of implement left waiting on a draft it
  // adopted (pr.awaitReady's awaiting-ready, which names no park), once the
  // draft is marked ready or the wait's time is up: a run starts on the
  // issue from the top and takes the draft up again, so none is held for
  // good. Drop it a release after #825.
  "issues.readiedBefore": defineSource(
    "issues.readiedBefore",
    "issue",
    () => ({
      trigger: Implement.readied.pipe(reportAs("trigger")),
      contributes: { settings: Routing.Settings.fields },
    }),
    { events: [Events.readyForReview] },
  ),

  // Pull requests that ask this persona for their first review, by their
  // record (Review.requestedFirst), routed by their assignees and reviewers.
  // One whose record GitHub disagrees with is held, for status to show why.
  "review.requested": defineSource(
    "review.requested",
    "pull-request",
    () => ({
      trigger: Review.requestedFirst.pipe(reportAs("trigger")),
      contributes: {
        settings: Routing.Settings.fields,
        doctor: [Review.reviewerCheck],
        ownWork: true,
        // The label that asks the reviewer App for a review.
        namedLabels: [Settings.reviewFlowLabel],
      },
    }),
    {
      reads: [
        {
          item: "pull-request",
          phases: [
            PHASES.pullRequest.reviewAsked,
            PHASES.pullRequest.draft,
            PHASES.pullRequest.readyForPerson,
            NO_RECORD,
          ],
        },
      ],
      events: [Events.reviewRequested, Events.pullRequestLabelled],
    },
  ),

  // The author's side of a reviewer App's approval (#477): open pull requests
  // this persona opened, auto:ship, whose record says a reviewer App
  // approved their current head (PullRequest.approvedToLand), as land-pr-<n>.
  // A person reviewer's approval is their review run's to land.
  "pr.approvedToLand": defineSource(
    "pr.approvedToLand",
    "pull-request",
    () => ({
      trigger: PullRequest.approvedToLand.pipe(reportAs("trigger")),
      // Which logins are the team's reviewer Apps.
      contributes: { settings: Settings.Reviewers.fields, ownWork: true },
    }),
    // It reads approved, which is a hand-off only to a team with a reviewer
    // App: the phases across a repo's flows don't count it, but an advance
    // to it wakes the flow in CI.
    { events: [Events.ciCompleted], wakesOnPhases: true },
  ),

  // Those waiting on a reviewer no persona on this machine acts as, which
  // status lists.
  "review.waitingElsewhere": defineSource(
    "review.waitingElsewhere",
    "pull-request",
    () => ({
      trigger: Review.waitingElsewhere.pipe(reportAs("trigger")),
      contributes: {},
    }),
    // Only status reads it, so nothing it finds needs waking.
    {
      reads: [{ item: "pull-request", phases: [PHASES.pullRequest.reviewAsked, NO_RECORD] }],
      events: [],
    },
  ),
} satisfies { readonly [name: string]: { readonly subject: SubjectName } }).entries;

// What a loop's state can start from, by the name a document uses it by.
export const loopStates = { ...epicLoopStates, ...planLoopStates };

export {
  Approved,
  Committed,
  defineAtom,
  gather,
  givenScope,
  laneScopes,
  PersonTold,
  Pushed,
  raisedIn,
  runStage,
  settle,
  toldPerson,
  ToPerson,
};

export type { Disposition, Failures, Raises, StageFailures, StageKey } from "./block.ts";

// What each source does and takes, for someone choosing one.
export const sourceDescriptions = {
  "epic.queued": {
    about: "Open issues labelled auto:epic with an open task, and wakes a run parked on one.",
    with: {},
  },
  "issues.queued": {
    about:
      "Open issues carrying each of the labels, oldest first but a post-merge follow-up before the rest.",
    with: {
      labels:
        "a list of eligible and ship, which name the repo's labels (auto:eligible and auto:ship by default). The first is the normal queue; an issue queued by a later one carries that label to its pull request. To queue a flow's issues by a label of its own, such as docs, set flows.<flow>.settings.labels.eligible to it in .chernabog/config.yaml.",
    },
    choices: { labels: QUEUE_LABELS },
  },
  "issues.readiedBefore": {
    about:
      "Issues an earlier version of implement left waiting on an adopted draft, once the draft is marked ready or the wait's time is up, for a run to start on from the top. A migration: drop it a release after #825.",
    with: {},
  },
  "pr.conflicting": {
    about:
      "Pull requests this persona wrote that GitHub says conflict with their base (mergeable_state dirty), except those a person has (recorded with-person) or owned by another run. One GitHub hasn't checked yet is left for the next tick. Each run's key carries the head: pr-7-abc1234, so a conflict that comes back after a later push is new work.",
    with: {},
  },
  "plan.queued": {
    about:
      "Open issues labelled auto:plan, oldest first, each a spec to plan; with a board, only those whose Status is its readyStatus. Each is routed by its assignees, and its run's key is the issue's: issue-7.",
    with: {},
  },
  "pr.mergedRecently": {
    about:
      "Pull requests this persona wrote that merged into the flow's base branch (its base setting, or GitHub's default branch) in the last day, among the 30 closed most lately, and that no run has watched yet: merged.markWatched leaves a marker that this looks for. Each run's key is the pull request's: merged-7.",
    with: {},
  },
  "pr.approvedToLand": {
    about:
      "Pull requests this persona opened, labelled auto:ship, whose record says the team's reviewer App approved their current head, except those owned by another run. The App never merges, so their author lands them. Each run's key is land-pr-7.",
    with: {},
  },
  "review.requested": {
    about:
      "Pull requests that ask this persona for their first review: recorded review-asked, draft or ready-for-person, unless the record says it had reviewed the pull request already when it was written. One with no record, which a person opened, is a first review, as is one a person handed back from any phase but review-asked-again or changes-asked. One recorded with-person is left with the person.",
    with: {},
  },
  "review.changesRequested": {
    about:
      "Pull requests this persona wrote recorded changes-asked, by a review on the current head, so nothing was pushed since, except those a person has (recorded with-person) or owned by another run. A person's review asking for changes on the head moves the record there first, and so does one on a pull request a person handed back from changes-asked; one GitHub disagrees with is held, with why. Each run's key carries the record: pr-7-changes-asked-1a2b3c4.",
    with: {},
  },
  "review.requestedAgain": {
    about:
      "Pull requests that ask this persona to review again, recorded review-asked-again, one run per request, except those a person has (recorded with-person). A request of one recorded changes-asked or approved, or handed back from review-asked-again or changes-asked, or review-asked, draft or ready-for-person whose record says it had reviewed it already, such as an adopted pull request, moves the record there first. Each run's key carries the record: pr-7-review-asked-again-1a2b3c4. One with no record is a first review's (review.requested).",
    with: {},
  },
  "review.waitingElsewhere": {
    about: "Pull requests waiting on a reviewer no persona on this machine acts as, for status.",
    with: {},
  },
} satisfies {
  readonly [Name in SourceName]: {
    readonly about: string;
    readonly with: { readonly [input: string]: string };
    // The values a list under with may hold, where they are a closed set.
    readonly choices?: { readonly [input: string]: ReadonlyArray<string> };
  };
};

export type SourceName = keyof typeof sources;

type Scoped<A, E, R> = (context: FailureContext) => Effect.Effect<A, E, R>;

// What a flow works on: what a work item says of it, what a failure going to
// a person does with it, and how the engine tells whether it is still there.
export const subjects = {
  "changes-asked": changesAskedSubject,

  conflict: conflictSubject,

  epic: epicSubject,

  issue: {
    fields: ["issue", "queued"],
    kinds: { issue: "IssueNumber", queued: "how the issue was queued" },
    failureContext: ["pr"],
    read: (item: WorkItem) =>
      Effect.gen(function* () {
        return {
          issue: IssueNumber(yield* Implement.issueOf(item)),
          queued: yield* Implement.queuedBy(item),
        };
      }),
    // However the run ends, a claim on the issue goes; the branch and any pull
    // request stay.
    scope: <A, E, R>(
      trigger: { readonly issue: IssueNumber },
      options: { readonly claims: boolean },
      body: Scoped<A, E | ToPerson, R>,
    ) => {
      const context: FailureContext = { pr: Option.none() };

      const handled = Effect.suspend(() => body(context)).pipe(
        Effect.catchIf(
          (failure): failure is ToPerson => failure instanceof ToPerson,
          (failure) =>
            Implement.handToHuman(trigger.issue, failure.reason, context.pr).pipe(
              Effect.flatMap(Implement.endForPerson),
            ),
        ),
      );

      if (options.claims) {
        return handled.pipe(StatusLabels.releasing(Claims.issue(trigger.issue)));
      }

      return handled;
    },
    stillValid: Option.some(Implement.stillValid),
  },

  merged: mergedSubject,

  spec: specSubject,

  "pull-request": {
    fields: ["pr"],
    kinds: { pr: "PullRequestNumber" },
    failureContext: [],
    read: (item: WorkItem) =>
      Review.pullRequestOf(item).pipe(
        Effect.map(({ pullRequest }) => ({ pr: PullRequestNumber(pullRequest) })),
      ),
    scope: <A, E, R>(
      trigger: { readonly pr: PullRequestNumber },
      _options: { readonly claims: boolean },
      body: Scoped<A, E | ToPerson, R>,
    ) =>
      Effect.suspend(() => body({ pr: Option.some(trigger.pr) })).pipe(
        Effect.catchIf(
          (failure): failure is ToPerson => failure instanceof ToPerson,
          (failure) => PullRequest.handToPerson(trigger.pr, failure.reason),
        ),
      ),
    stillValid: Option.some(Review.stillValid),
  },
};

export type SubjectName = keyof typeof subjects;

// The subjects each block suits, by what it needs: see suits.ts.
export const blockSubjects = suited(
  Object.values(catalogue),
  Object.fromEntries(Object.entries(subjects).map(([name, subject]) => [name, subject.kinds])),
);

// How a person names the work of a flow they start, rather than a trigger
// finding it, by the subject it's on: `chernabog start <issue>` names an issue,
// whatever its labels. A subject without one can't be started; so far only an
// issue can.
export const startOf = (subject: string): Option.Option<ItemLookup> =>
  Option.liftPredicate(Hybrid.itemFor, () => subject === "issue");

const unique = <A>(all: ReadonlyArray<A>) => [...new Set(all)];

// What the ledger's check goes by (ADR 21, decision 5): the transitions each
// writer outside a run records. A source's reconciles are its observer's
// (`observer:<source>`), as Review's reconciles name it; Review's own and
// backfill's are declared where they are written; a person's
// acknowledgement records an item's phase again. A run, and a persona
// writing as itself, records any phase of its item's kind: every block and
// recipe records the SDK's phases through these same functions, and
// progress.advance whichever its document names, so a document's
// declaration counts as a recipe's does.
export const transitions: Ledger.Catalogue = {
  observed: [
    ...Object.values(sources).flatMap((source) =>
      source.reconciles.map((reconciled): Ledger.Observed => ({
        by: `observer:${source.name}`,
        item: reconciled.item,
        from: reconciled.from,
        to: reconciled.to,
      })),
    ),
    ...Review.OBSERVED,
    ...Backfill.OBSERVED,
    // A trusted person removed auto:needs-human (Phases.reconcileHandedBack):
    // the item is handed-back, which sources act on.
    ...Phases.ITEM_KINDS.map((item): Ledger.Observed => ({
      by: Phases.HANDED_BACK_BY,
      item,
      from: [Phases.PHASES.issue.withPerson],
      to: Phases.PHASES.issue.handedBack,
    })),
    ...Phases.ITEM_KINDS.map((item): Ledger.Observed => ({
      by: Ledger.ACKNOWLEDGED,
      item,
      from: "same",
      to: "any",
    })),
  ],
};

// The phases a flow's trigger reads, for the check to hold an anomaly on
// one by: its sources', its blocks' wakes', and those its nodes park on,
// which the document's source of parked items reads.
const readingsOf = (
  flowSources: ReadonlyArray<Source>,
  blocks: ReadonlyArray<{ readonly contributes: Contribution }>,
  recording: ReadonlyArray<{ readonly records: ReadonlyArray<Phases.Recorded> }>,
): ReadonlyArray<Phases.Reading> => [
  ...flowSources.flatMap((source) => source.reads ?? []),
  ...blocks.flatMap((block) => block.contributes.wakeReads ?? []),
  ...recording.flatMap((block) =>
    block.records.map((recorded): Phases.Reading => ({
      item: recorded.item,
      phases: [recorded.phase],
    })),
  ),
];

const sourceReads: { readonly [name: string]: ReadonlyArray<Phases.Reading> } = Object.fromEntries(
  Object.values(sources).map((source) => [source.name, source.reads]),
);

const blocksByName: {
  readonly [name: string]: {
    readonly contributes: Contribution;
    readonly records: ReadonlyArray<Phases.Recorded>;
  };
} = catalogue;

// `trigger`, after recording handed-back on each item a trusted person took
// auto:needs-human off (Phases.reconcileHandedBack), inside the check, so an
// anomaly's record is never moved on from.
const handingBack = <E, R>(trigger: Effect.Effect<ReadonlyArray<WorkItem>, E, R>) =>
  Effect.andThen(Phases.reconcileHandedBack.pipe(reportAs("handed-back")), trigger);

// A recipe's trigger, checked as a document's is: `names` are the document
// sources and blocks its trigger does the work of, whose reads it holds an
// anomaly by (ledger-check.ts), and `parks` what it reads of its own parks
// (Phases.parkReadings), which no block records now.
export const checked =
  (...names: ReadonlyArray<SourceName | BlockName | Phases.Reading>) =>
  <E, R>(trigger: Effect.Effect<ReadonlyArray<WorkItem>, E, R>) =>
    Ledger.checking(
      transitions,
      names.flatMap((name) => {
        if (!Predicate.isString(name)) {
          return [name];
        }

        return [
          ...(sourceReads[name] ?? []),
          ...Option.toArray(Option.fromUndefinedOr(blocksByName[name])).flatMap((block) =>
            readingsOf([], [block], [block]),
          ),
        ];
      }),
    )(handingBack(trigger));

// How a subject's item a park left is offered again: its record's item as
// work, routed, or none. Only these subjects' flows can park (Compose.check).
export const parkingSubjects: ReadonlyArray<SubjectName> = [
  "issue",
  "pull-request",
  "changes-asked",
  "conflict",
  "merged",
  "spec",
  "epic",
];

const parkedItemOf =
  (subject: SubjectName): Resume.OfferParked =>
  (name, parked) => {
    if (subject === "issue") {
      return Implement.parkedIssue(name, parked).pipe(reportAs("trigger"));
    }

    if (subject === "pull-request") {
      return Review.parkedPullRequest(name, parked).pipe(reportAs("trigger"));
    }

    if (subject === "changes-asked") {
      return Review.parkedFix(name, parked).pipe(reportAs("trigger"));
    }

    if (subject === "conflict") {
      return Review.parkedConflict(name, parked).pipe(reportAs("trigger"));
    }

    if (subject === "merged") {
      return parkedMerge(name, parked).pipe(reportAs("trigger"));
    }

    // A spec's proposed record with no park's node is plan.propose's, from a
    // run that stopped before its park, or an earlier version's wait. The
    // first is queued again (auto:plan), which plan.queued offers: none here,
    // so it is offered once. The other is held for a person, saying why, as
    // any earlier version's park is, rather than offered by nobody.
    if (subject === "spec") {
      return Effect.flatMap(queuedAgain(name), (queued) =>
        Option.match(
          Option.liftPredicate(parked, () => parked.fromBefore === true && queued),
          {
            onNone: () => parkedSpec(name, parked),
            onSome: () => Effect.succeedNone,
          },
        ),
      ).pipe(reportAs("trigger"));
    }

    // The epic, the last subject.
    return Epic.parkedEpic(name, parked).pipe(reportAs("trigger"));
  };

// What a document's parks read on its subject's items: each park's phase and
// its expired phase, those of them that are the SDK's (Phases.isSdkPhase).
// Only an issue's runs, and a spec's, whose record is its issue's, for now.
export const parkReadingsOf = (
  subject: SubjectName,
  parks: ReadonlyArray<Resume.ParkedSite>,
): ReadonlyArray<Phases.Reading> =>
  parks.flatMap((site) => {
    const phases = [site.phase, Phases.expiredPhase(site.phase)].filter(Phases.isSdkPhase);

    // A spec's record is its issue's, as an issue's is.
    if ((subject !== "issue" && subject !== "spec") || phases.length === 0) {
      return [];
    }

    return [{ item: "issue", phases }];
  });

// How the engine tells whether a subject's run is still wanted, when it can.
const stillValidOf = (subject: SubjectName): Option.Option<StillValid> =>
  subjects[subject].stillValid;

// A flow from what a document says, with what its sources and blocks add:
// settings, labels, doctor checks, and the wake-ups of runs parked in them. A
// flow a person starts has no sources and no trigger: it runs only when they
// name its work, which its subject's item lookup finds, and each run is
// theirs, so it finds only its own persona's work.
export const assemble = (flow: {
  readonly subject: SubjectName;
  readonly gate?: "usage";
  readonly concurrency?: number;
  readonly start?: boolean;
  readonly sources?: ReadonlyArray<Source>;
  readonly blocks: ReadonlyArray<BlockName>;
  // The document's tree as data (Compose.plan), which a run is drawn on. The
  // flow carries it, so the loader finds it on a flow compiled from a document.
  readonly plan?: Schema.Json;
  // The organism's parks (ADR 25, decision 11): the items they left, which
  // the subject offers again once each park's until says so, or past within.
  readonly parks?: ReadonlyArray<Resume.ParkedSite>;
  readonly workflow: (item: WorkItem) => Effect.Effect<string | void, FlowError, WorkflowServices>;
}) => {
  const flowSources = flow.sources ?? [];

  const parks = Option.filter(Option.fromUndefinedOr(flow.parks), (each) => each.length > 0);

  // Items a run of the document parked, which a new run takes up.
  const parked = Option.map(parks, (each) =>
    Resume.parkedOn(each, parkedItemOf(flow.subject)).pipe(reportAs("trigger")),
  );

  const contributions: ReadonlyArray<Contribution> = [
    ...flowSources.map((source) => source.contributes),
    ...flow.blocks.map((block) => catalogue[block].contributes),
  ];

  const labels = unique(contributions.flatMap((each) => each.labels ?? []));
  const namedLabels = unique(contributions.flatMap((each) => each.namedLabels ?? []));

  const fields = {
    ...Settings.Labels.fields,
    ...Object.fromEntries(contributions.flatMap((each) => Object.entries(each.settings ?? {}))),
  };

  const triggers = [
    ...Option.toArray(parked),
    ...flowSources.map((source) => source.trigger),
    ...unique(contributions.flatMap((each) => Option.toArray(Option.fromUndefinedOr(each.wakes)))),
  ];

  // Every record the trigger reads is checked first (ADR 21, decision 5):
  // its sources' and wakes', and the SDK's phases its parks record, which
  // the source of parked items reads, as a recipe declares its own
  // (Phases.parkReadings), so an anomaly on one is held, saying why.
  const reads = [
    ...readingsOf(
      flowSources,
      flow.blocks.map((block) => catalogue[block]),
      [],
    ),
    ...parkReadingsOf(flow.subject, flow.parks ?? []),
  ];

  const doctor = unique(contributions.flatMap((each) => each.doctor ?? []));

  const common = {
    // None, as a recipe without one declares it, when the document gives none; the engine's default is 1.
    ...Option.match(Option.fromUndefinedOr(flow.concurrency), {
      onNone: () => ({}),
      onSome: (concurrency) => ({ concurrency }),
    }),
    labels: Effect.map(
      Effect.all([Settings.declaredLabels, Effect.all(namedLabels)]),
      ([set, named]) => [...set, ...labels, ...named],
    ),
    settings: Schema.Struct(fields),
    // None, as a recipe with no checks declares it, when nothing contributes one.
    ...Option.match(
      Option.liftPredicate(doctor, (checks) => checks.length > 0),
      {
        onNone: () => ({}),
        onSome: (checks) => ({ doctor: checks }),
      },
    ),
    // None, as a recipe that finds every persona's work declares it, when the flow does.
    ...Option.match(
      Option.liftPredicate(
        true,
        () => flow.start === true || contributions.some((each) => each.ownWork === true),
      ),
      {
        onNone: () => ({}),
        onSome: (ownWork) => ({ ownWork }),
      },
    ),
    // None, as a recipe without one declares it, when the subject has none.
    ...Option.match(stillValidOf(flow.subject), {
      onNone: () => ({}),
      onSome: (stillValid) => ({ stillValid }),
    }),
    // A team's own phase is recorded on the run's item, as the subject sees it.
    workflow: (item: WorkItem) =>
      flow
        .workflow(item)
        .pipe(Effect.provideService(Phases.RecordedOn, Phases.itemOfWork(flow.subject, item))),
    ...Option.match(
      Option.liftPredicate(Implement.gate, () => flow.gate === "usage"),
      {
        onNone: () => ({}),
        onSome: (gate) => ({ gate }),
      },
    ),
  };

  const started = Option.flatMap(
    Option.liftPredicate(flow.subject, () => flow.start === true),
    startOf,
  );

  const defined = Option.match(started, {
    onNone: () =>
      defineFlow({
        ...common,
        trigger: Effect.map(Effect.all(triggers), (found) => found.flat()).pipe(
          handingBack,
          Ledger.checking(transitions, reads),
        ),
      }),
    onSome: (item) => defineFlow({ ...common, item, start: true }),
  });

  // The GitHub events its sources and its blocks' wakes declare, and whether
  // they read phases, for a workflow in CI (events.ts).
  const declared = {
    events: unique([
      ...flowSources.flatMap((source) => source.events ?? []),
      ...contributions.flatMap((each) => each.wakeEvents ?? []),
    ]),
    readsPhases:
      Option.isSome(parks) ||
      flowSources.some((source) => source.readsPhases === true) ||
      flow.blocks.some((block) => (catalogue[block].contributes.wakeReads ?? []).length > 0),
  };

  // Not enumerable, so the flow's keys stay those of a recipe written in
  // TypeScript, which declares none.
  return Events.declare(
    Option.match(Option.fromUndefinedOr(flow.plan), {
      onNone: () => ({ ...defined }),
      onSome: (plan) => Object.defineProperty({ ...defined }, "plan", { value: plan }),
    }),
    declared,
  );
};
