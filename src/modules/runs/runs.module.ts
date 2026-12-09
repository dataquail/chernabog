import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Exec } from "../../platform/exec.ts";
import { GitHubApi } from "../../platform/github-api.ts";
import { runnerOf, UnitOfWorkReactingAfterCommit } from "../../platform/unit-of-work.ts";
import { RunTriggersLive } from "./event-handlers/triggers/run.triggers.ts";
import { FlowsClientLive } from "./infrastructure/clients/flows.client-live.ts";
import { NotificationsClientLive } from "./infrastructure/clients/notifications.client-live.ts";
import { RunCleanupClientLive } from "./infrastructure/clients/run-cleanup.client-live.ts";
import { RunLogsClientLive } from "./infrastructure/clients/run-logs.client-live.ts";
import { RunSpokesClientLive } from "./infrastructure/clients/run-spokes.client-live.ts";
import { SnapshotsClientLive } from "./infrastructure/clients/snapshots.client-live.ts";
import { WorkflowsClientLive } from "./infrastructure/clients/workflows.client-live.ts";
import { WorktreesClientLive } from "./infrastructure/clients/worktrees.client-live.ts";
import { HoldsRepositoryLive } from "./infrastructure/repositories/holds.repository-live.ts";
import { RunCreatedIssuesRepositoryLive } from "./infrastructure/repositories/run-created-issues.repository-live.ts";
import { RunLanesRepositoryLive } from "./infrastructure/repositories/run-lanes.repository-live.ts";
import { RunMarkersRepositoryLive } from "./infrastructure/repositories/run-markers.repository-live.ts";
import { RunNodesRepositoryLive } from "./infrastructure/repositories/run-nodes.repository-live.ts";
import { RunPlansRepositoryLive } from "./infrastructure/repositories/run-plans.repository-live.ts";
import { RunSpokesRepositoryLive } from "./infrastructure/repositories/run-spokes.repository-live.ts";
import { RunStepsRepositoryLive } from "./infrastructure/repositories/run-steps.repository-live.ts";
import { RunWaitsRepositoryLive } from "./infrastructure/repositories/run-waits.repository-live.ts";
import { RunsRepositoryLive } from "./infrastructure/repositories/runs.repository-live.ts";
import { SkipsRepositoryLive } from "./infrastructure/repositories/skips.repository-live.ts";
import { StateDbTransactionDriverLive } from "./infrastructure/repositories/state-db.transaction-driver-live.ts";
import { TokenUsageCursorsRepositoryLive } from "./infrastructure/repositories/token-usage-cursors.repository-live.ts";
import { TokenUsagesRepositoryLive } from "./infrastructure/repositories/token-usages.repository-live.ts";
import { defaultPersona } from "./infrastructure/runtime/engine.ts";
import { type FlowRegistry } from "./infrastructure/runtime/flow-registry.ts";
import {
  runFlowsCommandGroup,
  RunFlowsCommands,
  RunFlowsCommandsLive,
  runsCommandGroup,
  RunsCommands,
  RunsCommandsLive,
} from "./runs.command-handlers.ts";
import {
  NotificationsQueries,
  NotificationsQueriesLive,
  notificationsQueryGroup,
  RunFlowsQueries,
  RunFlowsQueriesLive,
  runFlowsQueryGroup,
  RunLogsQueries,
  RunLogsQueriesLive,
  runLogsQueryGroup,
  RunsQueries,
  RunsQueriesLive,
  runsQueryGroup,
} from "./runs.query-handlers.ts";

// The runs' stores in state.db.
const RunsStoresLive = Layer.mergeAll(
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
  TokenUsagesRepositoryLive,
  TokenUsageCursorsRepositoryLive,
);

// The unit of work each of the runs' commands declares, over state.db: what a
// command writes there commits together or not at all, and what it dispatches
// on the bus is delivered once it has
// (docs/adr/0010-commands-declare-their-unit-of-work.md). Its after-commit
// reactions run outside any transaction, since a transaction holds state.db's
// one connection and a reaction reaches GitHub, git or the engine
// (docs/adr/0013-event-handlers.md).
const RunsUnitOfWorkLive = UnitOfWorkReactingAfterCommit.pipe(
  Layer.provide(StateDbTransactionDriverLive),
);

// The runs module, wired.
// Each repo the registry loaded flows of, once, with the persona its runs act
// as by default: who its worktrees are read and removed as.
const loadedRepos = (registry: FlowRegistry) =>
  Arr.dedupeWith(
    registry.handles.map((handle) => ({
      repo: handle.repo.settings.name,
      persona: defaultPersona(handle.repo),
    })),
    (one, other) => one.repo === other.repo,
  );

