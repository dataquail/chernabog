// What the daemon and its clients (the CLI, the TUI, the dashboard) say over
// the local socket. Every side decodes with these schemas. The dashboard
// bundles this file for a browser, so it names effect and the modules'
// <module>.contracts.ts, whose value objects and events reach no adapter,
// and nothing else.

import * as Schema from "effect/Schema";

import {
  RepoEnrolled,
  RepoPaused,
  RepoResumed,
  RepoUnenrolled,
} from "../../modules/enrollment/enrollment.contracts.ts";
import {
  ActiveRun,
  CancelTarget,
  FlowPlan,
  FlowPlans,
  FoundPlan,
  HoldView,
  LaneLayouts,
  PullRequestOpened,
  ReapedWorktrees,
  RunEnteredNode,
  RunEnteredStep,
  RunFinished,
  RunFinishedNode,
  RunFinishedStep,
  RunHistory,
  RunMarkersReleased,
  RunMarkerView,
  RunNeedsAttention,
  RunOnPlan,
  RunReachedEnd,
  RunStarted,
  RunTookBranch,
  RunView,
  SkipView,
  SweptSnapshots,
  TokenUsageRecorded,
} from "../../modules/runs/runs.contracts.ts";
import { RepoTrusted } from "../../modules/trust/trust.contracts.ts";

const Maybe = Schema.OptionFromNullOr(Schema.String);

export const FlowStatus = Schema.Struct({
  name: Schema.String,
  // The GitHub persona it runs as; absent for the implicit one.
  persona: Schema.optionalKey(Schema.String),
  // Its cron expression; for a manual flow, how a person starts it.
  schedule: Schema.String,
  // Whether it has no trigger, so it runs only when a person names its work.
  manual: Schema.optionalKey(Schema.Boolean),
  // The schedule the team gives it, and the persona's own over it, if any.
  teamSchedule: Schema.optionalKey(Schema.String),
  ownSchedule: Schema.optionalKey(Schema.String),
  next: Maybe,
  lastTick: Maybe,
  // What made the last tick: cron, manual, or an event such as
  // "local: #73 review requested" or "notification: review_requested on #73".
  lastCause: Schema.optionalKey(Schema.String),
  // The event a tick is due for, while it waits to run.
  pending: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  // Why it doesn't run on this machine, when it doesn't.
  offReason: Schema.optionalKey(Schema.String),
  // What the last tick found waiting for a run.
  queued: Schema.Array(Schema.String),
  // What its trigger left for other personas or machines, each with why.
  assignedElsewhere: Schema.optionalKey(Schema.Array(Schema.String)),
  // What its trigger says waits on someone, each with who and why, such as
  // "pr-73 waits on bob (not on this machine)".
  waiting: Schema.optionalKey(Schema.Array(Schema.String)),
  // Whether it is the flow `chernabog start <issue>` runs, as it declares.
  start: Schema.optionalKey(Schema.Boolean),
  // For a flow imported from a recipe package, the package and its version,
  // as `@acme/recipes@2.1.0`; absent for a flow in the repo.
  source: Schema.optionalKey(Schema.String),
  // The plan of a flow compiled from a flow document, which the dashboard's
  // flows page draws; absent for a flow written in TypeScript.
  plan: Schema.optionalKey(FlowPlan),
});

// The accounts a persona spends in a repo: the one its runs use, and its own
// pick of it and of each role's, if any; none falls back to the default.
export const PersonaStatus = Schema.Struct({
  persona: Schema.optionalKey(Schema.String),
  account: Schema.String,
  ownAccount: Maybe,
  roles: Schema.Array(Schema.Struct({ role: Schema.String, account: Maybe })),
});

export type PersonaStatus = typeof PersonaStatus.Type;

export const RepoStatus = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  status: Schema.Literals(["ready", "untrusted", "error", "missing", "incompatible"]),
  message: Maybe,
  paused: Schema.Boolean,
  enabled: Schema.Boolean,
  tree: Maybe,
  // Where its interactive agent sessions run, and which config layer chose it.
  launcher: Maybe,
  // Whether that launcher can bring a run's session up itself, on the
  // daemon's machine (Orca, tmux). Absent from a daemon from before it could.
  opensSessions: Schema.optionalKey(Schema.Boolean),
  flows: Schema.Array(FlowStatus),
  personas: Schema.optionalKey(Schema.Array(PersonaStatus)),
});

