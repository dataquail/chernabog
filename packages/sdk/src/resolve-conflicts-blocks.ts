// The resolve-conflicts blocks: merging the base into a pull request this
// persona wrote that conflicts with it, never by a rebase, after recording a
// squash- or rebase-merged layer below as already here; checking, pushing,
// saying so and waiting for CI on the merge; and asking an approving reviewer
// again. A run owns the pull request throughout, by its subject, so
// address-review doesn't push to the branch under it.

import {
  activity,
  Agent,
  Git,
  GitHub,
  type Json,
  type NotFound,
  Repo,
  reportAs,
  Run,
  StepFailed,
  type WorkItem,
} from "@chernabog/core";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  BaseBranch,
  BranchName,
  Committed,
  defineAtom,
  defineSource,
  type FailureContext,
  PullRequestNumber,
  type Pushed,
  StepScope,
  ToPerson,
  type WorktreePath,
} from "./block.ts";
import * as Conflict from "./conflict.ts";
import * as Events from "./events.ts";
import * as Implement from "./implement.ts";
import * as Phases from "./phases.ts";
import { PHASES } from "./phases.ts";
import { renderPrompt } from "./prompt.ts";
import * as PullRequest from "./pull-request.ts";
import * as Review from "./review.ts";
import * as Settings from "./settings.ts";
import * as Stack from "./stack.ts";

// GitHub computes mergeability in the background: `mergeable_state` is
// "dirty" for a conflict, and "unknown" until it has looked, which the next
// tick sees again.
const MergeState = Schema.Struct({ mergeable_state: Schema.String });

// What a work item says of a conflicting pull request.
const ConflictItem = Schema.Struct({
  pullRequest: Schema.Finite,
  headRef: Schema.String,
  baseRef: Schema.String,
});

type ConflictItem = typeof ConflictItem.Type;

// What the agent decides of the conflict. resolved: a textual merge, committed.
// superseded: the base already does what the pull request does, `by` naming
// the commit or pull request there, and `resolvesIssue` whether the base
// resolved the issue the pull request closes. redo: the conflict is semantic,
// so the pull request's intent is made again on the base. needs-human: the
// intent itself is in question.
const Resolution = Schema.Struct({
  status: Schema.Literals(["resolved", "superseded", "redo", "needs-human"]),
  summary: Schema.String,
  by: Schema.optionalKey(Schema.String),
  resolvesIssue: Schema.optionalKey(Schema.Boolean),
});

type Resolution = typeof Resolution.Type;

const resolutionJsonSchema = {
  type: "object",
  properties: {
    status: {
      type: "string",
      enum: ["resolved", "superseded", "redo", "needs-human"],
      description:
        "resolved once the merge is committed; superseded when the base already does what the pull request does; redo when the conflict is semantic and the change should be made again on the base; needs-human only when the intent itself is in question",
    },
    summary: {
      type: "string",
      description:
        "Which files conflicted and how you resolved each; or why the base supersedes the pull request; or why the conflict is semantic; or what a person must decide and why",
    },
    by: {
      type: "string",
      description:
        "For superseded: the commit or pull request on the base that already does it, such as #768 or a short SHA",
    },
    resolvesIssue: {
      type: "boolean",
      description: "For superseded: whether the base resolved the issue this pull request closes",
    },
  },
  required: ["status", "summary"],
  additionalProperties: false,
} satisfies Json;

const Redone = Schema.Struct({
  status: Schema.Literals(["redone", "needs-human"]),
  summary: Schema.String,
});

const redoneJsonSchema = {
  type: "object",
  properties: {
    status: {
      type: "string",
      enum: ["redone", "needs-human"],
      description: "redone once the change is committed and the local gate passes",
    },
    summary: {
      type: "string",
      description: "What you re-implemented, or what a person must decide and why",
    },
  },
  required: ["status", "summary"],
  additionalProperties: false,
} satisfies Json;

// What the agent is told of the merge: to make it, or that the flow left one
// in progress, with these conflicts, after recording the layer below.
type Merge = Option.Option<{ readonly lower: number; readonly conflicts: ReadonlyArray<string> }>;

