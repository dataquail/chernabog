// The services a flow, trigger or step can use. Chernabog provides each one;
// a team can replace any of them with its own layer, and tests can use fakes.

import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as Capabilities from "./capabilities.ts";
import type {
  AgentError,
  GitError,
  GitHubError,
  MergeRefused,
  NotFound,
  PhaseMoved,
  ProgressError,
  PullRequestClosed,
  PushRejected,
  UsageError,
} from "./errors.ts";
import type { Json } from "./json.ts";
import { Phase, PhaseData, PhaseWriter } from "./phase.ts";

// The labels of the SDK's issue-to-pull-request recipes. Deprecated: they are
// those recipes' settings now (the SDK's Settings.labels), and core's next
// major drops these, DEFAULT_LABELS and RepoSettings.labels (ADR 0005).
export const Labels = Schema.Struct({
  eligible: Schema.String,
  inProgress: Schema.String,
  needsReview: Schema.String,
  changesRequested: Schema.String,
  approved: Schema.String,
  needsHuman: Schema.String,
  needsClarification: Schema.String,
  stale: Schema.String,
  // The automated path: chernabog merges a pull request only when it carries this.
  ship: Schema.String,
  // The hybrid path, for people reading GitHub: a person started the work. No flow decides anything from it.
  hybrid: Schema.String,
});

export type Labels = typeof Labels.Type;

export const DEFAULT_LABELS: Labels = {
  eligible: "auto:eligible",
  inProgress: "auto:in-progress",
  needsReview: "auto:needs-review",
  changesRequested: "auto:changes-requested",
  approved: "auto:approved",
  needsHuman: "auto:needs-human",
  needsClarification: "auto:needs-clarification",
  stale: "auto:stale",
  ship: "auto:ship",
  hybrid: "hybrid",
};

export const Board = Schema.Struct({
  projectNumber: Schema.Finite,
  readyStatus: Schema.String,
  inProgressStatus: Schema.String,
});

export type Board = typeof Board.Type;

// configDir none is the agent's default home (~/.claude, ~/.codex).
// oauthTokenEnv names the environment variable holding a Claude login token
// (from `claude setup-token`), for a host with no login of its own, such as CI.
// usageGate none launches without reading usage.
export const UsageGateMode = Schema.Literals(["usage", "none"]);

export type UsageGateMode = typeof UsageGateMode.Type;

export const Account = Schema.Struct({
  name: Schema.String,
  configDir: Schema.Option(Schema.String),
  expectedEmail: Schema.Option(Schema.String),
  oauthTokenEnv: Schema.Option(Schema.String),
  usageGate: UsageGateMode,
});

export type Account = typeof Account.Type;

// The SDK's recipes' limits. Deprecated: each is a setting of the SDK block
// that reads it now (the SDK's Settings), and core's next major drops them
// (ADR 0005). The engine's own limits (leases, ticks) were never here.
export const Limits = Schema.Struct({
  // Agent attempts to get the local gate passing before a person takes over.
  localGateRounds: Schema.Finite,
  // Pushes to fix red CI before a person takes over.
  ciRounds: Schema.Finite,
  // Review rounds on one pull request before a person takes over.
  reviewRounds: Schema.Finite,
  // How long a pull request waits for its author's push before it is stale.
  staleAfter: Schema.Duration,
  // How long CI may stay pending before a person looks.
  ciTimeout: Schema.Duration,
  // The most tasks one plan may hold, its verify node aside.
  planNodes: Schema.Finite,
  // Times the agent is asked to fix a plan that fails its checks before a person takes over.
  planRounds: Schema.Finite,
  // The most layers one stack may hold before the run stops starting new ones
  // and waits for the bottom to merge.
  stackDepth: Schema.Finite,
});

export type Limits = typeof Limits.Type;

const Strings = Schema.Array(Schema.String);

// A launcher of your own, from machine config: command templates with
// {command}, {cwd}, {title} and {handle}.
export const LauncherCommands = Schema.Struct({
  start: Strings,
  close: Strings,
  alive: Schema.Option(Strings),
  attach: Schema.Option(Strings),
});

export type LauncherCommands = typeof LauncherCommands.Type;

// Where interactive agent sessions run (orca, tmux, a custom one, or headless
// for none), which config layer chose it, and a custom launcher's commands.
export const ResolvedLauncher = Schema.Struct({
  name: Schema.String,
  from: Schema.String,
  custom: Schema.Option(LauncherCommands),
});

export type ResolvedLauncher = typeof ResolvedLauncher.Type;

export const HEADLESS: ResolvedLauncher = {
  name: "headless",
  from: "default",
  custom: Option.none(),
};

// Where a repo's agent sessions run: on the host (none), or in a Docker or
// Podman container (ADR 24), and which config layer chose it.
export const SANDBOXES = ["none", "docker", "podman"] as const;

export const SandboxName = Schema.Literals(SANDBOXES);

export type SandboxName = typeof SandboxName.Type;

export const ResolvedSandbox = Schema.Struct({
  name: SandboxName,
  from: Schema.String,
});

export type ResolvedSandbox = typeof ResolvedSandbox.Type;

export const NO_SANDBOX: ResolvedSandbox = { name: "none", from: "default" };

// One of the team's GitHub Apps (#477): its id, its slug, and the login it
// acts as on GitHub, its bot, `<slug>[bot]`.
export const AppIdentity = Schema.Struct({
  id: Schema.Int,
  slug: Schema.String,
  login: Schema.String,
});

export type AppIdentity = typeof AppIdentity.Type;

// How a reviewer pool names one of the team's Apps: app:<role>, such as
// app:reviewer. The App reviews through its check and is never asked.
export const APP_REVIEWER = "app:";