export type RepoStatus = typeof RepoStatus.Type;

export const DaemonStatus = Schema.Struct({
  pid: Schema.Finite,
  startedAt: Schema.String,
  busy: Schema.Finite,
  reloadPending: Schema.Boolean,
  // Draining to restart on an upgraded chernabog: starting no new runs. Absent
  // from a daemon from before it could.
  draining: Schema.optionalKey(Schema.Boolean),
  repos: Schema.Array(RepoStatus),
  // The accounts in machine config, for choosing one.
  accounts: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, agent: Schema.String })),
  ),
  active: Schema.Array(ActiveRun),
  recent: Schema.Array(RunView),
  skips: Schema.Array(SkipView),
  // The items flows' triggers hold, and why, as each flow's latest tick found
  // them. Absent from a daemon from before holds.
  holds: Schema.optionalKey(Schema.Array(HoldView)),
  // Each persona whose GitHub notifications tick its flows, and why its poll
  // fails, with the fix, if it does. Absent from a daemon from before them.
  notifications: Schema.optionalKey(
    Schema.Array(Schema.Struct({ persona: Schema.optionalKey(Schema.String), problem: Maybe })),
  ),
  // Each run in flight whose stillValid check keeps failing: how many times
  // in a row, and the last failure. The run carries on. Absent from a daemon
  // from before the checks.
  validity: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ runId: Schema.String, failures: Schema.Finite, problem: Schema.String }),
    ),
  ),
  // The lease on each claim a run in flight holds, as its last check or
  // renewal found it: when it runs out and was last renewed, and, when the
  // last renewal failed, why: the lease is at risk. Absent from a daemon from
  // before leases.
  leases: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        runId: Schema.String,
        item: Schema.String,
        expiresAt: Maybe,
        renewedAt: Maybe,
        atRisk: Maybe,
      }),
    ),
  ),
  // What ended runs left on their items: markers whose release is pending or
  // keeps failing, and ones no flow defines a release for any more, for a
  // person. Absent from a daemon from before markers.
  markers: Schema.optionalKey(Schema.Array(RunMarkerView)),
});

export type DaemonStatus = typeof DaemonStatus.Type;

// `persona` picks one, for a flow that runs as several.
export const RunRequest = Schema.Struct({
  repo: Schema.String,
  flow: Schema.String,
  item: Schema.OptionFromNullOr(Schema.String),
  persona: Schema.optionalKey(Schema.String),
});

export type RunRequest = typeof RunRequest.Type;

export const TickResult = Schema.Struct({ started: Schema.Array(Schema.String), skipped: Maybe });

export type TickResult = typeof TickResult.Type;

export const Reloaded = Schema.Struct({ reloadPending: Schema.Boolean });

// Why the daemon refused a request. A command it dispatched that failed also
// carries its error's tag and the error itself, encoded with the command's own
// failure schema, for the client to fail with the error the command declares.
export const Refusal = Schema.Struct({
  error: Schema.String,
  tag: Schema.optionalKey(Schema.String),
  failure: Schema.optionalKey(Schema.Unknown),
  // A command refused because another process held a file it writes, such
  // as machine config, for longer than it waits: trying again shortly will do.
  busy: Schema.optionalKey(Schema.Boolean),
});

export type Refusal = typeof Refusal.Type;

// POST /runs/:id/attach: the launcher the daemon opened the run's latest
// session in, on its own machine, and the session.
export const AttachOpened = Schema.Struct({ launcher: Schema.String, sessionId: Schema.String });

export type AttachOpened = typeof AttachOpened.Type;

export const RunReply = Schema.OptionFromNullOr(RunView);

// GET /runs/:id/history: the steps a run entered and the signals it waits on,
// and for a run with a plan, its plan's hash and where in it the run went.
// And the events about one run that the dashboard's page of it listens for.
export {
  RunEnteredNode,
  RunEnteredStep,
  RunFinished,
  RunFinishedNode,
  RunFinishedStep,
  RunHistory,
  RunNeedsAttention,
  RunReachedEnd,
  RunTookBranch,
};

// GET /runs/:id/usage: what a run's agent calls spent, and its compute time,
// as the runs' ReadRunUsageQuery answers it. The query owns its read model
// (docs/adr/0011-queries-read-their-storage.md), which a browser can't
// reach, so its shape on the wire is declared here, and the route encodes
// the query's answer with it.