const describeMerge = (base: string, merge: Merge) =>
  Option.match(merge, {
    onNone: () => `1. \`git fetch origin ${base}\`, then \`git merge --no-ff origin/${base}\`.`,
    onSome: ({ conflicts, lower }) =>
      [
        `1. The merge is already started, and left in progress for you. #${lower}, the layer below this pull request, was squash- or rebase-merged into \`${base}\`, and Chernabog recorded its commits as already here, so a merge doesn't bring back what \`${base}\` has since moved or deleted of that layer. Resolve and commit the merge in progress; don't abort it, start another, or merge \`${base}\` yourself, which would undo that. Chernabog merges whatever of \`${base}\` is left. These files are in conflict:`,
        "",
        ...conflicts.map((path) => `   - ${path}`),
      ].join("\n"),
  });

// The agent merges the base into the branch and commits the merge, in the
// run's own session: `step` is "resolve", or "resolve-2" for a second merge
// the flow left it.
const resolveStep = (
  conflict: ConflictItem,
  worktree: string,
  sessionId: string,
  merge: Merge,
  step: string,
) =>
  activity(
    step,
    Effect.gen(function* () {
      const repo = yield* Repo;
      const rules = yield* Settings.rules;
      const localGate = yield* Settings.localGate;

      const prompt = yield* renderPrompt("resolve-conflicts", {
        repo: repo.slug,
        pullRequest: conflict.pullRequest,
        branch: conflict.headRef,
        base: conflict.baseRef,
        merge: describeMerge(conflict.baseRef, merge),
        humanOnly: rules.humanOnly,
        notes: rules.notes,
        localGate: localGate.commands,
      });

      const result = yield* (yield* Agent).run({
        cwd: worktree,
        prompt,
        sessionId,
        resumePrompt: Option.none(),
        outputSchema: Option.some(resolutionJsonSchema),
        adapter: Option.none(),
      });

      return yield* Schema.decodeUnknownEffect(Resolution)(result.output).pipe(
        Effect.mapError(
          (issue) => new StepFailed({ step, message: `agent answer: ${issue.message}` }),
        ),
      );
    }),
    Resolution,
  );

// A pull request or record read outside an activity that isn't there.
const goneAs = (step: string) => (gone: NotFound) =>
  Effect.fail(new StepFailed({ step, message: gone.message }));

// The most of the pull request's original diff a redo's prompt carries.
const DIFF_LIMIT = 60_000;

// Makes the pull request's intent again on top of the current base, in a
// session of its own. The branch is the pull request's, so nothing is
// force-pushed: the base is merged in keeping its tree (so the branch holds
// the base and only adds commits), and the agent writes the change on top,
// given the pull request's original diff and its issue. The plain push that
// follows sends it.
const redoStep = (conflict: ConflictItem, worktree: string, sessionId: string) =>
  activity(
    "redo",
    Effect.gen(function* () {
      const git = yield* Git;
      const github = yield* GitHub;
      const repo = yield* Repo;
      const rules = yield* Settings.rules;
      const localGate = yield* Settings.localGate;
      const base = `origin/${conflict.baseRef}`;

      const diff = (yield* git.run(["diff", `${base}...HEAD`], worktree)).slice(0, DIFF_LIMIT);

      const pull = yield* github
        .pullRequest(conflict.pullRequest)
        .pipe(Effect.catchTag("NotFound", goneAs("redo")));

      const issue = yield* Option.match(PullRequest.closedIssue(pull), {
        onNone: () => Effect.succeed("The pull request names no issue."),
        onSome: (number) =>
          github.issue(number).pipe(
            Effect.map((found) => `#${number} ${found.title}\n\n${found.body}`),
            Effect.catchTag("NotFound", () => Effect.succeed(`#${number} is gone.`)),
          ),
      });

      // Leave no merge in progress, then take the base's tree on a merge
      // commit that keeps the branch's history.
      yield* git.run(["merge", "--abort"], worktree).pipe(Effect.ignore);
      yield* git.run(["merge", "-s", "ours", "--no-edit", base], worktree);
      yield* git.run(["read-tree", "-u", "--reset", base], worktree);
      yield* git.run(["commit", "--amend", "--no-edit"], worktree);

      const prompt = [
        `# Redo pull request #${conflict.pullRequest} in ${repo.slug} on top of \`${conflict.baseRef}\``,
        "",
        `You are running **unattended** in the worktree of branch \`${conflict.headRef}\`, the head of pull request #${conflict.pullRequest}. Its conflict with \`${conflict.baseRef}\` is semantic, so a textual merge can't settle it. The worktree now holds exactly \`${conflict.baseRef}\`'s files. Make the pull request's intent again on top of them, the way \`${conflict.baseRef}\` is now written, and commit it. Nobody will answer questions. Chernabog runs the local gate, pushes and waits for CI after you answer.`,
        "",
        "## The pull request",
        "",
        `${pull.title}`,
        "",
        pull.body,
        "",
        "## Its issue",
        "",
        issue,
        "",
        "## Its original diff against the base",
        "",
        "```diff",
        diff,
        "```",
        "",
        "## Ground rules",
        "",
        "- Never rebase, reset, amend, force-push, push, or switch branches. Only add commits.",
        "- Don't widen the change: do what the pull request did, adapted to what the base is now.",
        "- Answer `needs-human` instead of guessing when the intent itself is in question.",
        "- Stop with `needs-human` before any change that needs one of these decisions:",
        "",
        ...rules.humanOnly.map((line) => `- ${line}`),
        "",
        "## Repo notes",
        "",
        ...rules.notes.map((line) => `- ${line}`),
        "",
        "## The local gate",
        "",
        "Run these yourself before you answer.",
        "",
        ...localGate.commands.map((line) => `- ${line}`),
        "",
        "## Your answer",
        "",
        "`status`: `redone` once the change is committed and the local gate passes, or `needs-human`. `summary`: what you re-implemented.",
      ].join("\n");

      const result = yield* (yield* Agent).run({
        cwd: worktree,
        prompt,
        sessionId,
        resumePrompt: Option.none(),
        outputSchema: Option.some(redoneJsonSchema),
        adapter: Option.none(),
      });

      return yield* Schema.decodeUnknownEffect(Redone)(result.output).pipe(
        Effect.mapError(
          (invalid) =>
            new StepFailed({ step: "redo", message: `agent answer: ${invalid.message}` }),
        ),
      );
    }),
    Redone,
  );