// Everything a run knows about the repo it works on, merged from the repo's
// committed config and the persona's settings in machine config. baseBranch
// is deprecated too: it is no longer the branch .chernabog/ is read from
// (GitHub's default is), only the integration base a flow's `base` setting
// falls back to, config.yaml's old baseBranch or else the repo's default
// branch. The recipes' keys (reviewers, labels, install, localGate, humanOnly,
// humanOnlyPaths, notes, board, reviewTrigger and limits) are deprecated:
// a flow's own settings (Settings) hold them now, the binary fills these
// from config.yaml's old keys for SDKs that still read them, and core's next
// major drops them (ADR 0005). reviewTrigger is always none.
export const RepoSettings = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  path: Schema.String,
  baseBranch: Schema.String,
  // The team's reviewer pool, by GitHub login: a pull request with green CI
  // gets one of them, never its author. None, when the team names no pool.
  reviewers: Schema.optionalKey(Strings),
  // The repo's personas, by GitHub login, as its committed config lists them
  // (personas:): the only place that says who they are, so the one set every
  // machine and CI job checks a record's writer against. Machine config's
  // github: only maps a persona to its credentials.
  personas: Strings,
  // The team's GitHub Apps by role, such as author and reviewer (apps: in
  // config.yaml, #477). A reviewer pool's app:<role> names one. Absent when
  // the team has none.
  apps: Schema.optionalKey(Schema.Record(Schema.String, AppIdentity)),
  // The App role each flow acts as (flows.<name>.as), for the flows that name one.
  flowApps: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  // The GitHub login this run acts as, when machine config names personas;
  // absent, it acts as whoever the daemon is.
  persona: Schema.optionalKey(Schema.String),
  account: Account,
  // The adapter that implements, and the account each adapter runs under.
  agent: Schema.String,
  agentAccounts: Schema.Record(Schema.String, Account),
  launcher: ResolvedLauncher,
  // Where its agent sessions run (ADR 24): none, docker or podman. Absent is none.
  sandbox: Schema.optionalKey(ResolvedSandbox),
  // The adapter a flow asked for in config (flows.<name>.agent), such as a Codex reviewer.
  flowAgents: Schema.Record(Schema.String, Schema.String),
  // The adapters a flow gave its roles in config (flows.<name>.agents), such as { reviewer: codex }.
  flowRoleAgents: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  ),
  // The adapters a persona's own role picks run with, in every flow: the
  // agent of the account it chose for the role (roles: { reviewer: codex-work }).
  roleAgents: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  labels: Labels,
  install: Schema.Option(Schema.String),
  localGate: Strings,
  humanOnly: Strings,
  humanOnlyPaths: Strings,
  notes: Strings,
  board: Schema.Option(Board),
  reviewTrigger: Schema.Option(Schema.String),
  limits: Limits,
  // Extra environment for commands run in the repo, such as PATH with its pinned Node.
  env: Schema.Record(Schema.String, Schema.String),
  // The trusted copy of the repo's .chernabog/, read from the base branch.
  configDir: Schema.String,
  // Whether the run is a CI job's (`chernabog ci run`), which ends where the
  // run parks: a flow that can resume from its record parks on a wait it
  // would otherwise poll through on a billed runner. Absent: a daemon's run.
  ciJob: Schema.optionalKey(Schema.Boolean),
});

export type RepoSettings = typeof RepoSettings.Type;

export class Repo extends Context.Service<Repo, RepoSettings>()("@chernabog/sdk/Repo") {}

// One thing a flow works on: an issue, a pull request. `key` identifies it
// across ticks, so it never has two runs at once. `signals` are events the
// trigger saw for it this tick, such as "pushed", which wake a waiting run.
export const WorkItem = Schema.Struct({
  key: Schema.String,
  title: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  data: Schema.Json,
  signals: Schema.optionalKey(Schema.Array(Schema.String)),
  // Only wakes a run already waiting on it; never starts one.
  wakeOnly: Schema.optionalKey(Schema.Boolean),
  // Why the trigger won't start it yet, such as "waits on #12, #13": it starts
  // no run, even with wakeOnly unset, and `chernabog status` shows the reason.
  // Its signals still wake a run waiting on it.
  held: Schema.optionalKey(Schema.String),
  // Why the trigger left it for another persona or machine, such as
  // "assignee: alice": routing is the flow's, by anything it likes. It starts
  // no run here unless a person names it, and `chernabog status` lists it
  // with the reason. Its signals still wake a run waiting on it.
  elsewhere: Schema.optionalKey(Schema.String),
  // Who the item waits on, and why, such as a pull request asking a reviewer
  // no persona on this machine acts as: { who: "bob", why: "not on this
  // machine" }. It starts no run, and `chernabog status` lists it as waiting
  // on them. Its signals still wake a run waiting on it.
  waitsOn: Schema.optionalKey(Schema.Struct({ who: Schema.String, why: Schema.String })),
  // Deprecated: the engine reads neither, and they go in core's next major
  // (ADR 0005). A flow routes by setting elsewhere, as the SDK's Routing does.
  assignees: Schema.optionalKey(Schema.Array(Schema.String)),
  reviewers: Schema.optionalKey(Schema.Array(Schema.String)),
});

export type WorkItem = typeof WorkItem.Type;

export const RunInfo = Schema.Struct({
  flow: Schema.String,
  runId: Schema.String,
  executionId: Schema.String,
  item: WorkItem,
  // The work items the run named as its subjects (Subjects.name), such as
  // `pr-40` for a pull request it opened; given to a flow's stillValid,
  // absent anywhere else, and from a binary from before runs named them.
  subjects: Schema.optionalKey(Schema.Array(Schema.String)),
  // The first pull request among subjects, for SDKs from before subjects:
  // read subjects instead. Goes in core's next major.
  pullRequest: Schema.optionalKey(Schema.Finite),
  // How long a claim the run makes lasts, in milliseconds, until the daemon
  // renews it: the team's limits.leaseTtl. Claims' default when absent.
  leaseTtl: Schema.optionalKey(Schema.Finite),
  // The run id of a reservation made for this run (Claims.reserve), such as
  // the CI plan job's that started its job: Claims.acquire replaces its live
  // claim, as no takeover. Absent for a run nothing reserved an item for.
  takesOver: Schema.optionalKey(Schema.String),
});