// Tokens summed over some of a run's calls: each category, and their total,
// which sums all four.
export const TokenCounts = Schema.Struct({
  total: Schema.Finite,
  input: Schema.Finite,
  output: Schema.Finite,
  cacheRead: Schema.Finite,
  cacheWrite: Schema.Finite,
});

export type TokenCounts = typeof TokenCounts.Type;

export const ModelTokens = Schema.Struct({ model: Schema.String, tokens: TokenCounts });

export type ModelTokens = typeof ModelTokens.Type;

// One step's, none for calls made outside any; `unreported` when one of its
// calls' adapters couldn't say.
export const StepTokens = Schema.Struct({
  step: Schema.Option(Schema.String),
  tokens: TokenCounts,
  byModel: Schema.Array(ModelTokens),
  unreported: Schema.Boolean,
});

export type StepTokens = typeof StepTokens.Type;

// The run's, by model and by step; `unreported` makes the totals a floor.
export const RunTokens = Schema.Struct({
  tokens: TokenCounts,
  byModel: Schema.Array(ModelTokens),
  byStep: Schema.Array(StepTokens),
  unreported: Schema.Boolean,
});

export type RunTokens = typeof RunTokens.Type;

// Its tokens, none for a run from before they were kept, and its compute
// time in milliseconds, none for a run from before steps were kept.
export const RunUsage = Schema.Struct({
  tokens: Schema.Option(RunTokens),
  computeMs: Schema.Option(Schema.Finite),
});

export type RunUsage = typeof RunUsage.Type;

// GET /trust/:name: what trusting an enrolled repo's .chernabog/ would
// approve, as the trust module's ReadPendingTrustQuery answers it: its slug,
// the tree on its default branch, the tree trusted before (null before a
// first trust), and what changed between them, the text `chernabog trust`
// prints (null when that tree is trusted already). The query owns its read
// model; this is its shape on the wire.
export const PendingTrust = Schema.Struct({
  repo: Schema.String,
  tree: Schema.String,
  trusted: Maybe,
  changes: Maybe,
});

export type PendingTrust = typeof PendingTrust.Type;

// POST /trust/:name: a person trusts the tree they reviewed, which the
// daemon trusts only while it's still the one on the default branch; a tree
// since replaced is refused 409 with the tag ConfigTreeMoved, trusting nothing.
export const TrustRequest = Schema.Struct({ tree: Schema.String });

export type TrustRequest = typeof TrustRequest.Type;

// What trusting did: the tree trusted, and whether it was newly trusted
// (false when it was trusted already).
export const TrustGranted = Schema.Struct({
  repo: Schema.String,
  tree: Schema.String,
  trusted: Schema.Boolean,
});

export type TrustGranted = typeof TrustGranted.Type;

// An agent call of a run recorded what it spent: the dashboard's page of the
// run loads its usage again.
export { TokenUsageRecorded };

// A run's history put on its plan, each node's state, rounds and lanes, and
// how lanes lay out beside one another: worked out once, in the runs
// module's domain, so the dashboard and the TUI draw a run the same way.
export { LaneLayouts, RunOnPlan };

export type {
  BranchOnPlan,
  LaidOutLane,
  LaneEdge,
  LaneLayout,
  LaneNeeds,
  LaneOnPlan,
  NodeOnPlan,
  NodeState,
  OffPlan,
  RoundOnPlan,
  RunOnPlanFacts,
} from "../../modules/runs/runs.contracts.ts";

// GET /plans/:hash: the plan runs started with, by the hash a run's history
// names, and its nodes; none when no run started with it. A flow's own plan,
// on its status. The steps of the molecule a node uses, under its id.
export { FlowPlan, FlowPlans, FoundPlan };

export type { PlanBranch, PlanMolecules, PlanNode } from "../../modules/runs/runs.contracts.ts";

// POST /dashboard/start: the port to open the dashboard's 127.0.0.1 listener
// on; without one, the last one asked for, else 4848.
export const DashboardStart = Schema.Struct({
  port: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
});

export type DashboardStart = typeof DashboardStart.Type;

// What GET /dashboard and the routes that start, stop and rotate it answer:
// whether the listener is open, its port (the last one asked for, when it
// isn't), and the URL with the token that opens it in a browser.
export const DashboardState = Schema.Struct({
  running: Schema.Boolean,
  port: Schema.Int,
  url: Schema.String,
});