// Resolves the conflict, after recording a squash- or rebase-merged layer
// below as already here when there is one. That record is a merge the flow
// makes (Stack.syncBase), and the agent resolves what it leaves in progress.
// A conflict in the base before the layer below's commits stops it short:
// once the agent commits that, the flow merges again to finish, and the agent
// resolves what that leaves. With nothing left in conflict, no agent runs.
const resolveWithBelow = (conflict: ConflictItem, worktree: string, sessionId: string) =>
  Effect.gen(function* () {
    const below = yield* activity(
      "merged-below",
      Stack.mergedBelow(worktree, conflict.baseRef),
      Schema.Option(Schema.Finite),
    );

    if (Option.isNone(below)) {
      return yield* resolveStep(conflict, worktree, sessionId, Option.none(), "resolve");
    }

    const lower = below.value;
    const recorded = `Recorded #${lower}, the layer below as \`${conflict.baseRef}\` merged it, as already here.`;
    const summaries: Array<string> = [recorded];

    const round = (id: string, step: string) =>
      Effect.gen(function* () {
        const synced = yield* Stack.syncBase(worktree, { base: conflict.baseRef, lower, id }).pipe(
          Effect.catchTag("NotFound", (gone) =>
            Effect.fail(new StepFailed({ step: "update-from-base", message: gone.message })),
          ),
        );

        if (synced.clean) {
          return { synced, resolution: Option.none<Resolution>() };
        }

        const resolution = yield* resolveStep(
          conflict,
          worktree,
          sessionId,
          Option.some({ lower, conflicts: synced.conflicts }),
          step,
        );

        return { synced, resolution: Option.some(resolution) };
      });

    const rounds = [yield* round("resolve", "resolve")];

    if (
      !rounds[0].synced.reconciled &&
      Option.exists(rounds[0].resolution, (said) => said.status === "resolved")
    ) {
      rounds.push(yield* round("resolve-2", "resolve-2"));
    }

    for (const done of rounds) {
      if (Option.isSome(done.resolution)) {
        if (done.resolution.value.status !== "resolved") {
          return done.resolution.value;
        }

        summaries.push(done.resolution.value.summary);
      }
    }

    if (summaries.length === 1) {
      summaries.push("Nothing else conflicted.");
    }

    return { status: "resolved", summary: summaries.join("\n\n") } satisfies Resolution;
  });