export type RunInfo = typeof RunInfo.Type;

export class Run extends Context.Service<Run, RunInfo>()("@chernabog/sdk/Run") {}

// The recipe package a run's flow is imported from (config.yaml's
// flows.<name>.from): its name, version, and the directory it's installed in.
// Its prompts and steps are looked up there after the repo's own, so a repo can
// override one of them without copying the flow. A flow copied into the repo,
// or written there, has none.
export type FlowPackageInfo = {
  readonly name: string;
  readonly version: string;
  readonly dir: string;
};

export class FlowPackage extends Context.Service<FlowPackage, FlowPackageInfo>()(
  "@chernabog/sdk/FlowPackage",
) {}

export type Issue = {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly createdAt: string;
  readonly labels: ReadonlyArray<string>;
  readonly assignees: ReadonlyArray<string>;
  // Whether it is open; absent from a GitHub that doesn't say, which is taken as open.
  readonly state?: "open" | "closed";
};

// An issue as GitHub lists it under another: a sub-issue, or a blocker.
export type LinkedIssue = Issue & { readonly state: "open" | "closed" };

export type NewIssue = {
  readonly title: string;
  readonly body: string;
  readonly labels: ReadonlyArray<string>;
};

export type Comment = {
  readonly id: number;
  readonly author: string;
  readonly body: string;
  readonly createdAt: string;
  readonly trusted: boolean;
};

// A review summary, or a comment on one line of the diff.
export type ReviewNote = Comment & {
  readonly location: Option.Option<{ readonly path: string; readonly line: number }>;
};

export type PullRequest = {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly state: "open" | "closed" | "merged";
  readonly headRef: string;
  readonly headSha: string;
  readonly baseRef: string;
  readonly labels: ReadonlyArray<string>;
  readonly author: string;
  readonly assignees: ReadonlyArray<string>;
  // Users asked to review it who haven't yet; GitHub drops one once they review.
  readonly requestedReviewers: ReadonlyArray<string>;
};

export type ReviewComment = { readonly path: string; readonly line: number; readonly body: string };

export type NewPullRequest = {
  readonly head: string;
  readonly base: string;
  readonly title: string;
  readonly body: string;
};

// A review approves, requests changes, or only comments, which is the default.
export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

export type NewReview = {
  readonly body: string;
  readonly commitSha: string;
  readonly comments: ReadonlyArray<ReviewComment>;
  readonly event?: ReviewEvent;
};

// A review someone submitted: who, its state as GitHub gives it (APPROVED,
// CHANGES_REQUESTED, COMMENTED, DISMISSED), and the head it saw. `trusted`
// says whether its author is one of the repo's owners, members or
// collaborators, as Comment's does; anyone can review a public repo's pull
// request. Absent from a binary that doesn't say, which is taken as not.
export type SubmittedReview = {
  readonly author: string;
  readonly state: string;
  readonly commitSha: string;
  readonly trusted?: boolean;
};

// A file in a commit's tree: its path from the repo's root, and its blob's
// sha, which is the same for the same content.
export type TreeFile = { readonly path: string; readonly sha: string };

export type NewCommit = {
  readonly message: string;
  readonly tree: string;
  readonly parents: ReadonlyArray<string>;
};

export type RefCommit = { readonly sha: string; readonly message: string };

export type MergeMethod = "merge" | "squash" | "rebase";

// The merge of exactly `sha`: GitHub refuses one whose head has moved since.
export type MergeRequest = { readonly method: MergeMethod; readonly sha: string };

// The merge commit.
export type Merged = { readonly sha: string };

export type CiState = (
  | { state: "pending"; waitingOn: Array<string> }
  | { state: "green" }
  | { state: "red"; failedChecks: Array<string> }
) & {
  // Why the reading counts every check rather than the required ones, when
  // GitHub refused to say which those are, as it does for a private repo in a
  // free-plan org.
  readonly caveat?: string;
};

// One check on a commit, as GitHub reports it: its newest check run or
// commit status by name.
export type CiCheck = {
  readonly name: string;
  // A check run (Actions, a GitHub App) or a commit status (Jenkins,
  // CircleCI, Buildkite and the like).
  readonly kind: "check-run" | "status";
  // Passed covers success, neutral and skipped; failed, any other ending.
  readonly state: "pending" | "passed" | "failed";
  // Whether the base branch's rules require it.
  readonly required: boolean;
  readonly url: string;
  // The App that made a check run, by its slug (github-actions for Actions).
  // Absent for a commit status, and from a binary that doesn't say.
  readonly app?: string;
};

// Where a check run is: waiting (GitHub's requested, waiting and pending read
// as queued), running, or done with a conclusion.
export type CheckRunStatus = "queued" | "in_progress" | "completed";

export type CheckRunConclusion =
  | "success"
  | "failure"
  | "neutral"
  | "cancelled"
  | "skipped"
  | "timed_out"
  | "action_required"
  | "stale";

// What a check run shows on its page: a title and a summary in Markdown.
export type CheckRunOutput = { readonly title: string; readonly summary: string };

// A check run on a commit (#790), as an App makes and reads its own: only an
// App can make one, and only the App that made it can change it.
export type CheckRun = {
  readonly id: number;
  readonly name: string;
  readonly headSha: string;
  readonly status: CheckRunStatus;
  // None until it completes.
  readonly conclusion: Option.Option<CheckRunConclusion>;
  // The App that made it, by its slug.
  readonly app: Option.Option<string>;
  readonly detailsUrl: Option.Option<string>;
};

// A check run to make on a commit, not yet done.
export type NewCheckRun = {
  readonly name: string;
  readonly headSha: string;
  readonly status: "queued" | "in_progress";
  readonly detailsUrl?: string;
  readonly output?: CheckRunOutput;
};