// The .chernabog/ trees the registry's flows were loaded from, once each.
const loadedTrees = (registry: FlowRegistry) =>
  Arr.dedupe(registry.handles.flatMap((handle) => Option.toArray(handle.tree)));

export const RunsModule = {
  // What any process may ask: the run logs, which the CLI reads while the
  // daemon writes them, and each persona's GitHub notifications, which the
  // daemon polls to tick sooner.
  layer: Layer.mergeAll(RunLogsQueriesLive, NotificationsQueriesLive).pipe(
    Layer.provide(Layer.mergeAll(RunLogsClientLive, NotificationsClientLive(GitHubApi.layerFor))),
  ),

  // What a process that runs the workflow engine dispatches: the runs' commands
  // and queries over their stores in state.db, and those over the flows it
  // loaded, with the unit of work its commands declare over state.db. The SQL
  // client and the engine (EngineLive, EngineAt), and the runtime of the flows
  // the process loaded (`runtime`), differ between roots, so they stay in its
  // requirements, for each root to provide.
  engine: Layer.mergeAll(
    RunsCommandsLive,
    RunsQueriesLive,
    RunFlowsCommandsLive,
    RunFlowsQueriesLive,
  ).pipe(Layer.provide(Layer.mergeAll(RunsStoresLive, RunLogsClientLive, RunsUnitOfWorkLive))),

  // What reacts to the runs' events, subscribed on the bus the root provides:
  // an ended run's markers released at once. It reacts to what the engine's
  // commands dispatch, over the same stores and the flows the process loaded,
  // so it is provided at the engine's depth.
  events: RunTriggersLive.pipe(Layer.provide(Layer.mergeAll(RunsStoresLive, RunsUnitOfWorkLive))),

  // The runtime a tick and a run drive: the flows a process loaded, with each
  // persona's services, their workflows in the engine it runs, cleaning up
  // after a run that's cancelled, and, in a hub, the spokes its runs execute
  // in. Which flows those are is the composition root's (the daemon's, a
  // foreground run's, a rehearsal's, a cancel's), so each root passes its
  // registry, and provides this beneath `engine`.
  runtime: (registry: FlowRegistry) =>
    Layer.mergeAll(
      FlowsClientLive(registry),
      WorkflowsClientLive(registry.handles),
      RunCleanupClientLive(registry.services, registry.sandboxes ?? []).pipe(
        Layer.provide(Exec.layer),
      ),
      WorktreesClientLive(registry.services, loadedRepos(registry)).pipe(Layer.provide(Exec.layer)),
      SnapshotsClientLive(loadedTrees(registry)).pipe(Layer.provide(Exec.layer)),
      RunSpokesClientLive(Option.fromUndefinedOr(registry.spokes)),
    ).pipe(Layer.provide(Layer.mergeAll(RunsRepositoryLive, RunLogsClientLive))),

  // The unit of work the runs' commands declare, for a test that drives their
  // handlers itself beside the module (test/sdk-fakes.ts's StateAt): the same
  // Layer value, so Effect builds it once.
  unitOfWork: RunsUnitOfWorkLive,

  // Runs an effect in one unit of work over state.db, which each of the runs'
  // commands it dispatches joins: for a composition root that must commit
  // two of them together, as a hub folds a spoke's report with the fold
  // position past it (ADR 23, decision 3). Over the SQL client the root
  // holds state.db with.
  inOneUnitOfWork: runnerOf(RunsUnitOfWorkLive),

  // The module's slice of the application's buses: the groups `layer`'s
  // dispatchers answer, and those dispatchers, as the tables a bus routes by;
  // and the same for `engine`'s.
  routes: {
    commands: { groups: [], tables: Effect.succeed([]) },
    queries: {
      groups: [runLogsQueryGroup, notificationsQueryGroup],
      tables: Effect.all([
        RunLogsQueries.use(Effect.succeed),
        NotificationsQueries.use(Effect.succeed),
      ]),
    },
  },
  engineRoutes: {
    commands: {
      groups: [runsCommandGroup, runFlowsCommandGroup],
      tables: Effect.all([RunsCommands.use(Effect.succeed), RunFlowsCommands.use(Effect.succeed)]),
    },
    queries: {
      groups: [runsQueryGroup, runFlowsQueryGroup],
      tables: Effect.all([RunsQueries.use(Effect.succeed), RunFlowsQueries.use(Effect.succeed)]),
    },
  },
};