// Closes a pull request the base already does, and the issue it closes when
// the base resolved it.
const supersede = (pr: number, by: string, reason: string, resolvesIssue: boolean) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const repo = yield* Repo;

    const pull = yield* github
      .pullRequest(pr)
      .pipe(
        reportAs("supersede-comment"),
        Effect.catchTag("NotFound", goneAs("supersede-comment")),
      );

    yield* activity(
      "supersede-comment",
      github.comment(pr, `Closing: the base already has this change, in ${by}.\n\n${reason}`),
    );

    yield* activity(
      "close-pr",
      github.request("PATCH", `/repos/${repo.slug}/pulls/${pr}`, Option.some({ state: "closed" })),
    );

    const issue = PullRequest.closedIssue(pull);

    if (resolvesIssue && Option.isSome(issue)) {
      yield* activity(
        "close-issue",
        github.request(
          "PATCH",
          `/repos/${repo.slug}/issues/${issue.value}`,
          Option.some({ state: "closed", state_reason: "completed" }),
        ),
      );
    }

    const closedIssue = Option.filter(issue, () => resolvesIssue);

    return `#${pr}: closed, as ${by} already has it${Option.match(closedIssue, {
      onNone: () => "",
      onSome: (number) => `, and closed #${number} as completed`,
    })}`;
  });

// What conflict.resolve gives: the agent's account, the session it resolved
// the conflict in, which the local gate and CI send failures back to, and
// proof the merge was committed.
export type Resolved = {
  readonly resolution: Resolution;
  readonly summary: string;
  readonly session: Implement.AuthorSession;
  readonly committed: Committed;
};

export const resolveConflictsBlocks = {
  "conflict.resolve": defineAtom({
    name: "conflict.resolve",
    about:
      "Merges the pull request's base into its branch, never by a rebase, and has an agent resolve the conflicts and commit the merge, in a session of the run's own. On a layer of a stack whose layer below squash- or rebase-merged into the base, it first records that layer's commits as already here (merged-below, update-from-base#resolve), so the merge doesn't bring back what the base has since moved or deleted; the agent resolves what that leaves, and with nothing left no agent runs. A conflict in the base before that layer's commits stops the record short, and once the agent commits it the flow merges again (resolve-2). Superseded by conflict.decide, which also routes a superseded pull request and redoes a semantic conflict; an answer of either here goes to a person. Its prompt is .chernabog/prompts/resolve-conflicts.md, which `chernabog recipes add resolve-conflicts` bakes.",
    inputKinds: {
      pr: "PullRequestNumber",
      branch: "BranchName: the pull request's, trigger.branch",
      base: "BaseBranch: the pull request's base, the layer below's branch on a layer of a stack, trigger.base",
      worktree: "WorktreePath: from author.worktree",
    },
    outputKinds: {
      resolution: "what the agent said: status and summary",
      summary: "which files conflicted and how each was resolved, for conflict.report",
      session: "the session that resolved the conflict, for change.check and ci.fix",
      committed: "Committed: proof for branch.push",
    },
    outcomeKinds: {
      "needs-human":
        "an object: reason, why only a person can settle the conflict, for pr.handToPerson",
    },
    stepNames: ["merged-below", "update-from-base", "resolve"],
    before: ["gate.local", "branch.push"],
    inputs: { pr: "required", branch: "required", base: "required", worktree: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly branch: BranchName;
      readonly base: BaseBranch;
      readonly worktree: WorktreePath;
    }) =>
      Effect.gen(function* () {
        const run = yield* Run;
        const sessionId = Implement.sessionIdFor(run.runId, "resolve-conflicts");

        const resolution = yield* resolveWithBelow(
          { pullRequest: input.pr, headRef: input.branch, baseRef: input.base },
          input.worktree,
          sessionId,
        );

        return {
          resolution,
          summary: resolution.summary,
          session: { sessionId: Option.some(sessionId), adapter: Option.none<string>() },
          committed: new Committed({}),
        };
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      "needs-human": (done: { readonly resolution: Resolution }) =>
        Option.liftPredicate(
          { reason: `the merge conflict needs a person:\n\n${done.resolution.summary}` },
          () => done.resolution.status !== "resolved",
        ),
    },
    mustRoute: ["needs-human"],
    contributes: { settings: { ...Settings.Rules.fields, ...Settings.LocalGate.fields } },
  }),

  "conflict.decide": defineAtom({
    name: "conflict.decide",
    about:
      "Merges the pull request's base into its branch, never by a rebase, and has an agent decide what the conflict is: a textual merge it resolves and commits, in a session of the run's own; a pull request the base already does (superseded, routed to conflict.supersede); a semantic conflict, which it redoes (redo: the base merged in keeping its tree, then the pull request's intent made again on top in a fresh session given the original diff and the issue, with a plain push, never a force-push, and never on a branch a person works on); or one whose intent is in question (needs-human, the only way to a person). On a layer of a stack whose layer below squash- or rebase-merged into the base, it first records that layer's commits as already here (merged-below, update-from-base#resolve), so the merge doesn't bring back what the base has since moved or deleted; the agent resolves what that leaves, and with nothing left no agent runs. A conflict in the base before that layer's commits stops the record short, and once the agent commits it the flow merges again (resolve-2). Its prompt is .chernabog/prompts/resolve-conflicts.md, which `chernabog recipes add resolve-conflicts` bakes.",
    inputKinds: {
      pr: "PullRequestNumber",
      branch: "BranchName: the pull request's, trigger.branch",
      base: "BaseBranch: the pull request's base, the layer below's branch on a layer of a stack, trigger.base",
      worktree: "WorktreePath: from author.worktree",
    },
    outputKinds: {
      resolution: "what the agent said: status and summary",
      summary: "which files conflicted and how each was resolved, for conflict.report",
      session: "the session that resolved the conflict, for change.check and ci.fix",
      committed: "Committed: proof for branch.push",
    },
    outcomeKinds: {
      "needs-human":
        "an object: reason, why only a person can settle the conflict, for pr.handToPerson",
      superseded:
        "an object: reason, by (the commit or pull request on the base that already does it) and resolvesIssue, for conflict.supersede",
    },
    stepNames: ["merged-below", "update-from-base", "resolve", "redo"],
    before: ["gate.local", "branch.push"],
    inputs: { pr: "required", branch: "required", base: "required", worktree: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly branch: BranchName;
      readonly base: BaseBranch;
      readonly worktree: WorktreePath;
    }) =>
      Effect.gen(function* () {
        const run = yield* Run;
        const sessionId = Implement.sessionIdFor(run.runId, "resolve-conflicts");

        const conflict = { pullRequest: input.pr, headRef: input.branch, baseRef: input.base };
        const resolved = yield* resolveWithBelow(conflict, input.worktree, sessionId);

        if (resolved.status !== "redo") {
          return {
            resolution: resolved,
            summary: resolved.summary,
            session: { sessionId: Option.some(sessionId), adapter: Option.none<string>() },
            committed: new Committed({}),
          };
        }

        // A branch a person works on is never rewritten under them.

        const records = yield* Phases.records.pipe(reportAs("redo"));

        const withPerson = Phases.isWithPerson(
          Phases.recordOf(records, Phases.pullRequestItem(input.pr)),
        );

        if (withPerson) {
          const kept: Resolution = {
            status: "needs-human",
            summary: `The conflict is semantic, and a person works on this branch, so it isn't redone: ${resolved.summary}`,
          };

          return {
            resolution: kept,
            summary: kept.summary,
            session: { sessionId: Option.some(sessionId), adapter: Option.none<string>() },
            committed: new Committed({}),
          };
        }

        const redoSession = Implement.sessionIdFor(run.runId, "resolve-conflicts-redo");
        const redone = yield* redoStep(conflict, input.worktree, redoSession);

        const resolution = Match.value(redone.status).pipe(
          Match.when("needs-human", (): Resolution => ({
            status: "needs-human",
            summary: redone.summary,
          })),
          Match.orElse((): Resolution => ({
            status: "resolved",
            summary: `The conflict was semantic (${resolved.summary}), so the pull request was made again on top of \`${input.base}\`.\n\n${redone.summary}`,
          })),
        );

        return {
          resolution,
          summary: resolution.summary,
          session: { sessionId: Option.some(redoSession), adapter: Option.none<string>() },
          committed: new Committed({}),
        };
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      "needs-human": (done: { readonly resolution: Resolution }) =>
        Option.liftPredicate(
          { reason: `the merge conflict needs a person:\n\n${done.resolution.summary}` },
          () => done.resolution.status === "needs-human",
        ),
      superseded: (done: { readonly resolution: Resolution }) =>
        Option.liftPredicate(
          {
            reason: done.resolution.summary,
            by: done.resolution.by ?? "the base branch",
            resolvesIssue: done.resolution.resolvesIssue ?? false,
          },
          () => done.resolution.status === "superseded",
        ),
    },
    mustRoute: ["needs-human", "superseded"],
    contributes: { settings: { ...Settings.Rules.fields, ...Settings.LocalGate.fields } },
  }),

  "conflict.supersede": defineAtom({
    name: "conflict.supersede",
    about:
      "Closes a pull request whose change the base already has: comments, naming the commit or pull request on the base and why, closes the pull request, and, when the base resolved it, closes the issue it closes as completed.",
    inputKinds: {
      pr: "PullRequestNumber",
      reason: "why the base supersedes it, from conflict.resolve",
      by: "the commit or pull request on the base that already does it, from conflict.resolve",
      resolvesIssue: "whether the base resolved the pull request's issue, from conflict.resolve",
    },
    outputKinds: "a summary, for `end`'s summary",
    outcomeKinds: {},
    stepNames: ["supersede-comment", "close-pr", "close-issue"],
    inputs: { pr: "required", reason: "required", by: "required", resolvesIssue: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly reason: string;
      readonly by: string;
      readonly resolvesIssue: boolean;
    }) => supersede(input.pr, input.by, input.reason, input.resolvesIssue),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "conflict.report": defineAtom({
    name: "conflict.report",
    about:
      "Comments on the pull request that the base was merged in to resolve its conflicts, with which files conflicted and how each was resolved.",
    inputKinds: {
      pr: "PullRequestNumber",
      base: "BaseBranch: the pull request's, trigger.base",
      summary: "how the conflicts were resolved, from conflict.resolve",
      pushed: "Pushed: from branch.push",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: { pr: "required", base: "required", summary: "required", pushed: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly base: BaseBranch;
      readonly summary: string;
      readonly pushed: Pushed;
    }) =>
      PullRequest.comment(
        input.pr,
        `Merged \`${input.base}\` into this branch to resolve its conflicts.\n\n${input.summary}`,
      ),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // The steps an organism's change.check and CI fixes take for the merge
  // carry #resolve: local-gate-1#resolve, push-resolve and fix-ci-1#resolve.
  // The recipe's push was push-resolved; no run resumes from its journal (a
  // park ends its run), so the organism's other name strands nothing.
  "conflict.scope": defineAtom({
    name: "conflict.scope",
    about:
      "Gives the scope the steps that check, push and fix the merge carry, resolve: for gate.local, branch.push and ci.fix, and the molecules over them, such as change.check.",
    inputKinds: {},
    outputKinds: "StepScope: resolve",
    outcomeKinds: {},
    stepNames: [],
    inputs: {},
    run: () => Effect.succeed(StepScope("resolve")),
    raises: [],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // What an organism's park on the merge's CI carries, to put the review
  // phase back once CI settles (ADR 25, decision 11): the record it parks
  // over, which other flows read.
  "conflict.reviewPhase": defineAtom({
    name: "conflict.reviewPhase",
    about:
      "Reads the pull request's record, its review phase, before the wait for CI on the merge (review-phase#resolve), for the park to carry and conflict.restoreReview to put back. A pull request with no record goes to a person: chernabog progress backfill gives it one.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: {
      phase: "the review phase the wait parks over",
      data: "that record's data, as JSON text: empty for none",
    },
    outcomeKinds: {},
    stepNames: ["review-phase"],
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) => Conflict.reviewPhaseOver(input.pr),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "conflict.restoreReview": defineAtom({
    name: "conflict.restoreReview",
    about:
      "Records again the review phase conflict.reviewPhase read, once CI on the merge has settled (review-restored#resolve), while the pull request still holds the wait's phase; nothing for a wait that never parked.",
    inputKinds: {
      pr: "PullRequestNumber",
      over: "the record the wait parked over, from conflict.reviewPhase",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    stepNames: ["review-restored"],
    inputs: { pr: "required", over: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly over: Conflict.Over }) =>
      Conflict.restoreReviewOver(input.pr, input.over),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "conflict.askApproverAgain": defineAtom({
    name: "conflict.askApproverAgain",
    about:
      "When the pull request's latest approval or request for changes is an approval, asks that reviewer to review again, since they approved the code before the merge; their re-review merges an auto:ship pull request it approves. With no approval it asks no one. A pull request closed meanwhile skips the run. Its output is a summary, for end's summary.",
    inputKinds: {
      pr: "PullRequestNumber",
      base: "BaseBranch: the pull request's, trigger.base",
      pushed: "Pushed: from branch.push",
    },
    outputKinds: "a summary, for `end`'s summary",
    outcomeKinds: {},
    stepNames: ["ask-approver-again"],
    inputs: { pr: "required", base: "required", pushed: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly base: BaseBranch;
      readonly pushed: Pushed;
    }) =>
      Review.askApproverAgain(input.pr).pipe(
        Effect.map((approver) =>
          Option.match(approver, {
            onNone: () => `#${input.pr}: merged ${input.base} and resolved its conflicts`,
            onSome: (login) =>
              `#${input.pr}: merged ${input.base}, resolved its conflicts and asked ${login} to review again`,
          }),
        ),
      ),
    raises: ["NeedsHuman", "PullRequestClosed", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    records: [{ item: "pull-request", phase: PHASES.pullRequest.reviewAskedAgain }],
    contributes: {},
  }),
};

const decodeIn =
  <A>(schema: Schema.Codec<A, Json>, step: string) =>
  (json: Json) =>
    Schema.decodeEffect(schema)(json).pipe(
      Effect.mapError((issue) => new StepFailed({ step, message: issue.message })),
    );

export const resolveConflictsSources = {
  // Open pull requests this persona wrote that conflict with their base. A
  // person has one whose record is with-person, and a run of another flow one
  // it owns; both are left alone. The key carries the head, so a conflict that
  // comes back after a later push is new work.
  "pr.conflicting": defineSource(
    "pr.conflicting",
    "conflict",
    () => ({
      trigger: Effect.gen(function* () {
        const github = yield* GitHub;
        const repo = yield* Repo;
        const all = yield* Phases.records;
        const items: Array<WorkItem> = [];

        for (const pull of yield* Review.authoredByMe) {
          if (
            Phases.isWithPerson(Phases.recordOf(all, Phases.pullRequestItem(pull.number))) ||
            (yield* Review.ownedByARun(pull))
          ) {
            continue;
          }

          const state = yield* github
            .request("GET", `/repos/${repo.slug}/pulls/${pull.number}`, Option.none())
            .pipe(Effect.flatMap(decodeIn(MergeState, "trigger")));

          if (state.mergeable_state !== "dirty") {
            continue;
          }

          items.push({
            key: `pr-${pull.number}-${pull.headSha.slice(0, 7)}`,
            title: pull.title,
            url: pull.url,
            data: { pullRequest: pull.number, headRef: pull.headRef, baseRef: pull.baseRef },
          });
        }

        return items;
      }).pipe(reportAs("trigger")),
      contributes: { ownWork: true },
    }),
    { events: [Events.baseMoved] },
  ),
};

// A pull request this persona wrote that conflicts with its base. A run owns
// the pull request throughout, so no other run pushes to its branch, and lets
// it go however it ends; one another run owns is skipped. A failure going to
// a person labels the pull request auto:needs-human and comments why.
export const conflictSubject = {
  fields: ["pr", "branch", "base", "checkedAgainst"],
  kinds: {
    pr: "PullRequestNumber",
    branch: "BranchName",
    base: "BaseBranch",
    // The base again, as the blocks that check, push and fix a change take
    // it: worktree.prepare, change.check, ci.fix.
    checkedAgainst: "Option<BaseBranch>",
  },
  failureContext: [],
  read: (item: WorkItem) =>
    Schema.decodeUnknownEffect(ConflictItem)(item.data).pipe(
      Effect.mapError((issue) => new StepFailed({ step: "item", message: issue.message })),
      Effect.map((conflict) => ({
        pr: PullRequestNumber(conflict.pullRequest),
        branch: BranchName(conflict.headRef),
        base: BaseBranch(conflict.baseRef),
        checkedAgainst: Option.some(BaseBranch(conflict.baseRef)),
      })),
    ),
  scope: <A, E, R>(
    trigger: { readonly pr: PullRequestNumber },
    _options: { readonly claims: boolean },
    body: (context: FailureContext) => Effect.Effect<A, E | ToPerson, R>,
  ) =>
    Effect.suspend(() => body({ pr: Option.some(trigger.pr) })).pipe(
      Effect.catchIf(
        (failure): failure is ToPerson => failure instanceof ToPerson,
        (failure) => PullRequest.handToPerson(trigger.pr, failure.reason),
      ),
      PullRequest.owning(trigger.pr),
    ),
  stillValid: Option.some(Review.stillValid),
};