// A change to a check run: on, or done with a conclusion, which a completed
// check run must have.
export type CheckRunUpdate = (
  | { readonly status: "queued" | "in_progress" }
  | { readonly status: "completed"; readonly conclusion: CheckRunConclusion }
) & {
  readonly detailsUrl?: string;
  readonly output?: CheckRunOutput;
};

// A pull request's CI on its head, as facts: every check, by name, and the
// checks the base branch requires, some of which may not have reported yet.
// `caveat` says why `required` is empty when GitHub won't say, as for a
// private repo in a free-plan org. Which of them gate a merge is the flow's
// decision.
export type CiChecks = {
  readonly headSha: string;
  readonly checks: ReadonlyArray<CiCheck>;
  readonly required: ReadonlyArray<string>;
  readonly caveat: Option.Option<string>;
};

// A failed check, and where to read why.
export type CiFailedRun = {
  readonly name: string;
  readonly url: string;
  // The Actions job, for a check run Actions made.
  readonly job: Option.Option<number>;
  // The Actions workflow run, for a branch's reading, which is by workflow.
  readonly workflowRun: Option.Option<number>;
};

// A commit's or a branch's CI, with the runs that failed.
export type CiReport = CiState & { readonly failedRuns: ReadonlyArray<CiFailedRun> };

export type CiFailureDetails = {
  readonly url: string;
  // The end of each failed job's log; none for a check with no log on GitHub,
  // such as a commit status from another CI, or a log GitHub no longer keeps.
  readonly logTail: Option.Option<string>;
};

export type CommitCiOptions = {
  // Only Actions workflow runs triggered by this event count, such as "push",
  // so runs that merely share the sha (Dependabot's) don't decide it.
  readonly event?: string;
};

export class GitHub extends Context.Service<
  GitHub,
  {
    // Open issues labelled eligible (and ready on the board, when the repo has one), oldest first.
    // Deprecated: one recipe's queue. Call queuedIssuesLabelled with the flow's own label.
    // Removed in core's next major (ADR 0005).
    readonly queuedIssues: Effect.Effect<ReadonlyArray<Issue>, GitHubError>;
    // Open issues with this label (and ready on the board, when the repo has one), oldest first.
    queuedIssuesLabelled(label: string): Effect.Effect<ReadonlyArray<Issue>, GitHubError>;
    // Deprecated with queuedIssues, its first issue.
    readonly oldestQueued: Effect.Effect<Option.Option<number>, GitHubError>;
    // Open issues with this label, whatever their status on the board, oldest first.
    issuesLabelled(label: string): Effect.Effect<ReadonlyArray<Issue>, GitHubError>;
    issue(number: number): Effect.Effect<Issue, NotFound | GitHubError>;
    createIssue(issue: NewIssue): Effect.Effect<Issue, GitHubError>;
    // An epic's tasks, open and closed, in GitHub's order.
    subIssues(parent: number): Effect.Effect<ReadonlyArray<LinkedIssue>, GitHubError>;
    // Makes `child` a sub-issue of `parent`; one already there stays.
    addSubIssue(parent: number, child: number): Effect.Effect<void, GitHubError>;
    // The issues that must close before this one can start, open and closed.
    blockedBy(issue: number): Effect.Effect<ReadonlyArray<LinkedIssue>, GitHubError>;
    // Records that `blocker` blocks `issue`; a link already there stays.
    addBlockedBy(issue: number, blocker: number): Effect.Effect<void, GitHubError>;
    // Removing a link that isn't there is not an error.
    removeBlockedBy(issue: number, blocker: number): Effect.Effect<void, GitHubError>;
    // Comments by the repo's owners, members and collaborators only; anyone can comment on a public repo.
    trustedComments(number: number): Effect.Effect<ReadonlyArray<Comment>, GitHubError>;
    comments(number: number): Effect.Effect<ReadonlyArray<Comment>, GitHubError>;
    comment(number: number, body: string): Effect.Effect<void, GitHubError>;
    addLabel(number: number, label: string): Effect.Effect<void, GitHubError>;
    removeLabel(number: number, label: string): Effect.Effect<void, GitHubError>;
    // Moves an issue to a Status on the repo's project board. Does nothing without a board.
    moveToStatus(number: number, status: string): Effect.Effect<void, GitHubError>;
    assignSelf(number: number): Effect.Effect<void, GitHubError>;
    readonly login: Effect.Effect<string, GitHubError>;
    branchSha(branch: string): Effect.Effect<Option.Option<string>, GitHubError>;
    // Whoever creates a branch first owns it: the claim.
    createBranch(
      branch: string,
      sha: string,
    ): Effect.Effect<"created" | "already-exists", GitHubError>;
    deleteBranch(branch: string): Effect.Effect<void, GitHubError>;
    // A commit made through the API, with no worktree: its sha.
    createCommit(commit: NewCommit): Effect.Effect<string, GitHubError>;
    // Any ref, named in full (`refs/chernabog/claims/issue-12`). Whoever creates one first holds it.
    createRef(ref: string, sha: string): Effect.Effect<"created" | "already-exists", GitHubError>;
    // The commit a ref points at, with its message; none for a ref GitHub doesn't have.
    ref(ref: string): Effect.Effect<Option.Option<RefCommit>, GitHubError>;
    // Deleting a ref GitHub doesn't have is not an error.
    deleteRef(ref: string): Effect.Effect<void, GitHubError>;
    // Points a ref GitHub has at `sha`, forced: GitHub checks nothing for refs
    // outside refs/heads/, so this is not a compare-and-swap.
    updateRef(ref: string, sha: string): Effect.Effect<void, GitHubError>;
    pullRequest(number: number): Effect.Effect<PullRequest, NotFound | GitHubError>;
    pullRequestForBranch(branch: string): Effect.Effect<Option.Option<PullRequest>, GitHubError>;
    pullRequestsLabelled(label: string): Effect.Effect<ReadonlyArray<PullRequest>, GitHubError>;
    readonly openPullRequests: Effect.Effect<ReadonlyArray<PullRequest>, GitHubError>;
    // Asks these logins to review the pull request, or to review it again.
    requestReviewers(
      pullRequest: number,
      logins: ReadonlyArray<string>,
    ): Effect.Effect<void, PullRequestClosed | GitHubError>;
    // The reviews submitted on a pull request, oldest first.
    reviews(pullRequest: number): Effect.Effect<ReadonlyArray<SubmittedReview>, GitHubError>;
    openPullRequest(pullRequest: NewPullRequest): Effect.Effect<PullRequest, GitHubError>;
    // Every check run and commit status on the pull request's head, and
    // which the base branch requires: facts, for a flow to decide from.
    ciChecks(pullRequest: number): Effect.Effect<CiChecks, GitHubError>;
    // Deprecated: a verdict made in the adapter. Read ciChecks and decide with
    // a block, such as the SDK's Ci.verdict. Removed in core's next major
    // (ADR 0005). Red as soon as any check or commit status fails; green once
    // every check the base branch requires has passed, or every check, when
    // the branch requires none or GitHub won't say (then `caveat` says so).
    ciState(pullRequest: number): Effect.Effect<CiState, GitHubError>;
    // A commit's check runs and commit statuses. A sha with none yet, such as
    // just after a push, is pending with nothing in waitingOn: telling "no CI
    // yet" from "no CI" is up to the flow.
    commitCiState(sha: string, options?: CommitCiOptions): Effect.Effect<CiReport, GitHubError>;
    // For each Actions workflow, its newest completed push run on the branch
    // (a cancelled one decides nothing): red if any failed. A run still in
    // progress changes nothing; a workflow with no completed run is waited on.
    branchCiState(branch: string): Effect.Effect<CiReport, GitHubError>;
    // A failed run's link and the tail of its failing log.
    ciFailureDetails(run: CiFailedRun): Effect.Effect<CiFailureDetails, GitHubError>;
    // The check runs on a commit, newest first; with a name, that check's alone.
    checkRuns(
      sha: string,
      options?: { readonly name?: string },
    ): Effect.Effect<ReadonlyArray<CheckRun>, GitHubError>;
    // Makes a check run on a commit as the App the token is for. A token that
    // isn't an App's is refused by GitHub.
    createCheckRun(check: NewCheckRun): Effect.Effect<CheckRun, GitHubError>;
    // Changes a check run this App made.
    updateCheckRun(id: number, update: CheckRunUpdate): Effect.Effect<CheckRun, GitHubError>;
    // Changed paths of a pull request, for path rules such as humanOnlyPaths.
    pullRequestFiles(pullRequest: number): Effect.Effect<ReadonlyArray<string>, GitHubError>;
    // The files under `directory` (such as `test/features`) in a commit's
    // tree, by their blobs: none when the commit has no such directory. Two
    // commits whose lists match have the same files there.
    treeFiles(
      commitSha: string,
      directory: string,
    ): Effect.Effect<ReadonlyArray<TreeFile>, GitHubError>;
    // Recently closed or merged pull requests carrying the label, newest first.
    closedPullRequestsLabelled(
      label: string,
    ): Effect.Effect<ReadonlyArray<PullRequest>, GitHubError>;
    // Posts a review. GitHub won't let an account approve or request changes on
    // its own pull request; such a review is posted as a comment instead.
    review(
      pullRequest: number,
      review: NewReview,
    ): Effect.Effect<void, PullRequestClosed | GitHubError>;
    // Review summaries and line comments on a pull request.
    reviewComments(pullRequest: number): Effect.Effect<ReadonlyArray<ReviewNote>, GitHubError>;
    // Refused by GitHub (branch protection, a conflict, a moved head) with its reason.
    merge(
      pullRequest: number,
      merge: MergeRequest,
    ): Effect.Effect<Merged, MergeRefused | PullRequestClosed | GitHubError>;
    // Any other call, for what the service does not cover.
    request(
      method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
      path: string,
      body: Option.Option<Json>,
    ): Effect.Effect<Json, GitHubError>;
  }