export type DashboardState = typeof DashboardState.Type;

// A person cancelling a run in flight: which, who they are, and whether to
// close the agent sessions it left open.
export const CancelRequest = Schema.Struct({
  target: CancelTarget,
  by: Schema.String,
  closeSessions: Schema.Boolean,
});

export type CancelRequest = typeof CancelRequest.Type;

// A person asking the daemon to sweep what finished work left on disk (#926),
// or, with `dryRun`, to say what it would remove.
export const GcRequest = Schema.Struct({ dryRun: Schema.Boolean });

export type GcRequest = typeof GcRequest.Type;

// What the sweep removed, or would, and kept.
export const GcResult = Schema.Struct({ worktrees: ReapedWorktrees, snapshots: SweptSnapshots });

export type GcResult = typeof GcResult.Type;

// What the daemon itself says on the /events stream, beside the modules'
// events. Each carries an eventId of its own, as theirs do.

// The daemon will restart: a reload is pending (it restarts once nothing is
// executing), or it is draining to restart on an upgraded chernabog (it starts
// no new runs meanwhile).
export const DaemonReloading = Schema.TaggedStruct("DaemonReloading", {
  eventId: Schema.String,
  reason: Schema.Literals(["reload-pending", "draining"]),
  at: Schema.String,
});

export type DaemonReloading = typeof DaemonReloading.Type;

// A persona's flow ticked: the runs it started, why it started nothing more,
// if it says, and what its trigger found waiting.
export const TickRan = Schema.TaggedStruct("TickRan", {
  eventId: Schema.String,
  repo: Schema.String,
  flow: Schema.String,
  persona: Schema.Option(Schema.String),
  cause: Schema.String,
  started: Schema.Array(Schema.String),
  skipped: Schema.Option(Schema.String),
  queued: Schema.Array(Schema.String),
  at: Schema.String,
});

export type TickRan = typeof TickRan.Type;

// Something the daemon's bus can't hear changed what /status answers: a
// person edited machine config, paused.json or trust.json by hand, or
// another process (a foreground `chernabog run --from-checkout`, a rehearsal)
// wrote to state.db. A client asks /status again.
export const StatusChanged = Schema.TaggedStruct("StatusChanged", {
  eventId: Schema.String,
  // The files under the chernabog home that changed, such as config.yaml.
  files: Schema.Array(Schema.String),
  at: Schema.String,
});

export type StatusChanged = typeof StatusChanged.Type;

// What the dashboard's /events stream sends after its snapshot: what happened
// to a run, as the runs' commands dispatch it; to an enrolled repo, as
// enrollment's and trust's do; and what the daemon says itself. A resumed run
// can say one again, under the same eventId, for a client to drop.
export const DaemonEvent = Schema.Union([
  RunStarted.schema,
  RunEnteredStep.schema,
  RunFinishedStep.schema,
  RunEnteredNode.schema,
  RunFinishedNode.schema,
  RunTookBranch.schema,
  RunReachedEnd.schema,
  RunNeedsAttention.schema,
  RunFinished.schema,
  PullRequestOpened.schema,
  TokenUsageRecorded.schema,
  RunMarkersReleased.schema,
  RepoEnrolled,
  RepoPaused,
  RepoResumed,
  RepoUnenrolled,
  RepoTrusted,
  DaemonReloading,
  TickRan,
  StatusChanged,
]);

export type DaemonEvent = typeof DaemonEvent.Type;

// The tag of each event the /events stream sends, which it subscribes to:
// every member of DaemonEvent, as the compiler checks.
const sent = {
  RunStarted: true,
  RunEnteredStep: true,
  RunFinishedStep: true,
  RunEnteredNode: true,
  RunFinishedNode: true,
  RunTookBranch: true,
  RunReachedEnd: true,
  RunNeedsAttention: true,
  RunFinished: true,
  PullRequestOpened: true,
  TokenUsageRecorded: true,
  RunMarkersReleased: true,
  RepoEnrolled: true,
  RepoPaused: true,
  RepoResumed: true,
  RepoUnenrolled: true,
  RepoTrusted: true,
  DaemonReloading: true,
  TickRan: true,
  StatusChanged: true,
} satisfies { readonly [Tag in DaemonEvent["_tag"]]: true };

export const daemonEventTags: ReadonlyArray<string> = Object.keys(sent);
