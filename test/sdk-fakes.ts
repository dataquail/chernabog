// An in-memory repo for running SDK steps and whole flows through the engine:
// one issue, the pull request a flow opens for it, the git and CI behind it,
// and an agent that answers whatever shape a step asks for.

import { fileURLToPath } from "node:url";

import {
  Agent,
  AgentError,
  type AgentRequest,
  type CheckRun,
  type CheckRunConclusion,
  type CheckRunUpdate,
  type CiCheck,
  type CiChecks,
  type CiReport,
  type CiState,
  type Comment,
  CurrentActivity,
  DEFAULT_LABELS,
  type Flow,
  Git,
  GitError,
  GitHub,
  GitHubError,
  HEADLESS,
  type Issue,
  type Json,
  type LinkedIssue,
  MergeRefused,
  type MergeRequest,
  NotFound,
  Phase,
  PhaseData,
  PhaseWriter,
  printJson,
  Progress,
  type PullRequest,
  type PushRejected,
  Repo,
  type RepoSettings,
  ReviewerSeat,
  type ReviewEvent,
  RunLog,
  Runs,
  Settings,
  type Skip,
  StepFailed,
  StepRunner,
  type SubmittedReview,
  type TreeFile,
  triggerOf,
  Usage,
  type WorkItem,
  Worktree,
} from "@chernabog/core";
import type { BunServices } from "@effect/platform-bun";
import { makeEventBus } from "@effect-server-utils/cqrs";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { applicationModules } from "../src/interface/application-modules.ts";
import { busesOver } from "../src/interface/application-runtime.ts";
import { endingAt } from "../src/interface/cli/own-hub.main.ts";
import { endAsSaid, foldReport, foldSpoke } from "../src/interface/daemon/report-fold.server.ts";
import { IMPLICIT, type Persona } from "../src/kernel/persona.value-object.ts";
import { type RunId } from "../src/kernel/run-id.id.ts";
import { executeRunHandler } from "../src/modules/runs/commands/execute-run.handler.ts";
import { releaseMarkersHandler } from "../src/modules/runs/commands/release-markers.handler.ts";
import { startSpokeRunHandler } from "../src/modules/runs/commands/start-spoke-run.handler.ts";
import type { ActiveRun, RunView } from "../src/modules/runs/domain/run/run-view.value-object.ts";
import { mayStart } from "../src/modules/runs/domain/run/work-item.value-object.ts";
import { DEFAULT_EVENT_TICK_MIN } from "../src/modules/runs/domain/schedule/event-tick.value-object.ts";
import { DEFAULT_LEASE_LIMITS } from "../src/modules/runs/domain/schedule/lease.value-object.ts";
import { DEFAULT_VALIDITY_EVERY } from "../src/modules/runs/domain/schedule/validity.value-object.ts";
import { RunLogsClientLive } from "../src/modules/runs/infrastructure/clients/run-logs.client-live.ts";
import { HoldsRepositoryLive } from "../src/modules/runs/infrastructure/repositories/holds.repository-live.ts";
import { RunCreatedIssuesRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-created-issues.repository-live.ts";
import { RunLanesRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-lanes.repository-live.ts";
import { RunMarkersRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-markers.repository-live.ts";
import { RunNodesRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-nodes.repository-live.ts";
import { RunPlansRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-plans.repository-live.ts";
import { RunSpokesRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-spokes.repository-live.ts";
import { RunStepsRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-steps.repository-live.ts";
import { RunWaitsRepositoryLive } from "../src/modules/runs/infrastructure/repositories/run-waits.repository-live.ts";
import { RunsRepositoryLive } from "../src/modules/runs/infrastructure/repositories/runs.repository-live.ts";
import { SkipsRepositoryLive } from "../src/modules/runs/infrastructure/repositories/skips.repository-live.ts";
import {
  EngineAt,
  type EngineOptions,
  type FlowHandle,
  flowLayer,
  forEveryPersona,
  type OnParked,
  type ServicesFor,
} from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { type FlowRegistry } from "../src/modules/runs/infrastructure/runtime/flow-registry.ts";
import { noHooks } from "../src/modules/runs/infrastructure/runtime/runlog.ts";
import { readRunHistoryHandler } from "../src/modules/runs/queries/read-run-history.handler.ts";
import {
  RunFlowsQueries,
  RunsModule,
  RunsQueries,
  SpokeEnding,
} from "../src/modules/runs/runs.platform.ts";
import { Home } from "../src/platform/home.ts";
import { DEFAULT_LIMITS, type EffectiveRepo, type PersonaRepo } from "../src/repo-config.ts";
import { TestTimeout } from "./effect-test.ts";
import { EARLIER_RUN, progressStore } from "./progress-fake.ts";

export const PULL = 7;
export const ISSUE = 3;

// The head the first push makes; each later push moves it.
export const HEAD = "abc1234def";

// What the arbiter rules and the prompts it was given, one per ruling: a
// ruling's list of changes and its follow-ups are read only by the ruling
// that uses them.
export type ArbiterFake = {
  ruling: "approve" | "revise" | "person";
  summary: string;
  changes: Array<string>;
  followUps: Array<{ readonly title: string; readonly body: string }>;
  prompts: Array<string>;
};

export const settings: RepoSettings = {
  name: "demo",
  slug: "dataquail/demo",
  // The repo's personas, by its committed config: the fake acts as the first.
  personas: ["chernabog-bot"],
  path: "/tmp/demo",
  baseBranch: "main",
  account: {
    name: "work",
    configDir: Option.none(),
    expectedEmail: Option.none(),
    oauthTokenEnv: Option.none<string>(),
    usageGate: "usage" as const,
  },
  agent: "claude",
  agentAccounts: {},
  launcher: HEADLESS,
  flowAgents: {},
  labels: DEFAULT_LABELS,
  install: Option.none(),
  localGate: [],
  humanOnly: [],
  humanOnlyPaths: [".github/**"],
  notes: [],
  board: Option.none(),
  reviewTrigger: Option.none(),
  limits: DEFAULT_LIMITS,
  env: {},
  // The recipes' prompts, which the implement and review steps render.
  configDir: fileURLToPath(new URL("../packages/recipes", import.meta.url)),
};

// A repo as one persona runs it, with nothing chosen of its own.
export const asPersona = (repoSettings: RepoSettings, persona: Persona): PersonaRepo => ({
  persona,
  settings: repoSettings,
  enabled: true,
  schedule: { own: Option.none(), repo: Option.none() },
  activeHours: Option.none(),
  flows: {},
  shared: {},
  chosen: [],
  own: {},
  teamFlows: {},
  announcePhases: false,
});

// A repo run as these personas: the implicit one, unless named.
export const repoAs = (
  repoSettings: RepoSettings,
  personas: Arr.NonEmptyReadonlyArray<Persona> = [Option.none()],
): EffectiveRepo => ({
  settings: repoSettings,
  personas: Arr.map(personas, (persona) => asPersona(repoSettings, persona)),
  eventTickMin: DEFAULT_EVENT_TICK_MIN,
  validityEvery: DEFAULT_VALIDITY_EVERY,
  leases: DEFAULT_LEASE_LIMITS,
});

export const repo = repoAs(settings);

export type Verdict = "approve" | "request-changes";

// A review's state on GitHub once it's submitted with its event.
const STATE_OF: Readonly<Record<ReviewEvent, string>> = {
  APPROVE: "APPROVED",
  REQUEST_CHANGES: "CHANGES_REQUESTED",
  COMMENT: "COMMENTED",
};

// CI on the head (the checks GitHub reports, or read from a verdict), CI on
// the base branch when a test sets it (otherwise it reads as the head's),
// readings of the base's CI that come first, one per read, the
// files the pull request changes, its mergeable_state on GitHub, whether
// GitHub refuses the merge, and the merges asked for.
export type MergeFake = {
  ci: CiState;
  baseCi: Option.Option<CiState>;
  baseCiReads: Array<CiState>;
  // Readings of the head's checks that come first, one per read, before ci.
  ciReads: Array<CiState>;
  checks: Option.Option<CiChecks>;
  files: Array<string>;
  state: string;
  refusal: Option.Option<string>;
  requests: Array<MergeRequest>;
  // What CI on the head reads once the branch is pushed, when a test sets it.
  afterPush: Option.Option<CiState>;
  // What GitHub says of the pushed head's mergeability, when a test sets it,
  // as "dirty" for a base that moved again. Otherwise a push leaves a
  // conflicting head clean, as resolve-conflicts' merge does.
  stateAfterPush: Option.Option<string>;
};

// The App a login acts as, by its slug: an App's bot is <slug>[bot].
const appOf = (login: string) => Option.fromNullishOr(/^(.+)\[bot\]$/.exec(login)?.[1]);

const PASSING: ReadonlyArray<string> = ["success", "neutral", "skipped"];

const checkStateOf = (run: CheckRun): CiCheck["state"] => {
  if (run.status !== "completed") {
    return "pending";
  }

  if (Option.exists(run.conclusion, (conclusion) => PASSING.includes(conclusion))) {
    return "passed";
  }

  return "failed";
};

// A check run's conclusion once an update completes it.
const concludedOf = (update: CheckRunUpdate): Option.Option<CheckRunConclusion> => {
  if (update.status === "completed") {
    return Option.some(update.conclusion);
  }

  return Option.none();
};

// The checks a verdict stands for, every one required: green is one passing
// check, red its failed checks, pending the checks it waits on.
const checksOf = (ci: CiState, headSha: string): CiChecks => {
  const required = (name: string, state: CiCheck["state"]): CiCheck => ({
    name,
    kind: "check-run",
    state,
    required: true,
    url: `https://github.com/dataquail/demo/runs/${name}`,
  });

  let checks = [required("test", "passed")];

  if (ci.state === "red") {
    checks = ci.failedChecks.map((name) => required(name, "failed"));
  }

  if (ci.state === "pending") {
    checks = ci.waitingOn.map((name) => required(name, "pending"));
  }

  return { headSha, checks, required: checks.map((check) => check.name), caveat: Option.none() };
};

// Whether a person closed the fake's issue, and closed or merged its pull request.
// Where an act is in the one order of every act on a fake (`acts`).
export type Sequenced = { readonly sequence: number };

export type ItemStates = { issue: "open" | "closed"; pull: PullRequest["state"] };

// The body of a request that unassigns people from an issue.
// A pull request opened through the REST API, as a draft is.
const Opening = Schema.Struct({
  head: Schema.String,
  base: Schema.String,
  body: Schema.String,
  draft: Schema.Boolean,
});

const Unassigning = Schema.Struct({ assignees: Schema.Array(Schema.String) });

// The body of a request that edits a comment.
const Editing = Schema.Struct({ body: Schema.String });

// The body of a request that moves a pull request onto another base.
const Retargeting = Schema.Struct({ base: Schema.String });

// One issue and its pull request, and what the steps did to them. Reviews
// answer `verdicts` in turn, the last one repeating.
export const makeFake = (
  verdicts: Verdict | ReadonlyArray<Verdict>,
  overrides: Partial<RepoSettings> = {},
) => {
  const queue = [verdicts].flat();

  const labels = new Map<number, Array<string>>([
    [PULL, [DEFAULT_LABELS.needsReview]],
    [ISSUE, [DEFAULT_LABELS.inProgress]],
  ]);

  const comments: Array<Comment> = [];

  // Every PATCH sent, such as one that closes a pull request or an issue.
  const patches: Array<{ readonly path: string; readonly body: Option.Option<Json> }> = [];
  // The last comment id given: ids only grow, as GitHub's do, so a comment a
  // test deletes leaves its id unused.
  let commentIds = 0;
  const reviews: Array<string> = [];

  // Who this run acts as, who the pull request asks to review it, and the reviews submitted on it.
  const people = {
    me: "chernabog-bot",
    requested: new Array<string>(),
    // Who is assigned to the issue, and to the pull request.
    assigned: new Array<string>(),
    pullAssigned: new Array<string>(),
  };

  const submitted: Array<SubmittedReview> = [];
  // The check runs made here (#790), oldest first, each as the App that made it.
  const checkRuns: Array<CheckRun> = [];

  // The newest run of each App check on a commit, as ciChecks reports it.
  const appChecksOn = (sha: string): ReadonlyArray<CiCheck> => {
    const newest = new Map<string, CheckRun>();

    for (const run of checkRuns) {
      if (run.headSha === sha) {
        newest.set(run.name, run);
      }
    }

    return [...newest.values()].map((run) => ({
      name: run.name,
      kind: "check-run",
      state: checkStateOf(run),
      required: false,
      url: Option.getOrElse(run.detailsUrl, () => ""),
      ...Option.match(run.app, { onNone: () => ({}), onSome: (app) => ({ app }) }),
    }));
  };

  // What a test runs as GitHub takes a review, before it's submitted: to see
  // what the store holds at that moment.
  const reviewing = { hooks: new Array<Effect.Effect<void>>() };

  // What each login did here, in order, as whoever `people.me` was then: for
  // a test that plays several personas on one fake in turn. The reviews it
  // submitted, with how many of their comments are on a line; the comments it
  // posted, and on what; each push, with the head it left; the reviews it asked for; the
  // merges it made; the labels it added; and each agent session it ran.
  // Each has its sequence: where it is in the one order of every act here,
  // which `next` hands out, so one that happened before another has a
  // smaller one whatever kind each is.
  const order = { last: 0 };

  const acts = {
    reviews: new Array<
      {
        readonly author: string;
        readonly state: string;
        readonly commitSha: string;
        readonly lineComments: number;
      } & Sequenced
    >(),
    comments: new Array<
      { readonly author: string; readonly on: number; readonly body: string } & Sequenced
    >(),
    pushes: new Array<{ readonly by: string; readonly head: string } & Sequenced>(),
    reviewRequests: new Array<
      { readonly by: string; readonly reviewers: ReadonlyArray<string> } & Sequenced
    >(),
    merges: new Array<{ readonly by: string; readonly pullRequest: number } & Sequenced>(),
    labelled: new Array<
      { readonly by: string; readonly number: number; readonly label: string } & Sequenced
    >(),
    sessions: new Array<{ readonly persona: string; readonly sessionId: string } & Sequenced>(),
    // The next act's sequence.
    next: () => {
      order.last += 1;

      return order.last;
    },
  };

  // The files each commit's tree holds, by its sha, as far as a test says:
  // a commit it says nothing of holds none.
  const trees = new Map<string, ReadonlyArray<TreeFile>>();
  // Each item's phase, as the binary's adapter would keep it: one store for
  // every trigger and run on this fake.
  const progress = progressStore();

  // The phase each item holds now, by item.
  const phases = progress.phases;
  // Each item's whole record now, by item.
  const records = progress.records;

  // Records `to` on `item`, as a run before this test's would have, or as
  // `by` when `when` names another writer: from whatever it holds now, at the
  // epoch unless `when` says when, with the data it gives, and the review the
  // record kept, unless the data names one, as Phases.record keeps it.
  // `data` with the review `item`'s record keeps, unless `data` names one.
  const keptReview = (item: string, data: Option.Option<{ readonly [key: string]: Json }>) => {
    const kept = Option.flatMap(
      Option.flatMap(Option.fromUndefinedOr(records().get(item)), (found) => found.data),
      (found) => Option.fromUndefinedOr(found.review),
    );

    if (Option.isNone(kept) || Option.exists(data, (given) => "review" in given)) {
      return data;
    }

    return Option.some({ ...Option.getOrElse(data, () => ({})), review: kept.value });
  };

  const recordPhase = (
    name: string,
    to: string,
    when: {
      readonly at?: DateTime.Utc;
      readonly data?: { readonly [key: string]: Json };
      readonly by?: string;
      readonly blobs?: ReadonlyArray<string>;
    } = {},
  ) => {
    progress.seed(
      name,
      Schema.decodeSync(Phase)(to),
      Schema.decodeSync(PhaseWriter)(when.by ?? EARLIER_RUN),
      {
        ...Option.match(Option.fromUndefinedOr(when.at), {
          onNone: () => ({}),
          onSome: (at) => ({ at }),
        }),
        ...Option.match(keptReview(name, Option.fromUndefinedOr(when.data)), {
          onNone: () => ({}),
          onSome: (data) => ({ data: Schema.decodeSync(PhaseData)(data) }),
        }),
        blobs: when.blobs ?? [],
      },
    );
  };

  // What an implement run's hand-off records of the session that wrote the
  // pull request: the issue's handed-off record, naming it (ADR 21, decision 7).
  const handedOff = (
    session: {
      readonly adapter: string;
      readonly sessionId: string;
      readonly issue: number;
      readonly branch: string;
      readonly withPerson?: boolean;
    },
    pullRequest = PULL,
  ) => {
    recordPhase(`issue-${session.issue}`, "handed-off", {
      data: { pullRequest, author: { ...session } },
    });
  };

  // Records a review of the pull request as review.round does, in its
  // record's data: approved or changes-asked by the verdict, unless `phase`
  // names another, with what the review saw and who gave it.
  const recordReview = (
    review: {
      readonly sha: string;
      readonly round: number;
      readonly verdict: "approve" | "request-changes";
      readonly reviewer?: string;
      readonly sessionId?: string;
      readonly adapter?: string;
      readonly arbiter?: boolean;
      readonly rulings?: number;
    },
    phase?: string,
  ) => {
    const byVerdict = { approve: "approved", "request-changes": "changes-asked" } as const;

    recordPhase(`pr-${PULL}`, phase ?? byVerdict[review.verdict], {
      data: { review: { reviewer: people.me, ...review } },
    });
  };

  const adapters: Array<Option.Option<string>> = [];
  const requests: Array<AgentRequest> = [];
  // The activity each agent call came from, as the Agent service sees it.
  const steps: Array<Option.Option<string>> = [];
  // The repo's own steps in .chernabog/stages/, by name, as their processes
  // would answer, and each run of one: its name and the input it was given.
  const stages = new Map<string, (input: Json) => Effect.Effect<Json, Skip | StepFailed>>();
  const stageRuns: Array<{ readonly name: string; readonly input: Json }> = [];
  const labelsOf = (number: number) => labels.get(number) ?? [];

  const merge: MergeFake = {
    ci: { state: "green" },
    baseCi: Option.none(),
    baseCiReads: [],
    ciReads: [],
    checks: Option.none(),
    files: ["src/a.ts"],
    state: "clean",
    refusal: Option.none(),
    requests: [],
    afterPush: Option.none(),
    stateAfterPush: Option.none(),
  };

  // The pushed head, pushes so far, whether the pull request is open, the
  // commits the agent made since the last push, what the remote says to a push,
  // and the changes the agent left in the worktree, as `git status --porcelain` lists them.
  const git = {
    head: HEAD,
    pushes: 0,
    opened: false,
    commits: 0,
    rejects: Option.none<PushRejected>(),
    uncommitted: new Array<string>(),
    // Whether the branch has nothing past its base, whatever was committed, as
    // when a person reset their commits away before open-pr.
    nothingAhead: false,
    // Every git command run, its arguments joined by spaces; what a test has
    // git say to one, and the ones git refuses, by the same spelling.
    ran: new Array<string>(),
    says: new Map<string, string>(),
    refuses: new Set<string>(),
    // Commands whose next run makes a commit, as a merge that brings
    // something in does, by the same spelling.
    makes: new Set<string>(),
  };

  // The worktree's head: the pushed one, or a commit of the agent's on top.
  const localHead = () => {
    if (git.commits > 0) {
      return `local${git.commits}000000`;
    }

    return git.head;
  };

  // How the author answers a review it is asked to consider, how it answers a
  // merge conflict, and whether the person closes a session with them before it answers.
  // `asks` are worktrees whose next implement session answers with questions.
  // `assumes` are worktrees whose next implement session finishes on the assumptions it names.
  // `leaves` is what an implement session, or a person's, leaves in the worktree, as `git status
  // --porcelain` lists it, instead of committing it. `meanwhile` is what
  // happens elsewhere while the next implement session in a worktree runs, by
  // worktree, as a person or GitHub acting while an epic's lane works.
  const author = {
    consider: "address",
    resolve: "resolved",
    // What a resolving agent that says "superseded" names on the base, and
    // whether it says the base resolved the issue; how the redo session ends.
    by: "#768",
    resolvesIssue: false,
    redo: "redone",
    closes: false,
    asks: new Array<string>(),
    assumes: new Map<string, string>(),
    leaves: new Array<string>(),
    meanwhile: new Map<string, () => void>(),
  };

  // Whether the agent works on and on, as one an hour into a step does, until interrupted.
  // Whether an agent session never ends, and what happens in the world while
  // the next one runs: each is called once, as a session starts, so a test
  // can change GitHub in the middle of a phase.
  const agent = { hangs: false, during: new Array<() => void>() };
  // The issue's Status on the repo's board, once a step moved it.
  const board = { status: Option.none<string>() };
  // Whether the issue's branch exists already, as an earlier run left it.
  const existing = { branch: false };

  // The remote's branches: each one's head, the base's unless `heads` names
  // another, and those deleted from it.
  const remote = { heads: new Map<string, string>(), gone: new Set<string>() };

  // The branch the pull request is based on: the repo's base branch, or the
  // layer below's for a stacked one, whose files a diff against the repo's
  // base branch takes in too.
  const stack = { base: "main", below: new Array<string>() };

  // What the steps based their work on: the sha each branch was created from,
  // the base each pull request targets, the base each push was checked
  // against, and the base each claim branch was compared with.
  const based = {
    createdFrom: new Array<string>(),
    targets: new Array<string>(),
    checkedAgainst: new Array<string>(),
    compared: new Array<string>(),
  };

  // Whether a person closed the issue or closed (or merged) the pull request.
  const states: ItemStates = {
    issue: "open",
    pull: "open",
  };

  // Refs other than branches, such as claims, by full name, and the commits made through the API.
  const refs = new Map<string, string>();
  const commits = new Map<string, string>();
  let reviewed = 0;

  // The issues a step made, and the sub-issue and blocked-by links between
  // them and the queued issue. `plans` are the agent's answers to a plan
  // step, in turn, the last one repeating.
  const graph = {
    made: new Map<number, LinkedIssue>(),
    subIssues: new Map<number, Array<number>>(),
    blockedBy: new Map<number, Array<number>>(),
    next: 100,
  };

  // Pull requests by head branch, apart from the one pull request, such as
  // those of an epic's other tasks.
  const branchPulls = new Map<string, PullRequest>();

  // Pull requests closed lately other than the one pull request, as GitHub's
  // REST API lists them, such as a layer below that merged.
  const closed: Array<{ readonly number: number; readonly [field: string]: Json }> = [];

  // The pull request as its author opened it: its branch, who opened it, and
  // whether it is a draft. And the open pull requests GitHub says close the
  // issue, as its GraphQL API answers closedByPullRequestsReferences.
  const authored = { headRef: `auto/issue-${ISSUE}`, author: "chernabog-bot", draft: false };
  const closing: Array<Json> = [];

  // The pull request once it merged: when, its merge commit and that commit's
  // first parent. CI on a commit by its sha, the shas CI was read for, and
  // the log tail of a failed run by its link.
  const merged = {
    at: DateTime.formatIso(DateTime.nowUnsafe()),
    sha: "merge5678",
    parent: "parent1234",
  };

  // The pull request, once it merged, as GitHub's REST API gives it.
  const mergedJson = () => ({
    number: PULL,
    title: "feat: a change",
    html_url: `https://github.com/dataquail/demo/pull/${PULL}`,
    body: "",
    user: { login: authored.author },
    merged_at: merged.at,
    merge_commit_sha: merged.sha,
    base: { ref: stack.base },
    head: { ref: authored.headRef },
  });

  const commitCi = new Map<string, CiReport>();
  const ciReads: Array<string> = [];
  const logTails = new Map<string, string>();
  // The issue's body, such as a follow-up's marker.
  const issueText = { body: "" };
  // The pull request's body, which a step may edit.
  const pullText = { body: "" };

  // What a re-check answers of each finding.
  const rechecked = {
    findings: [{ finding: "Mention the change", remediated: true, blocking: true }],
  };

  // What the arbiter rules, and the prompts it was given, one per ruling.
  const arbiter: ArbiterFake = {
    ruling: "approve",
    summary: "What is left isn't worth another round.",
    changes: ["Rename the helper"],
    followUps: [],
    prompts: [],
  };

  const plans: Array<Json> = [];
  // The worktrees and checkouts a step removed, by name.
  const removed: Array<string> = [];

  // Each issue's and pull request's events, as GitHub lists them oldest
  // first, a page of 100 at a time; each login's permission on the repo
  // ("read" for any other); the numbers whose events GitHub fails to list;
  // and the issues GitHub knows no more, deleted or moved away.
  const timeline = {
    events: new Map<number, ReadonlyArray<Json>>(),
    permissions: new Map<string, string>(),
    failing: new Set<number>(),
    gone: new Set<number>(),
  };

  // GitHub lists a label added or removed through the API as an event of
  // the persona's.
  const labelEvent = (number: number, event: string, label: string) => {
    timeline.events.set(number, [
      ...(timeline.events.get(number) ?? []),
      { event, label: { name: label }, actor: { login: people.me } },
    ]);
  };

  const EVENTS = new RegExp(
    `^/repos/${settings.slug}/issues/(\\d+)/events\\?per_page=100&page=(\\d+)$`,
  );

  const PERMISSION = new RegExp(`^/repos/${settings.slug}/collaborators/([^/]+)/permission$`);

  // GitHub's open issues and pull requests, a page at a time.
  const OPEN_ITEMS = new RegExp(
    `^/repos/${settings.slug}/issues\\?state=open&per_page=\\d+&page=(\\d+)$`,
  );

  let planned = 0;

  // What this machine knows of the run that owns the pull request: nothing, unless a test says.
  let knownRun = Option.none<boolean>();

  const knowRun = (active: boolean) => {
    knownRun = Option.some(active);
  };

  const setLabels = (number: number, names: Array<string>) => {
    labels.set(number, names);
  };

  const comment = (body: string, by = "chernabog-bot") => {
    commentIds += 1;

    comments.push({
      id: commentIds,
      author: by,
      body,
      createdAt: "2026-10-20T00:00:00Z",
      trusted: true,
    });
  };

  const nextVerdict = () => {
    reviewed += 1;

    return queue[Math.min(reviewed, queue.length) - 1] ?? "approve";
  };

  // Another branch's pull request, by its number.
  const branchPullNumbered = (number: number) =>
    Arr.findFirst([...branchPulls.values()], (found) => found.number === number);

  // Another branch's pull request, by its REST path.
  const branchPullAt = (path: string) =>
    Option.flatMap(
      Option.fromNullishOr(path.match(/^\/repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/)),
      (matched) => branchPullNumbered(Number(matched[1])),
    );

  // A POST: the pull requests closing the issue, as GraphQL answers, or the
  // queued issue's pull request, opened through the REST API, as a draft is.
  const post = (path: string, body: Option.Option<Json>): Json => {
    if (path === "/graphql") {
      return {
        data: {
          repository: { issue: { closedByPullRequestsReferences: { nodes: [...closing] } } },
        },
      };
    }

    if (path !== `/repos/${settings.slug}/pulls`) {
      return {};
    }

    for (const opening of Option.toArray(
      Option.flatMap(body, (sent) => Schema.decodeUnknownOption(Opening)(sent)),
    )) {
      based.targets.push(opening.base);
      git.opened = opening.head === `auto/issue-${ISSUE}`;
      // Opened by whoever this run acts as, as GitHub records it.
      authored.author = people.me;
      authored.draft = opening.draft;
      pullText.body = opening.body;
    }

    return { number: PULL, html_url: `https://github.com/dataquail/demo/pull/${PULL}` };
  };

  // An edit of a comment, by its id, of the pull request's body, or of
  // another branch's pull request's base.
  const edit = (path: string, body: Option.Option<Json>): Json => {
    patches.push({ path, body });
    const editing = Option.flatMap(body, Schema.decodeUnknownOption(Editing));
    const commentId = path.match(/^\/repos\/[^/]+\/[^/]+\/issues\/comments\/(\d+)$/);

    for (const edited of Option.toArray(editing)) {
      const index = comments.findIndex((found) => found.id === Number(commentId?.[1]));

      if (index >= 0) {
        comments[index] = { ...comments[index], body: edited.body };
      }

      if (path === `/repos/${settings.slug}/pulls/${PULL}`) {
        pullText.body = edited.body;
      }
    }

    // Another branch's pull request moved onto another base, as an epic's layer is.
    const retargeting = Option.flatMap(body, Schema.decodeUnknownOption(Retargeting));

    for (const [found, moved] of Option.toArray(Option.all([branchPullAt(path), retargeting]))) {
      branchPulls.set(found.headRef, { ...found, baseRef: moved.base });
    }

    return {};
  };

  // What the agent answers resolve-conflicts: a redone change or a resolved
  // merge is a commit.
  const conflictAnswer = (schema: string): Option.Option<Json> => {
    if (schema.includes('"redone"')) {
      if (author.redo === "redone") {
        git.commits += 1;
      }

      return Option.some({ status: author.redo, summary: "Redid the change on the base." });
    }

    if (schema.includes('"resolved"')) {
      if (author.resolve === "resolved") {
        git.commits += 1;
      }

      return Option.some({
        status: author.resolve,
        summary: "Kept both sides of README.md.",
        by: author.by,
        resolvesIssue: author.resolvesIssue,
      });
    }

    return Option.none();
  };

  // What the agent answers, by the shape the step asked for.
  const answerFor = (request: AgentRequest): Json => {
    const schema = Option.match(request.outputSchema, { onNone: () => "", onSome: printJson });

    if (schema.includes('"ruling"')) {
      arbiter.prompts.push(request.prompt);

      return {
        ruling: arbiter.ruling,
        summary: arbiter.summary,
        changes: [...arbiter.changes],
        followUps: [...arbiter.followUps],
      };
    }

    if (schema.includes("blockedBy")) {
      planned += 1;

      return plans[Math.min(planned, plans.length) - 1] ?? {};
    }

    if (schema.includes("remediated")) {
      return {
        verdict: nextVerdict(),
        summary: "Both fixed.",
        comments: [],
        findings: rechecked.findings,
      };
    }

    const conflict = conflictAnswer(schema);

    if (Option.isSome(conflict)) {
      return conflict.value;
    }

    if (schema.includes("decline")) {
      return { status: author.consider, reasons: "The review is right." };
    }

    if (schema.includes("needs-clarification")) {
      for (const happening of Option.toArray(
        Option.fromUndefinedOr(author.meanwhile.get(request.cwd)),
      )) {
        author.meanwhile.delete(request.cwd);
        happening();
      }

      const asking = author.asks.indexOf(request.cwd);

      if (asking >= 0) {
        author.asks.splice(asking, 1);

        return { status: "needs-clarification", summary: "Which way?", title: "", body: "" };
      }

      if (author.leaves.length > 0) {
        git.uncommitted = [...author.leaves];
      } else {
        git.commits += 1;
      }

      const assumed = Option.fromUndefinedOr(author.assumes.get(request.cwd));
      author.assumes.delete(request.cwd);

      return {
        status: "done",
        summary: "Mentioned the change.",
        title: "feat: a change",
        body: "The change.",
        assumptions: Option.getOrElse(assumed, () => ""),
      };
    }

    // The hybrid path's open-pr, once the person and the agent are done.
    if (schema.includes('"title"')) {
      if (author.leaves.length > 0) {
        git.uncommitted = [...author.leaves];
      } else {
        git.commits += 1;
      }

      return {
        title: "feat: worked out together",
        body: "Built with a person.",
        summary: "Done with a person.",
      };
    }

    return {
      verdict: nextVerdict(),
      summary: "Reviewed.",
      comments: [{ path: "README.md", line: 1, body: "Mention the change." }],
    };
  };

  const pull = (): PullRequest => ({
    number: PULL,
    title: "feat: a change",
    body: pullText.body,
    url: `https://github.com/dataquail/demo/pull/${PULL}`,
    state: states.pull,
    headRef: authored.headRef,
    headSha: git.head,
    baseRef: stack.base,
    labels: labelsOf(PULL),
    author: authored.author,
    assignees: [...people.pullAssigned],
    requestedReviewers: [...people.requested],
  });

  const issue = (): Issue => ({
    number: ISSUE,
    title: "A queued issue",
    body: issueText.body,
    url: `https://github.com/dataquail/demo/issues/${ISSUE}`,
    createdAt: "2026-10-20T00:00:00Z",
    labels: labelsOf(ISSUE),
    assignees: [],
    state: states.issue,
  });

  const known = (number: number): Option.Option<LinkedIssue> =>
    Option.orElse(Option.fromUndefinedOr(graph.made.get(number)), () =>
      Option.liftPredicate({ ...issue(), state: states.issue }, () => number === ISSUE),
    );

  const linkedTo = (links: Map<number, Array<number>>, number: number) =>
    (links.get(number) ?? []).flatMap((linked) =>
      Option.toArray(
        Option.map(known(linked), (found) => ({ ...found, labels: labelsOf(linked) })),
      ),
    );

  const link = (links: Map<number, Array<number>>, from: number, to: number) => {
    const linked = links.get(from) ?? [];

    if (!linked.includes(to)) {
      links.set(from, [...linked, to]);
    }
  };

  const allIssues = () => [
    issue(),
    ...[...graph.made.values()].map((made) => ({ ...made, labels: labelsOf(made.number) })),
  ];

  const services = Layer.mergeAll(
    Layer.succeed(Repo, Repo.of({ ...settings, ...overrides })),
    Layer.mock(GitHub)({
      queuedIssuesLabelled: (label) =>
        Effect.sync(() =>
          [issue()].filter((queued) => queued.state === "open" && queued.labels.includes(label)),
        ),
      issue: (number) =>
        Effect.suspend(() => {
          if (timeline.gone.has(number)) {
            return Effect.fail(new NotFound({ what: `issue #${number}` }));
          }

          return Effect.succeed(
            Option.getOrElse(
              Option.map(Option.fromUndefinedOr(graph.made.get(number)), (made) => ({
                ...made,
                labels: labelsOf(number),
              })),
              issue,
            ),
          );
        }),
      issuesLabelled: (label) =>
        Effect.sync(() => allIssues().filter((found) => found.labels.includes(label))),
      createIssue: (created) =>
        Effect.sync(() => {
          const number = graph.next;
          graph.next += 1;

          const made: LinkedIssue = {
            number,
            title: created.title,
            body: created.body,
            url: `https://github.com/dataquail/demo/issues/${number}`,
            createdAt: "2026-10-21T00:00:00Z",
            labels: [],
            assignees: [],
            state: "open",
          };

          graph.made.set(number, made);
          labels.set(number, [...created.labels]);

          return made;
        }),
      subIssues: (parent) => Effect.sync(() => linkedTo(graph.subIssues, parent)),
      addSubIssue: (parent, child) =>
        Effect.sync(() => {
          link(graph.subIssues, parent, child);
        }),
      blockedBy: (number) => Effect.sync(() => linkedTo(graph.blockedBy, number)),
      addBlockedBy: (number, blocker) =>
        Effect.sync(() => {
          link(graph.blockedBy, number, blocker);
        }),
      removeBlockedBy: (number, blocker) =>
        Effect.sync(() => {
          graph.blockedBy.set(
            number,
            (graph.blockedBy.get(number) ?? []).filter((linked) => linked !== blocker),
          );
        }),
      trustedComments: () => Effect.sync(() => comments.filter((found) => found.trusted)),
      branchSha: (name) =>
        Effect.sync(() =>
          Option.liftPredicate(remote.heads.get(name) ?? "base1234", () => !remote.gone.has(name)),
        ),
      createBranch: (_, sha) =>
        Effect.sync((): "created" | "already-exists" => {
          if (existing.branch) {
            return "already-exists";
          }

          based.createdFrom.push(sha);

          return "created";
        }),
      deleteBranch: () => Effect.void,
      createCommit: (commit) =>
        Effect.sync(() => {
          const sha = `commit${commits.size + 1}`;
          commits.set(sha, commit.message);

          return sha;
        }),
      createRef: (ref, sha) =>
        Effect.sync((): "created" | "already-exists" => {
          if (refs.has(ref)) {
            return "already-exists";
          }

          refs.set(ref, sha);

          return "created";
        }),
      ref: (ref) =>
        Effect.sync(() =>
          Option.map(Option.fromUndefinedOr(refs.get(ref)), (sha) => ({
            sha,
            message: commits.get(sha) ?? "",
          })),
        ),
      deleteRef: (ref) =>
        Effect.sync(() => {
          refs.delete(ref);
        }),
      updateRef: (ref, sha) =>
        Effect.sync(() => {
          refs.set(ref, sha);
        }),
      assignSelf: (number) =>
        Effect.sync(() => {
          if (number === PULL) {
            people.pullAssigned = [
              ...people.pullAssigned.filter((login) => login !== people.me),
              people.me,
            ];

            return;
          }

          people.assigned = [...people.assigned.filter((login) => login !== people.me), people.me];
        }),
      moveToStatus: (_, status) =>
        Effect.sync(() => {
          board.status = Option.some(status);
        }),
      pullRequestForBranch: (branch) =>
        Effect.sync(() =>
          Option.orElse(Option.fromUndefinedOr(branchPulls.get(branch)), () =>
            Option.filter(Option.some(pull()), () => git.opened),
          ),
        ),
      // The queued issue's pull request, or one of its own for another
      // issue's branch, such as an epic's task.
      openPullRequest: (request) =>
        Effect.sync(() => {
          based.targets.push(request.base);

          if (request.head !== `auto/issue-${ISSUE}`) {
            const number = 200 + branchPulls.size;

            const opened: PullRequest = {
              ...pull(),
              number,
              title: request.title,
              body: request.body,
              url: `https://github.com/dataquail/demo/pull/${number}`,
              state: "open",
              headRef: request.head,
              headSha: `head${number}`,
              baseRef: request.base,
              labels: [],
              requestedReviewers: [],
            };

            branchPulls.set(request.head, opened);

            return opened;
          }

          git.opened = true;
          authored.author = people.me;
          pullText.body = request.body;

          return pull();
        }),
      pullRequestsLabelled: (label) =>
        Effect.sync(() => [pull()].filter((open) => open.labels.includes(label))),
      openPullRequests: Effect.sync(() => [pull()].filter((open) => open.state === "open")),
      login: Effect.sync(() => people.me),
      reviews: () => Effect.sync(() => [...submitted]),
      requestReviewers: (_, logins) =>
        Effect.sync(() => {
          acts.reviewRequests.push({
            by: people.me,
            reviewers: [...logins],
            sequence: acts.next(),
          });
          people.requested = [
            ...people.requested.filter((login) => !logins.includes(login)),
            ...logins,
          ];
        }),
      closedPullRequestsLabelled: () => Effect.succeed([]),
      // Another branch's pull request carries its labels as they are now, as GitHub's does.
      pullRequest: (number) =>
        Effect.sync(() =>
          Option.getOrElse(
            Option.map(
              Option.fromUndefinedOr(
                [...branchPulls.values()].find((found) => found.number === number),
              ),
              (found) => ({ ...found, labels: labelsOf(found.number) }),
            ),
            pull,
          ),
        ),
      ciState: () => Effect.sync(() => merge.ci),
      ciChecks: () =>
        Effect.sync(() => {
          const read = Option.getOrElse(merge.checks, () =>
            checksOf(merge.ciReads.shift() ?? merge.ci, git.head),
          );

          return { ...read, checks: [...read.checks, ...appChecksOn(read.headSha)] };
        }),
      // A commit's CI is its own when a test sets it; otherwise it and a
      // branch's read as the pull request's, with no links to failed runs.
      commitCiState: (sha) =>
        Effect.sync(() => {
          ciReads.push(sha);

          return commitCi.get(sha) ?? { ...merge.ci, failedRuns: [] };
        }),
      branchCiState: () =>
        Effect.sync(() => ({
          ...Option.getOrElse(
            Option.orElse(Option.fromUndefinedOr(merge.baseCiReads.shift()), () => merge.baseCi),
            () => merge.ci,
          ),
          failedRuns: [],
        })),
      ciFailureDetails: (run) =>
        Effect.sync(() => ({
          url: run.url,
          logTail: Option.fromUndefinedOr(logTails.get(run.url)),
        })),
      checkRuns: (sha, options = {}) =>
        Effect.sync(() =>
          checkRuns
            .filter(
              (run) =>
                run.headSha === sha &&
                Option.match(Option.fromUndefinedOr(options.name), {
                  onNone: () => true,
                  onSome: (name) => run.name === name,
                }),
            )
            .toReversed(),
        ),
      // Only an App can make a check run, as GitHub refuses any other token.
      createCheckRun: (check) =>
        Effect.suspend(() =>
          Option.match(appOf(people.me), {
            onNone: () =>
              Effect.fail(
                new GitHubError({
                  message: "403: You must authenticate via a GitHub App to create a check run",
                }),
              ),
            onSome: (app) =>
              Effect.sync(() => {
                const run: CheckRun = {
                  id: checkRuns.length + 1,
                  name: check.name,
                  headSha: check.headSha,
                  status: check.status,
                  conclusion: Option.none(),
                  app: Option.some(app),
                  detailsUrl: Option.fromUndefinedOr(check.detailsUrl),
                };

                checkRuns.push(run);

                return run;
              }),
          }),
        ),
      // Only the App that made a check run can change it.
      updateCheckRun: (id, update) =>
        Effect.suspend(() => {
          const index = checkRuns.findIndex(
            (run) =>
              run.id === id &&
              Option.exists(appOf(people.me), (app) => Option.contains(run.app, app)),
          );

          return Option.match(Option.fromUndefinedOr(checkRuns[index]), {
            onNone: () =>
              Effect.fail(new GitHubError({ message: `403: check run ${id} isn't this App's` })),
            onSome: (found) =>
              Effect.sync(() => {
                const updated: CheckRun = {
                  ...found,
                  status: update.status,
                  conclusion: concludedOf(update),
                  detailsUrl: Option.orElse(
                    Option.fromUndefinedOr(update.detailsUrl),
                    () => found.detailsUrl,
                  ),
                };

                checkRuns[index] = updated;

                return updated;
              }),
          });
        }),
      pullRequestFiles: () => Effect.sync(() => merge.files),
      treeFiles: (sha, directory) =>
        Effect.sync(() =>
          (trees.get(sha) ?? []).filter((file) => file.path.startsWith(`${directory}/`)),
        ),
      merge: (pullRequest, request) =>
        Effect.suspend(() => {
          merge.requests.push(request);

          return Option.match(merge.refusal, {
            onNone: () => {
              // Another branch's pull request merges, and closes the issue its branch is for.
              for (const found of Option.toArray(branchPullNumbered(pullRequest))) {
                branchPulls.set(found.headRef, { ...found, state: "merged" });

                for (const closes of Option.toArray(
                  Option.flatMap(
                    Option.fromNullishOr(found.headRef.match(/issue-(\d+)$/)),
                    (matched) => Option.fromUndefinedOr(graph.made.get(Number(matched[1]))),
                  ),
                )) {
                  graph.made.set(closes.number, { ...closes, state: "closed" });
                }
              }

              acts.merges.push({ by: people.me, pullRequest, sequence: acts.next() });

              // The one pull request merges too, and closes the issue it was opened for.
              if (pullRequest === PULL) {
                states.pull = "merged";

                if (authored.headRef === `auto/issue-${ISSUE}`) {
                  states.issue = "closed";
                }
              }

              return Effect.succeed({ sha: "merged9876" });
            },
            onSome: (reason) => Effect.fail(new MergeRefused({ pullRequest, reason })),
          });
        }),
      // Only the pull request itself, as GitHub's REST API answers it.
      request: (method, path, body) =>
        Effect.suspend(() => {
          const listed = Option.fromNullOr(EVENTS.exec(path));

          if (method === "GET" && Option.isSome(listed)) {
            const number = Number(listed.value[1]);
            const page = Number(listed.value[2]);

            if (timeline.failing.has(number)) {
              return Effect.fail(new GitHubError({ message: `events of #${number}: 502` }));
            }

            const all = timeline.events.get(number) ?? [];

            return Effect.succeed<Json>(all.slice((page - 1) * 100, page * 100));
          }

          const open = Option.fromNullOr(OPEN_ITEMS.exec(path));

          // The queued issue, the issues a plan made, and the pull request,
          // as REST lists them: a pull request names itself.
          if (method === "GET" && Option.isSome(open)) {
            if (open.value[1] !== "1") {
              return Effect.succeed<Json>([]);
            }

            const named = (number: number) => labelsOf(number).map((name) => ({ name }));

            return Effect.succeed<Json>([
              ...allIssues()
                .filter((found) => found.state === "open")
                .map((found) => ({ number: found.number, labels: named(found.number) })),
              ...Option.toArray(
                Option.liftPredicate(
                  { number: PULL, labels: named(PULL), pull_request: {} },
                  () => states.pull === "open",
                ),
              ),
            ]);
          }

          const permission = Option.fromNullOr(PERMISSION.exec(path));

          if (method === "GET" && Option.isSome(permission)) {
            return Effect.succeed<Json>({
              permission:
                timeline.permissions.get(decodeURIComponent(String(permission.value[1]))) ?? "read",
            });
          }

          return Effect.sync((): Json => {
            if (
              method === "DELETE" &&
              path === `/repos/${settings.slug}/issues/${ISSUE}/assignees`
            ) {
              const leaving = Option.match(body, {
                onNone: (): ReadonlyArray<string> => [],
                onSome: (sent) =>
                  Option.match(Schema.decodeUnknownOption(Unassigning)(sent), {
                    onNone: (): ReadonlyArray<string> => [],
                    onSome: (unassigning) => unassigning.assignees,
                  }),
              });

              people.assigned = people.assigned.filter((login) => !leaving.includes(login));

              return {};
            }

            if (method === "PATCH") {
              return edit(path, body);
            }

            // How far the claim branch is ahead of its base: the agent's commits, pushed or not.
            if (method === "GET" && path.startsWith(`/repos/${settings.slug}/compare/`)) {
              const [compared = ""] = path
                .slice(`/repos/${settings.slug}/compare/`.length)
                .split("...");

              based.compared.push(decodeURIComponent(compared));

              return { ahead_by: git.pushes + git.commits };
            }

            if (method === "GET" && path === `/repos/${settings.slug}/pulls/${PULL}`) {
              return {
                number: PULL,
                mergeable_state: merge.state,
                draft: authored.draft,
                // GitHub says a merged pull request is closed too.
                state: { open: "open", closed: "closed", merged: "closed" }[states.pull],
                ...Option.match(
                  Option.liftPredicate(states.pull, (state) => state === "merged"),
                  {
                    onNone: () => ({}),
                    onSome: () => mergedJson(),
                  },
                ),
              };
            }

            const closedOne = Option.fromUndefinedOr(
              closed.find((other) => path === `/repos/${settings.slug}/pulls/${other.number}`),
            );

            if (method === "GET" && Option.isSome(closedOne)) {
              return closedOne.value;
            }

            // The pull requests closed lately: those a test closed, and the one
            // pull request, once it merged.
            if (method === "GET" && path.startsWith(`/repos/${settings.slug}/pulls?state=closed`)) {
              if (states.pull !== "merged") {
                return [...closed];
              }

              return [...closed, mergedJson()];
            }

            if (method === "GET" && path === `/repos/${settings.slug}/commits/${merged.sha}`) {
              return { sha: merged.sha, parents: [{ sha: merged.parent }] };
            }

            if (method === "POST") {
              return post(path, body);
            }

            // The issues this login opened, newest first.
            if (method === "GET" && path.startsWith(`/repos/${settings.slug}/issues?`)) {
              return [...graph.made.values()]
                .toReversed()
                .map((made) => ({ number: made.number, body: made.body }));
            }

            return {};
          });
        }),
      comments: () => Effect.sync(() => [...comments]),
      reviewComments: () => Effect.succeed([]),
      comment: (on, body) =>
        Effect.sync(() => {
          comment(body);
          acts.comments.push({ author: people.me, on, body, sequence: acts.next() });
        }),
      // As on GitHub, a review drops its author from the requested reviewers.
      review: (_, review) =>
        Effect.gen(function* () {
          for (const hook of reviewing.hooks) {
            yield* hook;
          }

          reviews.push(review.body);
          acts.reviews.push({
            author: people.me,
            state: STATE_OF[review.event ?? "COMMENT"],
            commitSha: review.commitSha,
            lineComments: review.comments.length,
            sequence: acts.next(),
          });
          submitted.push({
            author: people.me,
            state: STATE_OF[review.event ?? "COMMENT"],
            commitSha: review.commitSha,
          });
          people.requested = people.requested.filter((login) => login !== people.me);
        }),
      // Each change GitHub lists in the item's events, as this persona's.
      addLabel: (number, label) =>
        Effect.sync(() => {
          acts.labelled.push({ by: people.me, number, label, sequence: acts.next() });
          labels.set(number, [...labelsOf(number).filter((name) => name !== label), label]);
          labelEvent(number, "labeled", label);
        }),
      removeLabel: (number, label) =>
        Effect.sync(() => {
          labels.set(
            number,
            labelsOf(number).filter((name) => name !== label),
          );
          labelEvent(number, "unlabeled", label);
        }),
    }),
    Layer.mock(Git)({
      // `git status`, and any other git command, such as cleaning up's: it has nothing else to say.
      run: (args) =>
        Effect.suspend(() => {
          const command = args.join(" ");
          git.ran.push(command);

          if (git.makes.delete(command)) {
            git.commits += 1;
          }

          if (git.refuses.has(command)) {
            return Effect.fail(new GitError({ message: `git ${command} failed` }));
          }

          if (args[0] === "status") {
            return Effect.succeed(git.uncommitted.join("\n"));
          }

          return Effect.succeed(git.says.get(command) ?? "");
        }),
      commitsAhead: (_, base) =>
        Effect.sync(() => {
          based.checkedAgainst.push(base);

          // Nothing, once the author left its work in the worktree on a branch it never pushed.
          if (git.nothingAhead || (git.pushes + git.commits === 0 && git.uncommitted.length > 0)) {
            return 0;
          }

          return 1;
        }),
      pull: () => Effect.void,
      headSha: () => Effect.sync(localHead),
      changedFiles: (_, base) =>
        Effect.sync(() => {
          based.checkedAgainst.push(base);

          if (base === stack.base) {
            return merge.files;
          }

          return [...stack.below, ...merge.files];
        }),
      push: () =>
        Effect.suspend(() => {
          if (Option.isSome(git.rejects)) {
            return Effect.fail(git.rejects.value);
          }

          git.pushes += 1;
          git.commits = 0;

          if (git.pushes > 1) {
            git.head = `fix${git.pushes}0000000`;
          }

          acts.pushes.push({ by: people.me, head: git.head, sequence: acts.next() });

          // A push starts CI on the new head, as a test that sets it says.
          for (const started of Option.toArray(merge.afterPush)) {
            merge.ci = started;
          }

          // The pushed head no longer conflicts, as resolve-conflicts' merge
          // leaves it, unless a test says the base moved again.
          if (merge.state === "dirty") {
            merge.state = "clean";
          }

          for (const state of Option.toArray(merge.stateAfterPush)) {
            merge.state = state;
          }

          return Effect.void;
        }),
    }),
    Layer.mock(Worktree)({
      pathFor: (branch) => `/tmp/demo-worktrees/${branch}`,
      ensure: (branch) => Effect.succeed(`/tmp/demo-worktrees/${branch}`),
      checkout: (name) => Effect.succeed(`/tmp/demo-worktrees/${name}`),
      remove: (name) =>
        Effect.sync(() => {
          removed.push(name);
        }),
    }),
    Layer.mock(Usage)({}),
    Layer.mock(Agent)({
      adapters: [],
      run: (request) =>
        Effect.gen(function* () {
          steps.push(yield* CurrentActivity);
          adapters.push(request.adapter);
          requests.push(request);
          acts.sessions.push({
            persona: people.me,
            sessionId: request.sessionId,
            sequence: acts.next(),
          });

          for (const happens of agent.during.splice(0)) {
            happens();
          }

          if (agent.hangs) {
            return yield* Effect.never;
          }

          if (author.closes && request.withPerson === true) {
            return yield* new AgentError({
              message: "claude: the person closed the session before it finished",
            });
          }

          return {
            sessionId: request.sessionId,
            output: answerFor(request),
            costUsd: Option.none<number>(),
          };
        }),
    }),
    Layer.succeed(
      StepRunner,
      StepRunner.of({
        run: (name, input) =>
          Effect.suspend(() => {
            stageRuns.push({ name, input });

            return Option.match(Option.fromUndefinedOr(stages.get(name)), {
              onNone: () => Effect.fail(new StepFailed({ step: name, message: "no such stage" })),
              onSome: (run) => run(input),
            });
          }),
      }),
    ),
    Layer.succeed(ReviewerSeat, ReviewerSeat.of({ login: Effect.sync(() => people.me) })),
    Layer.succeed(Progress, progress.service),
    Layer.succeed(Runs, Runs.of({ isActive: () => Effect.sync(() => knownRun) })),
  );

  return {
    services,
    git,
    arbiter,
    author,
    agent,
    existing,
    remote,
    stack,
    based,
    states,
    refs,
    commits,
    merge,
    requests,
    steps,
    stages,
    stageRuns,
    knowRun,
    labelsOf,
    setLabels,
    comments,
    patches,
    reviews,
    adapters,
    comment,
    people,
    submitted,
    checkRuns,
    reviewing,
    acts,
    trees,
    phases,
    records,
    recordPhase,
    handedOff,
    recordReview,
    graph,
    branchPulls,
    closed,
    merged,
    commitCi,
    ciReads,
    logTails,
    issueText,
    pullText,
    rechecked,
    authored,
    closing,
    plans,
    removed,
    board,
    timeline,
  };
};

export type Fake = ReturnType<typeof makeFake>;

// makeFake, for a harness of its own: scenarios a test file shares.
export const repoFake = makeFake;

export const item = (key: string, data: Json = {}): WorkItem => ({ key, data });

// A run as the engine reports it, and the stores a test may read it back from.
export type EngineRun = RunView | ActiveRun;

// The runs' stores and logs in a home's state.db, the bus their commands
// dispatch on, the unit of work they declare, and the engine journalling
// there: what a test that drives the runs' handlers itself reads and writes.
export const StateAt = (home: string, engine: EngineOptions = {}) =>
  Layer.mergeAll(
    RunsRepositoryLive,
    RunCreatedIssuesRepositoryLive,
    RunLanesRepositoryLive,
    RunMarkersRepositoryLive,
    RunNodesRepositoryLive,
    RunPlansRepositoryLive,
    RunSpokesRepositoryLive,
    RunStepsRepositoryLive,
    RunWaitsRepositoryLive,
    SkipsRepositoryLive,
    HoldsRepositoryLive,
    RunLogsClientLive,
    makeEventBus(),
    RunsModule.unitOfWork,
  ).pipe(Layer.provideMerge(EngineAt(home, engine)), Layer.provideMerge(Home.at(home, home)));

export type RunsServices = Layer.Success<ReturnType<typeof StateAt>>;

// The runs an engine of the tests' parked, as it tells them: what a process
// that is its own hub keeps (run.main.ts's `parked`), so pollRun ends each
// at its park.
const parkedRuns = new Set<RunId>();

// The waits each parked run had recorded when a poll last looked (lookAt).
const seenParked = new Map<RunId, string>();

// What each run that ended at its park was waiting on then, by run: its waits
// go with it, and a test may ask which signal it parked on (parkedOn).
const waitsAtPark = new Map<
  RunId,
  ReadonlyArray<{ readonly signal: string; readonly deferred: string }>
>();

// The waits a run that ended at its park was parked on; none for any other run.
export const parkedOn = (runId: RunId) => waitsAtPark.get(runId) ?? [];

const parksHere: OnParked = (runId) =>
  Effect.sync(() => {
    parkedRuns.add(runId);
  });

// The engine over one flow, as the composition roots build it: the modules a
// process with an engine adds, from the one list every root merges, the
// runs' buses, which a run's hub folds its journal through, and the flow,
// which keeps its runs' records in their journals, over the test's runtime
// and a state.db in `home`. Its runs' parks are told to pollRun, unless a
// test listens for them itself.
export const engineOver = <R>(
  handle: FlowHandle,
  registry: FlowRegistry,
  servicesFor: ServicesFor<R>,
  home: string,
  onParked: OnParked = parksHere,
  engine: EngineOptions = {},
) =>
  Layer.mergeAll(
    applicationModules.engine,
    busesOver(RunsModule.engineRoutes).pipe(Layer.provide(applicationModules.engine)),
    flowLayer(handle, servicesFor, noHooks, onParked).pipe(
      Layer.provide(applicationModules.engine),
    ),
  ).pipe(
    Layer.provideMerge(applicationModules.runtime(registry)),
    Layer.provideMerge(StateAt(home, engine)),
  );

// What a test's `until` can use while a run goes: the runs module and its runtime.
export type RuntimeServices = Layer.Success<ReturnType<typeof engineOver>>;

const isRunning = (run: EngineRun) => run.status === "running";

// A flow as a persona runs it, as the runs module names it.
const refOf = (handle: FlowHandle, persona: Persona) => ({
  repo: handle.repo.settings.name,
  flow: handle.name,
  persona,
});

// Starting and polling a run as a process that is its own hub does (ADR 23,
// decision 9): recorded with its execution attached, executed in a journal
// of its own, and its journal folded into state.db as it goes. A second start
// for an item gets the run that has it.
export const startRun = (handle: FlowHandle, persona: Persona, work: WorkItem) =>
  Effect.gen(function* () {
    const started = yield* startSpokeRunHandler({ flow: refOf(handle, persona), item: work });

    for (const run of Option.toArray(Option.filter(started.run, () => started.started))) {
      yield* executeRunHandler({ run, item: work });
    }

    return started;
  });

// How far each run's journal is folded, by run.
const folded = new Map<string, Ref.Ref<number>>();

const foldedOf = (runId: RunId) =>
  Effect.gen(function* () {
    const known = Option.fromUndefinedOr(folded.get(runId));

    if (Option.isSome(known)) {
      return known.value;
    }

    const made = yield* Ref.make(0);
    folded.set(runId, made);

    return made;
  });

// Folds a run's journal into state.db, from where its last fold left off.
export const foldRun = (runId: RunId) =>
  Effect.gen(function* () {
    const queries = yield* RunFlowsQueries;

    yield* foldSpoke(
      runId,
      yield* foldedOf(runId),
      (asked, after) =>
        queries.ReadSpokeReportsQuery({ runId: asked, after }).pipe(
          Effect.map((found) => found.reports),
          Effect.orDie,
        ),
      foldReport,
    );
  });

// A run as it now stands in state.db; `run` itself if it's gone.
const current = (run: EngineRun) =>
  Effect.map(
    RunsQueries.use((runs) => runs.FindRunQuery({ runId: run.id })),
    (found) =>
      Option.getOrElse(
        Option.map(found.run, (one): EngineRun => one),
        () => run,
      ),
  );

// Folds a run's journal and looks at it, as a process that is its own hub
// does each poll (own-hub.main.ts): a workflow that ended ends the run, as it
// said. Whether it parked, which the hub ends next (endAtPark): until then,
// its waits are still recorded, for anyone reading it.
const lookAt = (run: EngineRun) =>
  Effect.gen(function* () {
    yield* foldRun(run.id);

    for (const running of Option.toArray(
      Option.filter(
        (yield* (yield* RunsQueries).FindRunQuery({ runId: run.id })).run,
        (one) => one.status === "running",
      ),
    )) {
      for (const executionId of Option.toArray(running.executionId)) {
        const outcome = yield* (yield* RunFlowsQueries).PollExecutionQuery({
          runId: run.id,
          executionId,
          flow: { repo: running.repo, flow: running.flow, persona: running.persona },
        });

        for (const ended of Option.toArray(outcome.ended)) {
          yield* endAsSaid(run.id, Schema.decodeOption(SpokeEnding)(ended), () => ({
            status: "failed",
            summary: ended.summary,
          }));
        }
      }
    }

    const now = yield* current(run);

    // A park is ended once its recorded waits are the same two polls running,
    // as the own hub, which looks at its parked set between polls a second
    // apart, ends one: an awaitSignal on several signals records its waits
    // one at a time, and its engine tells the park at the first.
    const told = now.status === "running" && parkedRuns.has(run.id);

    if (!told) {
      return { run: now, told, parked: false };
    }

    const waits = (yield* readRunHistoryHandler({ runId: run.id })).waits
      .map((wait) => wait.deferred)
      .toSorted()
      .join(" ");

    const parked = Option.contains(Option.fromUndefinedOr(seenParked.get(run.id)), waits);
    seenParked.set(run.id, waits);

    return { run: now, told, parked };
  });

// Ends a run that parked at its park, as the own hub ends one: what its
// journal holds by then folded, and the run ended `ended-at-park` (ADR 23,
// decision 2), whose ending lets go of the claims it holds, so the run that
// takes its item up may claim them (#709). The waits it parked on are kept
// for parkedOn.
const endAtPark = (run: EngineRun) =>
  Effect.gen(function* () {
    yield* foldRun(run.id);

    waitsAtPark.set(
      run.id,
      (yield* readRunHistoryHandler({ runId: run.id })).waits.map((wait) => ({
        signal: wait.signal,
        deferred: wait.deferred,
      })),
    );

    yield* endAsSaid(run.id, endingAt({ kind: "parked" }), () => ({
      status: "failed",
      summary: "it parked without saying how",
    }));

    return yield* current(run);
  });

// Folds a run's journal, and ends the run once it reaches its boundary, as a
// process that is its own hub does: its workflow ended, or it parked, which
// ends it `ended-at-park` (ADR 23, decision 2). Nothing wakes a parked run: a
// later run takes its item up from its record.
export const pollRun = (run: EngineRun) =>
  Effect.gen(function* () {
    const looked = yield* lookAt(run);

    if (looked.parked) {
      return yield* endAtPark(looked.run);
    }

    return looked.run;
  }).pipe(Effect.orDie);

// A run log that keeps nothing, for a flow's trigger run outside the engine.
export const quietLog = Layer.succeed(
  RunLog,
  RunLog.of({
    log: () => Effect.void,
    step: () => Effect.void,
    stepDone: () => Effect.void,
    stepFinished: () => Effect.void,
  }),
);

// How long before the test's timeout runUntil gives up, to say why first.
const RUN_UNTIL_MARGIN_MS = 1_000;

// Why runUntil gave up: the run as it last stood, for a test that would
// otherwise only say it timed out.
const notThereYet = (handle: FlowHandle, work: WorkItem, last: Option.Option<EngineRun>) =>
  Option.match(last, {
    onNone: () => `runUntil: the ${handle.name} run on ${work.key} never started`,
    onSome: (run) =>
      `runUntil: the ${handle.name} run on ${work.key} never got as far as the test waits for: ` +
      `it is ${run.status}, at step ${Option.getOrElse(run.currentStep, () => "none")}, ` +
      `summary ${Option.getOrElse(run.summary, () => "none")}`,
  });

// What a test's program runs against while its runs go: the engine, its
// runtime and the platform.
export type OnEngine = RuntimeServices | BunServices.BunServices;

// One engine over the fake for as long as `program` runs, with a state.db of
// its own: one machine, whose runs (`follow`, `takeUp`) share its records, as
// a run that ended at its park and the run that takes its item up do.
export const onEngine = <A, E, R>(
  handle: FlowHandle,
  fake: Fake,
  program: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-steps-" });
    const platform = yield* Effect.context<BunServices.BunServices>();
    const built = yield* Layer.build(fake.services);
    const services = forEveryPersona(built);

    const releasing = Context.merge(
      platform,
      yield* Layer.build(Layer.merge(fake.services, quietLog)),
    );

    const engine = yield* Layer.build(
      engineOver(
        handle,
        { handles: [handle], services: () => Option.some(Effect.succeed(releasing)) },
        services,
        home,
      ),
    );

    return yield* Effect.provideContext(program, Context.merge(platform, engine));
  });

// Starts a run of the flow for `work` in the test's engine (onEngine), and
// polls it 25ms apart until `until` says it has got far enough or it reached
// its boundary (it ended, or it parked, which ends it), and fails the test if
// it ended short of it, rather than handing back wherever it had got to. No
// count of polls bounds it: a count is a wall-clock budget that a loaded
// machine runs past, and it handed back a run still on its way as if it had
// got there. The test's own timeout bounds it instead: a second before it,
// the wait fails with the run as it last stood.
export const follow = (
  handle: FlowHandle,
  work: WorkItem,
  until: (run: EngineRun) => Effect.Effect<boolean, never, OnEngine> = (run) =>
    Effect.succeed(!isRunning(run)),
) =>
  Effect.gen(function* () {
    const timeout = yield* TestTimeout;
    let last = Option.none<EngineRun>();

    return yield* startRun(handle, IMPLICIT, work).pipe(
      Effect.flatMap((started) => Effect.fromOption(started.run)),
      Effect.flatMap((started) =>
        lookAt(started).pipe(
          // A run that parked is read as it stood at its park, its waits still
          // recorded, before it is ended there, and again once it has ended.
          Effect.flatMap((looked) =>
            Effect.gen(function* () {
              const atPark = yield* until(looked.run);

              // A test that got what it waits for at the park has the run
              // ended there at once; otherwise it ends a poll later.
              if (!looked.parked && !(looked.told && atPark)) {
                return { polled: looked.run, done: atPark };
              }

              const ended = yield* endAtPark(looked.run);

              return { polled: ended, done: atPark || (yield* until(ended)) };
            }),
          ),
          Effect.tap((step) =>
            Effect.sync(() => {
              last = Option.some(step.polled);
            }),
          ),
          Effect.repeat({
            schedule: Schedule.spaced("25 millis"),
            until: (step) => step.done || !isRunning(step.polled),
          }),
        ),
      ),
      Effect.timeoutOrElse({
        duration: Duration.millis(Math.max(0, timeout - RUN_UNTIL_MARGIN_MS)),
        orElse: () => Effect.die(new Error(notThereYet(handle, work, last))),
      }),
      Effect.flatMap((step) =>
        Effect.gen(function* () {
          if (step.done) {
            return step.polled;
          }

          const { waits } = yield* readRunHistoryHandler({ runId: step.polled.id });

          const on = Option.getOrElse(
            Option.liftPredicate(
              waits.map((wait) => wait.deferred).join(", "),
              (listed) => listed.length > 0,
            ),
            () => "nothing",
          );

          return yield* Effect.die(
            `runUntil: the run of ${handle.name} never got where the case waits for; it is ${step.polled.status}, waiting on ${on}`,
          );
        }),
      ),
      // A run that ended has its markers released, as the daemon releases them.
      Effect.tap((polled) =>
        Effect.when(
          releaseMarkersHandler(),
          Effect.sync(() => !isRunning(polled)),
        ),
      ),
      Effect.orDie,
    );
  });

// What a hub's tick does with what a trigger reported (`found`): the first
// item a run may start (mayStart: not wake-only, held or waiting on someone)
// starts a run, which `follow` follows; none when no item may start. So a
// parked item is taken up again from its record by a new run, as in
// production: nothing wakes the run that parked.
export const takeUp = (
  handle: FlowHandle,
  found: ReadonlyArray<WorkItem>,
  until?: (run: EngineRun) => Effect.Effect<boolean, never, OnEngine>,
) =>
  Effect.forEach(Option.toArray(Arr.findFirst(found, mayStart)), (work) =>
    follow(handle, work, until),
  ).pipe(Effect.map(Arr.head));

// Starts a run of the flow on the fake, in an engine of its own, and follows
// it until `until` says it has got far enough or it reached its boundary
// (`follow`).
export const runUntil = (
  handle: FlowHandle,
  fake: Fake,
  work: WorkItem,
  until: (run: EngineRun) => Effect.Effect<boolean, never, OnEngine>,
) => onEngine(handle, fake, follow(handle, work, until));

// A run to its boundary: its end, or its park, which ends it `ended-at-park`.
export const runToEnd = (handle: FlowHandle, fake: Fake, work: WorkItem) =>
  runUntil(handle, fake, work, (run) => Effect.succeed(!isRunning(run)));

// Runs any effect, such as a flow's item lookup, against the fake.
export const onFake = <A, E, R>(fake: Fake, effect: Effect.Effect<A, E, R>) =>
  Effect.provide(effect, fake.services);

// Runs a trigger against the fake, as a tick would.
export const triggered = <E, R>(
  fake: Fake,
  trigger: Effect.Effect<ReadonlyArray<WorkItem>, E, R>,
) => Effect.provide(trigger, fake.services);

// What a flow's own trigger reports on the fake, with these settings.
export const flowTriggered = (fake: Fake, flow: Flow, input: Settings.Input = {}) =>
  Effect.provide(
    triggerOf(flow),
    Layer.mergeAll(fake.services, quietLog, Layer.succeed(Settings.FlowSettings, { input })),
  );

// The pull request stacked on `below`, the head of another pull request, as
// a layer of an epic's stack is: open, or `state` as the layer below is now.
export const stackOn = (fake: Fake, below: string, state: PullRequest["state"] = "open") => {
  fake.stack.base = below;
  fake.branchPulls.set(below, {
    number: 2,
    title: "feat: the layer below",
    body: "",
    url: "https://github.com/dataquail/demo/pull/2",
    state,
    headRef: below,
    headSha: "below0000000",
    baseRef: "main",
    labels: [],
    author: "chernabog-bot",
    assignees: [],
    requestedReviewers: [],
  });
};

export const summaryOf = (run: EngineRun) => Option.getOrElse(run.summary, () => "");