>()("@chernabog/sdk/GitHub") {}

// GitHub's writes, which the engine fences and reports, and why each other member isn't one.
export const GitHubCapability = Capabilities.declare(
  GitHub,
  (github, guard) => ({
    createIssue: guard(github.createIssue, () =>
      Option.some({
        doing: "creating an issue",
        done: "issue created",
        item: (created: Issue) => Option.some(created.number),
        creates: "issue",
      }),
    ),
    addSubIssue: guard(github.addSubIssue, (parent, child) =>
      Capabilities.write(
        `adding sub-issue #${child}`,
        `sub-issue #${child} added`,
        Option.some(parent),
      ),
    ),
    addBlockedBy: guard(github.addBlockedBy, (issue, blocker) =>
      Capabilities.write(
        `marking blocked by #${blocker}`,
        `blocked by #${blocker}`,
        Option.some(issue),
      ),
    ),
    removeBlockedBy: guard(github.removeBlockedBy, (issue, blocker) =>
      Capabilities.write(
        `unmarking blocked by #${blocker}`,
        `no longer blocked by #${blocker}`,
        Option.some(issue),
      ),
    ),
    comment: guard(github.comment, (number) =>
      Capabilities.write("commenting", "commented", Option.some(number)),
    ),
    addLabel: guard(github.addLabel, (number, label) =>
      Capabilities.write(`labelling ${label}`, `labelled ${label}`, Option.some(number)),
    ),
    removeLabel: guard(github.removeLabel, (number, label) =>
      Capabilities.write(`unlabelling ${label}`, `unlabelled ${label}`, Option.some(number)),
    ),
    moveToStatus: guard(github.moveToStatus, (number, status) =>
      Capabilities.write(`moving to ${status}`, `moved to ${status}`, Option.some(number)),
    ),
    assignSelf: guard(github.assignSelf, (number) =>
      Capabilities.write("assigning", "assigned", Option.some(number)),
    ),
    deleteBranch: guard(github.deleteBranch, (branch) =>
      Capabilities.write(`deleting ${branch}`, `deleted ${branch}`),
    ),
    requestReviewers: guard(github.requestReviewers, (pullRequest) =>
      Capabilities.write("requesting review", "review requested", Option.some(pullRequest)),
    ),
    openPullRequest: guard(github.openPullRequest, () =>
      Option.some({
        doing: "opening a pull request",
        done: "pull request opened",
        item: (opened: PullRequest) => Option.some(opened.number),
      }),
    ),
    review: guard(github.review, (pullRequest) =>
      Capabilities.write("reviewing", "review submitted", Option.some(pullRequest)),
    ),
    merge: guard(github.merge, (pullRequest) =>
      Capabilities.write("merging", "merged", Option.some(pullRequest)),
    ),
    createCheckRun: guard(github.createCheckRun, (check) =>
      Capabilities.write(`creating check ${check.name}`, `check ${check.name} created`),
    ),
    updateCheckRun: guard(github.updateCheckRun, (_, update) =>
      Capabilities.write(`moving a check to ${update.status}`, `check ${update.status}`),
    ),
    // Any method but GET writes.
    request: guard(github.request, (method, path) =>
      Option.flatMap(
        Option.liftPredicate(method, (named) => named !== "GET"),
        (writing) => Capabilities.write(`${writing} ${path}`, `${writing} ${path}`),
      ),
    ),
  }),
  {
    queuedIssues: "read",
    queuedIssuesLabelled: "read",
    oldestQueued: "read",
    issuesLabelled: "read",
    issue: "read",
    subIssues: "read",
    blockedBy: "read",
    trustedComments: "read",
    comments: "read",
    login: "read",
    branchSha: "read",
    // Whoever creates the branch first owns it.
    createBranch: "claim",
    createCommit: "local",
    createRef: "claim",
    ref: "read",
    deleteRef: "claim",
    updateRef: "claim",
    pullRequest: "read",
    pullRequestForBranch: "read",
    pullRequestsLabelled: "read",
    openPullRequests: "read",
    reviews: "read",
    ciChecks: "read",
    ciState: "read",
    commitCiState: "read",
    branchCiState: "read",
    ciFailureDetails: "read",
    checkRuns: "read",
    pullRequestFiles: "read",
    treeFiles: "read",
    closedPullRequestsLabelled: "read",
    reviewComments: "read",
  },
);

export class Git extends Context.Service<
  Git,
  {
    run(args: ReadonlyArray<string>, cwd: string): Effect.Effect<string, GitError>;
    headSha(cwd: string): Effect.Effect<string, GitError>;
    // Commits on HEAD that origin/<base> does not have.
    commitsAhead(cwd: string, base: string): Effect.Effect<number, GitError>;
    changedFiles(cwd: string, base: string): Effect.Effect<ReadonlyArray<string>, GitError>;
    push(cwd: string, branch: string): Effect.Effect<void, PushRejected | GitError>;
    // Brings the checked-out branch up to its remote, fast-forward only.
    pull(cwd: string, branch: string): Effect.Effect<void, GitError>;
  }
>()("@chernabog/sdk/Git") {}

export const GitCapability = Capabilities.declare(
  Git,
  (git, guard) => ({
    push: guard(git.push, (_cwd, branch) =>
      Capabilities.write(`pushing ${branch}`, `pushed ${branch}`),
    ),
  }),
  {
    run: "delegated",
    headSha: "read",
    commitsAhead: "read",
    changedFiles: "read",
    pull: "local",
  },
);

// How Worktree.ensure prepares a branch. from: the branch a branch origin
// lacks starts from, as origin/<from>; without it, such a branch fails rather
// than guessing a base. runId: as ensure's second argument was before, which
// a string there still means.
export type EnsureOptions = { readonly from?: string; readonly runId?: string };

export class Worktree extends Context.Service<
  Worktree,
  {
    // The worktree for a branch, created from origin/<branch> (or origin/<from>) the first time
    // and reused after. With `runId`, one another run left is first reset to origin/<branch>;
    // the run's own is reused as is, uncommitted work and all. A string in place of the
    // options is the run id, deprecated: a branch origin lacks then starts from the repo's
    // baseBranch, as it did before `from`, until core's next major (ADR 0005).
    ensure(branch: string, options?: EnsureOptions | string): Effect.Effect<string, GitError>;
    pathFor(branch: string): string;
    remove(branch: string): Effect.Effect<void, GitError>;
    // A detached worktree named `name`, reset to `ref` (fetched first) every call: for reading, such as a review.
    checkout(name: string, ref: string): Effect.Effect<string, GitError>;
  }
>()("@chernabog/sdk/Worktree") {}

export const WorktreeCapability = Capabilities.declare(Worktree, () => ({}), {
  ensure: "local",
  pathFor: "read",
  remove: "local",
  checkout: "local",
});

export type LaunchDecision = { readonly launch: boolean; readonly reason: string };

export class Usage extends Context.Service<
  Usage,
  {
    // Whether the repo's account has room for one more task.
    readonly gate: Effect.Effect<LaunchDecision, UsageError>;
    // The account's logged-in identity; fails when it is not the expected one.
    readonly checkAccount: Effect.Effect<string, UsageError>;
  }
>()("@chernabog/sdk/Usage") {}

export const UsageCapability = Capabilities.declare(Usage, () => ({}), {
  gate: "read",
  checkAccount: "read",
});

export type AgentResult = {
  readonly sessionId: string;
  readonly output: Json;
  readonly costUsd: Option.Option<number>;
};

export type AgentRequest = {
  readonly cwd: string;
  readonly prompt: string;
  // A stable id per piece of work, so a rerun after a crash resumes the same session.
  readonly sessionId: string;
  // Sent instead of `prompt` when the session already exists.
  readonly resumePrompt: Option.Option<string>;
  // JSON Schema the agent's final answer must match.
  readonly outputSchema: Option.Option<Json>;
  // Another adapter than the repo's own, such as a Codex reviewer.
  readonly adapter: Option.Option<string>;
  // A person works in the session with the agent, on the hybrid path: it
  // opens in front of them under the launcher, the agent is never sent back
  // to answer, and it is done once its answer is written. Only Claude under
  // a launcher can.
  readonly withPerson?: boolean;
  // The step that asks, such as `implement` or `fix-ci-2`. The Agent service
  // fills it in from the activity it runs in, when the caller leaves it out.
  readonly step?: string;
};

export class Agent extends Context.Service<
  Agent,
  {
    run(request: AgentRequest): Effect.Effect<AgentResult, AgentError>;
    readonly adapters: ReadonlyArray<string>;
  }
>()("@chernabog/sdk/Agent") {}

export const AgentCapability = Capabilities.declare(Agent, () => ({}), {
  run: "delegated",
  adapters: "read",
});

// The persona's seat in the team's reviewer pool: a login under github:, not
// the implicit account, that the repo's reviewers list. Every block that
// reviews requires it, so a flow that reviews does too. Chernabog checks it
// when it builds the persona's services; a flow that asks for a seat the
// persona doesn't hold stops there, before its work, and the engine reports
// why (NotInReviewerPool, PersonaUnavailable). No flow handles that.
export class ReviewerSeat extends Context.Service<
  ReviewerSeat,
  {
    // The reviewer's login.
    readonly login: Effect.Effect<string>;
  }
>()("@chernabog/sdk/ReviewerSeat") {}

export const ReviewerSeatCapability = Capabilities.declare(ReviewerSeat, () => ({}), {
  login: "read",
});

// An item's progress: the phase it has reached, kept apart from the facts
// and labels on GitHub that anyone can change (ADR 0019). Core stores a phase
// and compares it for equality; it lists none and gives none a meaning
// (ADR 0005). An item is an opaque name, such as `Claims.pullRequest(73)`,
// which an adapter maps to its storage as it likes. Nothing here is git: a
// hosted backend fits the same calls.

// What an item's record holds: its phase, the transition that wrote it
// (`from` the phase before, `by` its writer), and a version that changes with
// every record and never names another, so a reader can tell a record it has
// already seen. `at` is when the adapter wrote it, by the store's clock, not
// the writer's, so a park can tell how long it has waited. `data` is what the
// transition carried for the next run, none when it carried nothing
// (ADR 0021, decision 4). `blobs` names, by BlobHash, the content the
// transition wrote with the record, too big for `data`, such as a plan:
// Progress.blob reads each back. Empty when it wrote none.
export type PhaseRecord = {
  readonly phase: Phase;
  readonly from: Option.Option<Phase>;
  readonly by: PhaseWriter;
  readonly version: string;
  readonly at: DateTime.Utc;
  readonly data: Option.Option<PhaseData>;
  readonly blobs: ReadonlyArray<BlobHash>;
};

// What names a blob: the SHA-256 of its bytes (a string's, in UTF-8), as 64
// lowercase hex digits. A blob is immutable, and the same bytes always have
// the same name, whichever record writes them.
export const BlobHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export type BlobHash = typeof BlobHash.Type;

export const isBlobHash = Schema.is(BlobHash);

// The bytes a blob holds: a string's are its UTF-8.
export const blobBytes = (blob: Uint8Array | string): Uint8Array => {
  if (Predicate.isString(blob)) {
    return new TextEncoder().encode(blob);
  }

  return blob;
};

// The record an adapter gives for one its store holds but can't read, such
// as a commit a person pushed to a git thread with no `Phase:` trailer: its
// version and time are the store's, its writer UNREADABLE_WRITER, its phase
// UNREADABLE_PHASE, and its data's `unreadable` says why it isn't a record.
// No writer records as UNREADABLE_WRITER (a login holds no `:`), so the
// SDK's check of every source's reads holds the item for a person (ADR 21,
// decision 5), and every other item reads as usual, where failing the read
// would stop every source that reads them all.
export const UNREADABLE_WRITER = "chernabog:unreadable";

export const UNREADABLE_PHASE = "unreadable";

const Unreadable = Schema.Struct({ unreadable: Schema.String });

export const unreadableRecord = (version: string, at: DateTime.Utc, why: string): PhaseRecord => ({
  phase: Schema.decodeSync(Phase)(UNREADABLE_PHASE),
  from: Option.none(),
  by: Schema.decodeSync(PhaseWriter)(UNREADABLE_WRITER),
  version,
  at,
  data: Option.some(Schema.decodeSync(PhaseData)({ unreadable: why })),
  blobs: [],
});

// Why `record` is one its adapter couldn't read, or none for a record.
export const unreadableWhy = (record: PhaseRecord): Option.Option<string> =>
  Option.map(
    Option.flatMap(
      Option.filter(record.data, () => record.by === UNREADABLE_WRITER),
      Schema.decodeUnknownOption(Unreadable),
    ),
    (found) => found.unreadable,
  );

// The record a writer read before it moves an item on: its phase, and its
// version, which the advance compares and sets on. A PhaseRecord is one.
export type PhaseRead = Pick<PhaseRecord, "phase" | "version">;

// One move of an item's phase: `from` the record the writer read, which must
// still be the item's (none: the item had no record), `to` the phase it moves
// to, `by` who moves it, and `data` for the run that picks the item up next,
// which the record keeps. `blobs` is content too big for `data`, written with
// the record, in the same atomic step, and named in it by BlobHash: a lost
// race writes neither. The record written names `from`'s phase.
export type PhaseTransition = {
  readonly from: Option.Option<PhaseRead>;
  readonly to: Phase;
  readonly by: PhaseWriter;
  readonly data?: PhaseData;
  readonly blobs?: ReadonlyArray<Uint8Array | string>;
};

export class Progress extends Context.Service<
  Progress,
  {
    // The item's record, or none for an item with none yet.
    read(item: string): Effect.Effect<Option.Option<PhaseRecord>, ProgressError>;
    // Every item's record, in one read, for a source that looks at every open item.
    readonly readAll: Effect.Effect<ReadonlyMap<string, PhaseRecord>, ProgressError>;
    // Moves the item to `to` only if its record is still the one the writer
    // read, by version (`from`; none: it still has none), and returns the
    // record it wrote: a compare-and-set on the version, so a record that
    // moved and came back to the same phase is a lost race too. Safe to
    // retry: when the item's record is already this transition, by this
    // writer, it returns that record and writes nothing, so a run that
    // resumes after a crash doesn't read its own write as a lost race. A
    // writer whose `from` is that very record isn't retrying it: it read it,
    // and makes the same move again, so the advance writes.
    // Otherwise, if the record isn't `from`, it fails with PhaseMoved and
    // writes nothing. Of two advances from the same record, one wins.
    advance(
      item: string,
      transition: PhaseTransition,
    ): Effect.Effect<PhaseRecord, PhaseMoved | ProgressError>;
    // The bytes of the blob `hash` names, as the item's record wrote them;
    // none when the record doesn't name it, or the item has no record. A
    // blob an earlier record named, and this one doesn't, is never read: a
    // run that still needs it writes it again with its record.
    blob(item: string, hash: BlobHash): Effect.Effect<Option.Option<Uint8Array>, ProgressError>;
  }
>()("@chernabog/sdk/Progress") {}

export const ProgressCapability = Capabilities.declare(
  Progress,
  (progress, guard) => ({
    advance: guard(progress.advance, (item, transition) =>
      Capabilities.write(
        `recording ${item} as ${transition.to}`,
        `recorded ${item} as ${transition.to}`,
      ),
    ),
  }),
  {
    read: "read",
    readAll: "read",
    blob: "read",
  },
);

// The capability ports Chernabog provides a run, each declaring its writes:
// the engine fences and reports what these declare. A new port joins them.
export const CAPABILITIES: ReadonlyArray<Capabilities.Guarded> = [
  GitHubCapability,
  GitCapability,
  WorktreeCapability,
  UsageCapability,
  AgentCapability,
  ReviewerSeatCapability,
  ProgressCapability,
];

// What this machine knows of a run, by id: whether it is still going, or none
// for a run it never had, such as one on another machine. Provided by Chernabog
// to triggers; a trigger reads it with Effect.serviceOption.
export class Runs extends Context.Service<
  Runs,
  {
    isActive(runId: string): Effect.Effect<Option.Option<boolean>>;
  }
>()("@chernabog/sdk/Runs") {}

// What this machine is: the GitHub logins it acts as, machine config's
// github: (none when it acts only as the implicit account). Provided by
// Chernabog to triggers; a trigger reads it with Effect.serviceOption, since a
// binary from before it provides none.
export class Machine extends Context.Service<
  Machine,
  {
    readonly personas: ReadonlyArray<string>;
  }
>()("@chernabog/sdk/Machine") {}

// A slot in the machine's gates (machine config's `gates:`, default 1): the
// local gate's commands run one gate at a time per slot across every run and
// process on this machine, sandboxed or not, since several gates at once
// starve the machine. `hold` waits for a free slot, runs `use` holding it and
// lets it go however `use` ends. `waiting` runs when the wait starts and
// again every 30 seconds while it lasts, so a flow can say so in its run log.
// A flow reads it with Effect.serviceOption,
// since a binary from before it provides none: then `use` runs at once.
export class GateSlots extends Context.Service<
  GateSlots,
  {
    readonly hold: <A, E, R>(
      use: Effect.Effect<A, E, R>,
      waiting: Effect.Effect<void>,
    ) => Effect.Effect<A, E, R>;
  }
>()("@chernabog/sdk/GateSlots") {}

// A run of the repo that ended on this machine, as RunHistory reports it.
// `status` is how it ended (`failed`, `needs-human`, `interrupted`, …),
// `summary` what it said of it; `persona` none for the implicit one. Times
// are ISO.
export type EndedRun = {
  readonly runId: string;
  readonly flow: string;
  readonly persona: Option.Option<string>;
  readonly itemKey: string;
  readonly itemTitle: Option.Option<string>;
  readonly itemUrl: Option.Option<string>;
  readonly status: string;
  readonly summary: Option.Option<string>;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly coreVersion: Option.Option<string>;
  readonly configTree: Option.Option<string>;
};

// What this machine's runs of the repo were, read-only: those that ended at
// or after `since` (ISO), newest first, and the last `lines` lines of a run's
// log as `chernabog logs` prints it, with secrets redacted, none for a run
// with no log here (another repo's, or one pruned). Provided by Chernabog to
// a hub's triggers only, which read it with Effect.serviceOption: a foreground
// run, a CI job and a binary from before it provide none.
export class RunHistory extends Context.Service<
  RunHistory,
  {
    ended(since: string): Effect.Effect<ReadonlyArray<EndedRun>>;
    logTail(runId: string, lines: number): Effect.Effect<Option.Option<string>>;
  }
>()("@chernabog/sdk/RunHistory") {}

// How a step ended: it succeeded, or it failed (an error or a defect). A step
// that was interrupted has no outcome: it runs again when its run resumes.
export type StepOutcome = "ok" | "failed";

// Writes to the run's log file, which `chernabog logs <run>` prints.
export class RunLog extends Context.Service<
  RunLog,
  {
    log(line: string): Effect.Effect<void>;
    step(name: string): Effect.Effect<void>;
    stepDone(name: string): Effect.Effect<void>;
    // A step ended with `outcome`, before its stepDone. Not called for a step
    // that was interrupted, nor for one a replay reads back from the journal.
    stepFinished(name: string, outcome: StepOutcome): Effect.Effect<void>;
  }
>()("@chernabog/sdk/RunLog") {}
