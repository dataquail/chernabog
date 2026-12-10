// One long-running daemon per machine schedules every enrolled repo's flows,
// records state in SQLite, and serves the CLI and TUI over a local socket. It
// is the hub (ADR 23): it runs no flow itself, and each run executes in a
// spoke, a process of its own.

import { describeError } from "@chernabog/core";
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import type { CommandBus } from "@effect-server-utils/cqrs";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

// The dashboard's page: Bun bundles it and what it loads, and `bun build
// --compile` embeds the bundle in the binary.
import dashboard from "../../../packages/dashboard/index.html";
import { manualSchedule, nothingNamed } from "../../kernel/manual-flow.value-object.ts";
import { IMPLICIT, type Persona, samePersona } from "../../kernel/persona.value-object.ts";
import { RepoSlug } from "../../kernel/repo-slug.id.ts";
import { RunId, runLabel, shortRunId } from "../../kernel/run-id.id.ts";
import {
  breachSummary,
  formatBytes,
  formatDuration,
  silentExitEnding,
  type SpokeBreach,
} from "../../kernel/spoke-bounds.value-object.ts";
import { EnrollmentQueries } from "../../modules/enrollment/enrollment.platform.ts";
import { MachineCommands } from "../../modules/machine/machine.platform.ts";
import { runsRoutes } from "../../modules/runs/interface/daemon/runs.endpoint-groups.ts";
import {
  type ActiveRun,
  adoptRuns,
  buildPersonaContexts,
  CancelledRun,
  CancelTarget,
  causeOf,
  type CheckFailures,
  DEFAULT_EVENT_TICK_MIN,
  DEFAULT_LEASE_LIMITS,
  DEFAULT_VALIDITY_EVERY,
  describeLauncher,
  endingOf,
  EngineLive,
  eventTickAt,
  type FlowHandle,
  flowHandle,
  flowOrigins,
  FlowPlan,
  type FlowRegistry,
  localCause,
  type MarkerReleases,
  nextTick,
  noteCheckFailure,
  noteEvent,
  type NotificationNews,
  NotificationsQueries,
  openRunSession,
  opensSessions,
  type PendingTick,
  type PersonaContext,
  renewalDue,
  RunFlowsCommands,
  RunFlowsQueries,
  runIsAbout,
  RunLeases,
  RunsCommands,
  RunsModule,
  RunsQueries,
  type RunStatus,
  RunValidity,
  type RunView,
  servicesFrom,
  validityDue,
} from "../../modules/runs/runs.platform.ts";
import { trustRoutes } from "../../modules/trust/interface/daemon/trust.endpoint-groups.ts";
import { TrustCommands, TrustQueries } from "../../modules/trust/trust.platform.ts";
import { IncompatibleConfig } from "../../platform/config-error.ts";
import { configTree, snapshotConfig } from "../../platform/config-snapshot.ts";
import { containerGateways } from "../../platform/container-gateways.ts";
import { dailyLogWriting } from "../../platform/daily-log.ts";
import { HostEnvironment } from "../../platform/environment.ts";
import { describeSource, flowPlanOf, flowSourceOf, loadFlows } from "../../platform/flow-loader.ts";
import { Home, homePaths } from "../../platform/home.ts";
import { acquireLock } from "../../platform/lock.ts";
import { describeExit, type GroupExit } from "../../platform/process-group.ts";
import {
  capLog,
  DAEMON_LOG_RETENTION,
  daily,
  keepSweeping,
  reported,
  sweepDayFolders,
  sweepRotatedLogs,
  TELEMETRY_RETENTION,
} from "../../platform/retention.ts";
import { fileIdentity, watchedExecutable } from "../../platform/self.ts";
import { encodeRunKey } from "../../platform/session-token.ts";
import { watchStateChanges } from "../../platform/state-changes.ts";
import {
  checkFlowSettings,
  checkManualSchedules,
  type EffectiveRepo,
  EnrolledRepo,
  eventsFor,
  flowOff,
  loadMachineConfig,
  loadRepo,
  type MachineConfig,
  type PersonaRepo,
  repoNameOf,
  scheduleFor,
} from "../../repo-config.ts";
import { engineRuntime } from "../application-runtime.ts";
import {
  AttachOpened,
  CancelRequest,
  DaemonReloading,
  DaemonStatus,
  DashboardStart,
  DashboardState,
  GcRequest,
  GcResult,
  type PersonaStatus,
  Refusal,
  Reloaded,
  type RepoStatus,
  RunRequest,
  StatusChanged,
  TickRan,
  TickResult,
} from "./daemon.protocol.ts";
import { commandsRoute } from "./daemon-commands.server.ts";
import { openDashboardListener } from "./dashboard.server.ts";
import {
  broadcastDaemonEvents,
  eventsRoute,
  openEventFeed,
} from "./events-stream.event-adapter.ts";
import { subscribeMarkerReleases } from "./marker-releases.event-adapter.ts";
import { endAsSaid, foldInStateDb, noteInRun } from "./report-fold.server.ts";
import { subscribeRunEndings } from "./run-endings.event-adapter.ts";
import { openSessionApi, type SessionApi } from "./session-api.server.ts";
import { boundRetryAfter, hubSpokes, type Spokes } from "./spokes.server.ts";
import { untrustedNotices } from "./untrusted-notices.server.ts";

// Exits with this when the config changed, so launchd or systemd starts it again on the new config.
export const RELOAD_EXIT_CODE = 75;

// One persona's schedule of one flow. The flow's handle, and so its workflow,
// is shared by its personas; `own` is the repo as this persona runs it.
type FlowSchedule = {
  readonly handle: FlowHandle;
  readonly persona: Persona;
  readonly own: PersonaRepo;
  // None for a manual flow, which never ticks on a schedule.
  readonly expression: Option.Option<string>;
  // The schedule without the persona's own: the team's, or the flow's.
  readonly teamExpression: Option.Option<string>;
  next: Option.Option<DateTime.Utc>;
  lastTick: Option.Option<DateTime.Utc>;
  // What made the last tick: cron, manual, or the event that asked for it.
  lastCause: Option.Option<string>;
  // A tick events asked for, not run yet, and when the last such tick ran (#138).
  pending: Option.Option<PendingTick>;
  lastEventTick: Option.Option<DateTime.Utc>;
  queued: ReadonlyArray<string>;
  // What the last tick's trigger left for others, with why, and said waits
  // on someone, with who and why.
  elsewhere: ReadonlyArray<string>;
  waiting: ReadonlyArray<string>;
};

export type RepoState = {
  readonly enrolled: EnrolledRepo;
  readonly name: string;
  readonly status: RepoStatus["status"];
  readonly message: Option.Option<string>;
  readonly tree: Option.Option<string>;
  readonly repo: Option.Option<EffectiveRepo>;
  readonly flows: ReadonlyArray<FlowSchedule>;
  latestTree: Option.Option<string>;
};

const checkoutExists = (enrolled: EnrolledRepo) =>
  FileSystem.FileSystem.use((fs) => fs.exists(enrolled.path)).pipe(
    Effect.orElseSucceed(() => false),
  );

// Snapshots a repo's .chernabog/ from its default branch and loads its flows,
// unless the snapshot is not the tree that was trusted. A repo whose checkout
// is gone is paused, its settings kept, until the checkout is back or
// chernabog init points it at the checkout's new place.
export const loadRepoState = (
  machine: MachineConfig,
  enrolled: EnrolledRepo,
  index: number,
  now: DateTime.Utc,
) =>
  Effect.gen(function* () {
    const name = repoNameOf(enrolled);
    const unloaded = { enrolled, name, repo: Option.none(), flows: [] };

    // A repo this binary can't run is incompatible, and says which side to upgrade.
    const failed = (
      error: { readonly _tag: string; readonly message: string },
      tree: Option.Option<string>,
    ): RepoState => ({
      ...unloaded,
      status: Option.getOrElse(
        Option.liftPredicate("incompatible" as const, () => Schema.is(IncompatibleConfig)(error)),
        () => "error" as const,
      ),
      message: Option.some(describeError(error)),
      tree,
      latestTree: tree,
    });

    if (!(yield* checkoutExists(enrolled))) {
      return {
        ...unloaded,
        status: "missing",
        message: Option.some(`checkout missing at ${enrolled.path}`),
        tree: Option.none(),
        latestTree: Option.none(),
      } satisfies RepoState;
    }

    const snapshot = yield* Effect.result(snapshotConfig(enrolled.path));

    if (Result.isFailure(snapshot)) {
      return failed(snapshot.failure, Option.none());
    }

    const { configDir, tree } = snapshot.success;

    const trusted = (yield* (yield* TrustQueries).FindTrustedTreeQuery({
      repo: RepoSlug.make(enrolled.repo),
    })).tree;

    if (!Option.contains(trusted, tree)) {
      const message = Option.match(trusted, {
        onNone: () => `not trusted yet; run chernabog trust ${name}`,
        onSome: () =>
          `.chernabog/ changed on the default branch; review it with chernabog trust ${name}`,
      });

      return {
        ...unloaded,
        status: "untrusted",
        message: Option.some(message),
        tree: Option.some(tree),
        latestTree: Option.some(tree),
      } satisfies RepoState;
    }

    const loaded = yield* Effect.result(
      Effect.all({
        repo: loadRepo(machine, enrolled, configDir),
        flows: loadFlows(configDir),
      }).pipe(
        Effect.tap(({ flows, repo }) => checkManualSchedules(repo, flows)),
        Effect.tap(({ flows, repo }) => checkFlowSettings(repo, flows)),
      ),
    );

    if (Result.isFailure(loaded)) {
      return failed(loaded.failure, Option.some(tree));
    }

    const { flows, repo } = loaded.success;
    const originOf = yield* flowOrigins(enrolled, tree);

    return {
      enrolled,
      name,
      status: "ready",
      message: Option.none(),
      tree: Option.some(tree),
      repo: Option.some(repo),
      flows: [...flows].flatMap(([flowName, flow]): ReadonlyArray<FlowSchedule> => {
        const handle = flowHandle(repo, flowName, flow, Option.some(originOf(flowName)));

        return repo.personas.map((own) => {
          const expression = scheduleFor(own, flowName, flow, index, machine.repos.length);

          const teamExpression = scheduleFor(
            {
              ...own,
              flows: own.teamFlows,
              schedule: { own: Option.none(), repo: own.schedule.repo },
            },
            flowName,
            flow,
            index,
            machine.repos.length,
          );

          return {
            handle,
            persona: own.persona,
            own,
            expression,
            teamExpression,
            next: Option.flatMap(expression, (cron) => nextTick(cron, now)),
            lastTick: Option.none(),
            lastCause: Option.none(),
            pending: Option.none(),
            lastEventTick: Option.none(),
            queued: [],
            elsewhere: [],
            waiting: [],
          };
        });
      }),
      latestTree: Option.some(tree),
    } satisfies RepoState;
  });

export type TickOptions = {
  readonly gates: boolean;
  readonly item: Option.Option<string>;
  // What made the tick, as status shows it.
  readonly cause: string;
};

// The least time between two event ticks of a repo's flows: the team's limits.eventTickMin.
const eventTickMinOf = (repo: RepoState) =>
  Option.getOrElse(
    Option.map(repo.repo, (loaded) => loaded.eventTickMin),
    () => DEFAULT_EVENT_TICK_MIN,
  );

// How often a repo's runs in flight have their work item checked: the team's limits.validityEvery.
const validityEveryOf = (repo: RepoState) =>
  Option.getOrElse(
    Option.map(repo.repo, (loaded) => loaded.validityEvery),
    () => DEFAULT_VALIDITY_EVERY,
  );

// How long a repo's runs' claims last, and how often they're renewed: the team's lease limits.
const leasesOf = (repo: RepoState) =>
  Option.getOrElse(
    Option.map(repo.repo, (loaded) => loaded.leases),
    () => DEFAULT_LEASE_LIMITS,
  );

// The lease on one claim of a run in flight, as status shows it.
type LeaseNote = {
  readonly item: string;
  readonly expiresAt: Option.Option<string>;
  readonly renewedAt: Option.Option<string>;
  readonly atRisk: Option.Option<string>;
};

const isGone = Predicate.isTagged("Gone");

// The runs of an issue or pull request a notification was about, by the
// repo's name and the number: their check, pending until its burst settles,
// and when they were last checked for one.
type NotifiedItem = {
  readonly repo: string;
  readonly number: number;
  pending: Option.Option<PendingTick>;
  lastChecked: Option.Option<DateTime.Utc>;
};

// How often the daemon looks for repos whose runs are due a validity check,
// unless a notification asks sooner.
const VALIDITY_POLL = Duration.seconds(30);

// When a schedule's pending event tick runs, if one is pending.
const eventDueAt = (repo: RepoState, schedule: FlowSchedule) =>
  Option.map(schedule.pending, (pending) =>
    eventTickAt(pending, schedule.lastEventTick, eventTickMinOf(repo)),
  );

// Marks the schedules an event is for as due, each by the event tick rules.
// A manual flow never ticks on a schedule, so no event ticks it either.
const markDue = (schedules: ReadonlyArray<FlowSchedule>, cause: string, at: DateTime.Utc) => {
  const ticking = schedules.filter((found) => Option.isSome(found.expression));

  for (const schedule of ticking) {
    schedule.pending = Option.some(noteEvent(schedule.pending, cause, at));
  }

  return ticking.length > 0;
};

// The personas this machine polls notifications for: each of github:'s logins
// whose events say so, or the implicit persona when there are none.
const notifiedPersonas = (machine: MachineConfig): ReadonlyArray<Persona> =>
  Option.match(Option.liftPredicate(machine.github, Arr.isReadonlyArrayNonEmpty), {
    onNone: () => [IMPLICIT],
    onSome: (logins) => logins.map((login): Persona => Option.some(login)),
  }).filter((persona) => eventsFor(machine, persona).notifications);

// How long a persona whose notifications poll failed waits to try again.
const NOTIFICATIONS_RETRY = Duration.minutes(5);

const formatOption = (at: Option.Option<DateTime.Utc>) => Option.map(at, DateTime.formatIso);

// The label PullRequest.merge needs before it merges: what an automatic trust
// asks of a pull request that brought a change.
const SHIP_LABEL = "auto:ship";

const sameTree = Option.makeEquivalence(Equivalence.String);

// Running on an older tree than its default branch's, which isn't trusted yet.
const stale = (repo: RepoState) => repo.status === "ready" && !sameTree(repo.latestTree, repo.tree);

// Waiting on trust: never loaded for it, or running on a tree since replaced.
const untrusted = (repo: RepoState) => repo.status === "untrusted" || stale(repo);

// What the daemon schedules from the enrolled repos: one added, removed or
// moved, or any of its settings changed, such as a flow turned on for a
// persona, the daemon must restart to schedule it anew.
const sameEnrolled = Schema.toEquivalence(Schema.Array(EnrolledRepo));

const sameLogins = Equivalence.Array(Equivalence.String);

// How a schedule names itself in the log: repo/flow, and @login for a persona.
const scheduleName = (repo: string, schedule: FlowSchedule) =>
  `${repo}/${schedule.handle.name}${Option.match(schedule.persona, { onNone: () => "", onSome: (login) => `@${login}` })}`;

// The roles a persona can give an account: the team's flows' roles, and its own picks.
const rolesOf = (own: PersonaRepo) =>
  Arr.dedupe([
    ...Object.values(own.teamFlows).flatMap((flow) => Object.keys(flow.agents ?? {})),
    ...Object.keys(own.own.roles ?? {}),
  ]);

const personaStatus = (own: PersonaRepo): PersonaStatus => ({
  ...Option.match(own.persona, { onNone: () => ({}), onSome: (persona) => ({ persona }) }),
  account: own.settings.account.name,
  ownAccount: Option.fromUndefinedOr(own.own.account),
  roles: rolesOf(own).map((role) => ({
    role,
    account: Option.fromUndefinedOr(own.own.roles?.[role]),
  })),
});

const checkoutChange = (missing: boolean) => {
  if (missing) {
    return "missing";
  }

  return "back";
};

const changedAction = (trusted: boolean) => {
  if (trusted) {
    return "trusted, restarting on it when idle";
  }

  return "not trusted, starting no new runs until chernabog trust";
};

// Why a run the hub finds running when it starts ends.
const INTERRUPTED_REASON =
  "the hub it ran under stopped, and its spoke with it; its phase repeats in a new run";

// What a run reaped with a journal the hub couldn't read lost (ADR 23,
// decision 3).
const UNREADABLE_JOURNAL =
  "its journal couldn't be read, so what its spoke reported last is lost, markers included";

// Why a daemon with a reload pending starts nothing.
const RELOADING =
  "a trusted .chernabog/ changed; the daemon starts no new runs until its runs end and it restarts on it";

// Why a draining daemon starts nothing.
const DRAINING =
  "chernabog was upgraded; the daemon is draining, starting no new runs until it restarts on the new version";

const SOONEST_MS = 200;
const LATEST_MS = 15_000;

// The finished runs status reports, newest first.
const RECENT_RUNS = 100;

// Every run in flight, whatever its repo, persona or flow.
const everyRun = { repo: Option.none(), persona: Option.none(), flow: Option.none() };

export const runDaemon = Effect.gen(function* () {
  const paths = homePaths((yield* Home).root);
  const fs = yield* FileSystem.FileSystem;
  yield* acquireLock(paths.engineLock, "daemon");
  // daemon.log, which turns over at the first write of each UTC day.
  const { log } = yield* dailyLogWriting(paths.daemonLog);
  const machine = yield* loadMachineConfig;
  const startedAt = yield* DateTime.now;

  const repos = yield* Effect.forEach(machine.repos, (enrolled, index) =>
    loadRepoState(machine, enrolled, index, startedAt),
  );

  for (const repo of repos) {
    const message = Option.match(repo.message, { onNone: () => "", onSome: (said) => `: ${said}` });

    const flows = Option.match(Option.liftPredicate(repo.flows, Arr.isReadonlyArrayNonEmpty), {
      onNone: () => "",
      onSome: (found) =>
        ` (flows: ${Arr.dedupe(found.map((flow) => flow.handle.name)).join(", ")})`,
    });

    yield* log(`${repo.name}: ${repo.status}${message}${flows}`);
  }

  if (machine.github.length > 0) {
    yield* log(`acting on GitHub as ${machine.github.join(", ")}`);
  }

  // Keeps daemon.log's rotations to 30 days, and daemon.out.log, the service
  // manager's, under its cap, the same way.
  yield* Effect.forkScoped(
    keepSweeping(
      Effect.all({
        emptied: capLog(paths.daemonOutLog, DAEMON_LOG_RETENTION.outLogMaxBytes),
        removed: sweepRotatedLogs(paths.daemonLog, DAEMON_LOG_RETENTION.maxAgeDays),
      }),
      {
        swept: ({ emptied, removed }) =>
          Effect.all([
            Effect.when(
              log(`logs: removed ${removed.join(", ")}, past retention`),
              Effect.succeed(removed.length > 0),
            ),
            Effect.when(
              log(`logs: emptied ${paths.daemonOutLog}, past its cap`),
              Effect.succeed(emptied),
            ),
          ]).pipe(Effect.asVoid),
        failed: (cause) => log(`logs: the retention sweep failed: ${String(cause)}`),
      },
    ),
  );

  // An upgrade rolls changes to the service unit out to an install from
  // before them, such as sending its output to daemon.out.log. Not being able
  // to is said, not fatal.
  yield* (yield* MachineCommands).RefreshServiceCommand().pipe(
    Effect.flatMap((refreshed) =>
      Effect.forEach(
        Option.toArray(refreshed.rewrote),
        (path) =>
          log(`service: rewrote ${path} for this chernabog; it applies from its next start`),
        { discard: true },
      ),
    ),
    Effect.catch((error) => log(`service: could not rewrite the unit: ${error.message}`)),
  );

  // Wakes the scheduling loop early, when an event makes a tick due.
  const wake = yield* Latch.make();

  // A change a run here made, in a repo by its name: every flow of it whose
  // persona ticks on local events is due once the event tick rules allow,
  // save those `spared` leaves to cron.
  const noteLocal = (
    repoName: string,
    cause: string,
    spared: (schedule: FlowSchedule) => boolean = () => false,
  ) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;

      const marked = repos
        .filter((repo) => repo.name === repoName || repo.enrolled.repo === repoName)
        .some((repo) =>
          markDue(
            repo.flows.filter(
              (schedule) => eventsFor(machine, schedule.persona).local && !spared(schedule),
            ),
            cause,
            now,
          ),
        );

      if (marked) {
        yield* wake.open;
      }
    });

  // Each repo's services, once per persona.
  const contexts = new Map<string, ReadonlyArray<PersonaContext>>();

  for (const repo of repos) {
    if (Option.isSome(repo.repo)) {
      contexts.set(repo.name, yield* buildPersonaContexts(repo.repo.value, machine));
    }
  }

  const handles = Arr.dedupe(repos.flatMap((repo) => repo.flows.map((flow) => flow.handle)));

  // What the runs module drives a tick through: the flows loaded here, each
  // with its persona's services, for their triggers, gates, item lookups,
  // stillValid and marker releases. Their workflows are registered in no
  // engine here: the hub runs no flow itself (ADR 23, decision 9), each run
  // executes in a spoke of its own.
  // The hub's spokes, once it has them: they are built over the runtime the
  // registry below makes, and the runs module ends a run's spoke through
  // them (ADR 23, decision 5). Before then no spoke is live.
  const hubSpokesHandle = yield* Ref.make(Option.none<Spokes>());

  const registry: FlowRegistry = {
    handles,
    // The hub's triggers read how this machine's runs ended (core's RunHistory).
    runHistory: true,
    sandboxes: repos.flatMap((repo) =>
      Option.toArray(repo.repo).flatMap((loaded) =>
        loaded.personas.map((own) => own.settings.sandbox?.name ?? "none"),
      ),
    ),
    services: (repoName, persona) =>
      Option.flatMap(Option.fromUndefinedOr(contexts.get(repoName)), (personas) =>
        servicesFrom(personas)(persona),
      ),
    spokes: {
      end: (runId, request) =>
        Effect.flatMap(Ref.get(hubSpokesHandle), (found) =>
          Option.match(found, {
            onNone: () => Effect.succeedNone,
            onSome: (live) => live.end(runId, request),
          }),
        ),
      forget: (runId) =>
        Effect.flatMap(Ref.get(hubSpokesHandle), (found) =>
          Option.match(found, {
            onNone: () => Effect.void,
            onSome: (live) => live.forget(runId),
          }),
        ),
    },
  };

  // The modules a process with an engine adds, over the daemon's own runtime,
  // state.db and the spokes' journals, which the hub reads and deletes. No
  // flow's workflow is registered: nothing here can execute one.
  const engine = yield* Layer.build(engineRuntime({ registry, flows: [], engine: EngineLive }));

  // Runs the hub's fold of a spoke's report and the fold position past it in
  // one state.db transaction (ADR 23, decision 3).
  const inOneUnitOfWork = yield* RunsModule.inOneUnitOfWork.pipe(Effect.provideContext(engine));

  // What releasing markers did, as the daemon logs it, whoever released them: a
  // run's ending (release-run-markers) or the sweep. A failure is logged the
  // first time it fails; status shows it until it succeeds.
  const logReleases = (releases: MarkerReleases) =>
    Effect.gen(function* () {
      for (const marker of releases.released) {
        yield* log(`released ${marker.name} for ${marker.runId}`);
      }

      for (const marker of releases.failed.filter((failed) => failed.attempts === 1)) {
        yield* log(
          `releasing ${marker.name} for ${marker.runId} failed: ${Option.getOrElse(marker.lastError, () => "")}; trying again`,
        );
      }

      for (const marker of releases.unreleasable) {
        yield* log(
          `can't release ${marker.name} for ${marker.runId}, a person must take it off: ${Option.getOrElse(marker.lastError, () => "")}`,
        );
      }
    });

  return yield* Effect.provideContext(
    Effect.gen(function* () {
      // What each run's ending released, logged as the sweep's is.
      yield* subscribeMarkerReleases(logReleases);

      // Keeps <home>/telemetry and the run logs to their retention, now and
      // once a day, on a fiber of its own; the logs through the engine's
      // commands, which read state.db. A failed sweep is logged, and the next
      // day's tries again; one failing never keeps the other from its turn.
      yield* Effect.forkScoped(
        daily<FileSystem.FileSystem | RunsCommands>([
          reported(sweepDayFolders(paths.telemetry, TELEMETRY_RETENTION), {
            swept: (removed) =>
              Effect.when(
                log(`telemetry: removed ${removed.join(", ")}, past retention`),
                Effect.succeed(removed.length > 0),
              ).pipe(Effect.asVoid),
            failed: (cause) => log(`telemetry: the retention sweep failed: ${String(cause)}`),
          }),
          reported(
            RunsCommands.use((runs) => runs.PruneRunLogsCommand()),
            {
              swept: ({ removed }) =>
                Effect.when(
                  log(`run logs: removed ${removed.map(shortRunId).join(", ")}, past retention`),
                  Effect.succeed(removed.length > 0),
                ).pipe(Effect.asVoid),
              failed: (cause) => log(`run logs: the retention sweep failed: ${String(cause)}`),
            },
          ),
        ]),
      );

      // Every run that ends, however it ended, is logged, and one that didn't
      // finish its work leaves its own flow to cron, so a trigger whose item
      // fails fast retries no faster. Subscribed before anything here can end
      // a run, so the endings below are told too.
      yield* subscribeRunEndings((finished) =>
        log(
          `finished ${finished.id} (${runLabel(finished)}): ${finished.status}: ${Option.getOrElse(finished.summary, () => "")}`,
        ).pipe(
          Effect.andThen(
            noteLocal(
              finished.repo,
              localCause(`${finished.flow} run ended`, Option.none()),
              (schedule) =>
                finished.status !== "done" &&
                schedule.handle.name === finished.flow &&
                samePersona(schedule.persona, finished.persona),
            ),
          ),
        ),
      );

      // Ends the run of a spoke that exited before it said how the run ended
      // (a crash, a SIGKILL from outside), as a hub's restart ends one
      // (ADR 23, decisions 2 and 7): interrupted, keeping its markers and
      // worktree, putting its issue back on its queue and letting go of its
      // claim ref, so a new run repeats its phase, with its agent's sessions
      // closed but a person's left open. Once its item's runs have ended so
      // `machine.silentExits` times in a row, it ends failed instead, so a
      // phase that crashes every time stops being offered and a person sees
      // why. The count is recorded with the ending, in state.db, so a
      // restart doesn't reset it, and a run of the item that ends any other
      // way does.
      const endSilentSpokeRun = (runId: RunId, exit: GroupExit) =>
        Effect.gen(function* () {
          const running = Option.filter(
            (yield* RunsQueries.use((runs) => runs.FindRunQuery({ runId }))).run,
            (run) => run.status === "running",
          );

          if (Option.isNone(running)) {
            return;
          }

          const before = (yield* RunsQueries.use((runs) => runs.ReadSilentExitsQuery({ runId })))
            .silentExits;

          const { ending, silentExits } = silentExitEnding(before, machine.silentExits);
          const silent = `its spoke ${describeExit(exit)} before it said how the run ended`;

          const reasons = {
            failed: `${silent}, ${silentExits} runs in a row of this item; it isn't repeated again until a person looks`,
            interrupted: `${silent} (${silentExits} of ${machine.silentExits} in a row); its phase is left for a new run to repeat`,
          };

          const reason = reasons[ending];

          yield* RunFlowsCommands.use((runs) =>
            runs.CancelRunCommand({
              target: CancelTarget.cases.ById.make({ asked: runId }),
              by: "chernabog",
              closeSessions: true,
              sparePersonSessions: true,
              endAs: Option.some({ ending, reason, silentExits }),
            }),
          );
        });

      // Ends a spoke's run once the spoke has exited, with the ending it
      // reported in its journal (ADR 23, decision 2), and lets the run's
      // ending delete the journal (discard-run-journal). A spoke that exited
      // before it said ends its run through endSilentSpokeRun (interrupted,
      // or failed once its item has done so too often in a row); one whose run
      // the hub already ended leaves it as it is, and one the hub ended for
      // an ending of its own (a cancel, a lost lease) leaves the run to
      // whoever asked, who ends it once the spoke is gone (decision 5).
      const endSpokeRun = (runId: RunId, exit: GroupExit, intended: Option.Option<RunStatus>) =>
        Effect.gen(function* () {
          yield* log(
            Option.match(intended, {
              onNone: () => `spoke for ${shortRunId(runId)} ${describeExit(exit)}`,
              onSome: (ending) =>
                `spoke for ${shortRunId(runId)} ${describeExit(exit)}, ended for its run to end ${ending}`,
            }),
          );

          if (Option.isSome(intended)) {
            return;
          }

          const said = (yield* RunFlowsQueries.use((runs) => runs.ReadSpokeEndingQuery({ runId })))
            .ending;

          if (Option.isNone(said)) {
            yield* endSilentSpokeRun(runId, exit);

            return;
          }

          yield* endAsSaid(runId, said, () => said.value);
        }).pipe(
          Effect.catchCause((cause) =>
            log(`could not end ${shortRunId(runId)} after its spoke exited: ${String(cause)}`),
          ),
        );

      const runsCommands = yield* RunsCommands;

      // Folds a spoke's report and its fold position in one state.db
      // transaction (ADR 23, decisions 3 and 8).
      const foldInSpokeState = foldInStateDb(inOneUnitOfWork, log);

      // Forgets a spoke's record once its run has ended (decision 7).
      const forgetSpoke = (runId: RunId) =>
        runsCommands
          .ForgetSpokeCommand({ runId })
          .pipe(
            Effect.catchCause((cause) =>
              log(`could not forget the spoke of ${shortRunId(runId)}: ${String(cause)}`),
            ),
          );

      // Ends a spoke past one of its bounds (ADR 23, decision 4): its run
      // fails, naming the bound, what was measured and the limit. Ending it
      // is a cancel's: SIGTERM to its group, SIGKILL after the grace, the
      // last fold, its journal deleted, and its agent sessions always
      // closed by their handles, since a session left running would go on
      // spending for a run that has ended. An attempt after the first, once
      // one couldn't end it, notes nothing in the run's log, which already
      // says the hub is ending it, and `hubSpokes` spaces them out.
      const endPastBound = (runId: RunId, breach: SpokeBreach, attempt: number) =>
        Effect.gen(function* () {
          const reason = breachSummary(breach);

          if (attempt === 1) {
            yield* log(`spoke for ${shortRunId(runId)} ${reason}; ending it`);
            yield* noteInRun(runId, `the hub ends this run's spoke: ${reason}`);
          }

          const ended = yield* RunFlowsCommands.use((runs) =>
            runs.CancelRunCommand({
              target: CancelTarget.cases.ById.make({ asked: runId }),
              by: "chernabog",
              closeSessions: true,
              endAs: Option.some({ ending: "failed", reason }),
            }),
          ).pipe(Effect.result);

          yield* log(
            Result.match(ended, {
              onSuccess: (done) =>
                [
                  `ended ${runId} (${runLabel(done.run)}) failed: ${Option.getOrElse(done.run.summary, () => reason)}`,
                  ...done.closedSessions.map(
                    (session) => `closed its ${session.launcher} session ${session.handle}`,
                  ),
                  ...done.leftForPerson,
                ].join("; "),
              onFailure: (error) =>
                `could not end ${shortRunId(runId)} past its bound (${reason}), attempt ${attempt}: ${error.message}; it is measured again in ${formatDuration(boundRetryAfter(attempt))}`,
            }),
          );

          return Result.isSuccess(ended);
        });

      // The session API (ADR 24): a run's agent sessions reach its routes
      // while the run's spoke lives, with tokens minted from the run's key,
      // which each spoke's hand-over carries. A hub that can't open it says
      // why and carries on; its spokes get no key, so their interactive
      // sessions refuse to start.
      const sessionApi = yield* openSessionApi({
        root: (yield* Home).root,
        isLive: (runId) =>
          Effect.map(Ref.get(hubSpokesHandle), (found) =>
            Option.exists(found, (live) => live.has(RunId.make(runId))),
          ),
        log,
        gateways: containerGateways(),
      }).pipe(
        Effect.asSome,
        Effect.catch((refused) =>
          log(`session API: ${refused.message}`).pipe(Effect.as(Option.none<SessionApi>())),
        ),
      );

      const spokes = yield* hubSpokes<
        | CommandBus
        | FileSystem.FileSystem
        | Home
        | RunFlowsCommands
        | RunFlowsQueries
        | RunsCommands
        | RunsQueries
      >({
        home: (yield* Home).root,
        variables: (yield* HostEnvironment).variables,
        log,
        reports: (runId, after) =>
          RunFlowsQueries.use((runs) => runs.ReadSpokeReportsQuery({ runId, after })).pipe(
            Effect.map((found) => found.reports),
            Effect.orDie,
          ),
        apply: foldInSpokeState,
        record: (spoke) =>
          RunsCommands.use((runs) => runs.RecordSpokeCommand(spoke)).pipe(
            Effect.catchCause((cause) =>
              log(`could not record the spoke of ${shortRunId(spoke.runId)}: ${String(cause)}`),
            ),
          ),
        intend: (runId, ending) =>
          RunsCommands.use((runs) => runs.IntendSpokeEndingCommand({ runId, ending })).pipe(
            Effect.catchCause((cause) =>
              log(`could not record the ending meant for ${shortRunId(runId)}: ${String(cause)}`),
            ),
          ),
        onExit: endSpokeRun,
        bounds: machine.spokes,
        onBound: endPastBound,
        sessionApi: (runId) =>
          Option.map(sessionApi, (api) => ({
            port: api.port,
            key: encodeRunKey(api.runKey(runId)),
          })),
      });

      // The runs module ends a run's spoke through these, from now on.
      yield* Ref.set(hubSpokesHandle, Option.some(spokes));

      // A run the hub ends while its spoke still runs (lost, superseded, a
      // person's), ends its spoke too: SIGTERM to its group, then SIGKILL
      // after the grace. A spoke that ended its run itself has exited first.
      // A spoke the hub ended for its run's ending is forgotten once that
      // ending is recorded.
      yield* subscribeRunEndings(
        (ended) =>
          Effect.all([spokes.stop(ended.id), spokes.forget(ended.id), forgetSpoke(ended.id)], {
            discard: true,
          }),
        "daemon/spoke-endings",
      );

      // The spokes of the hub before this one, which a spoke doesn't outlive
      // (ADR 23, decision 7), reaped before anything here ends or starts a
      // run: each still running is ended, once the hub has checked its PID
      // is still that spoke's, and what its journal holds is folded into
      // state.db from where the hub before left off. Their runs end below.
      const leftSpokes = (yield* (yield* RunsQueries).ListSpokesQuery({})).spokes;

      const unreadable = new Set(
        (yield* Effect.forEach(
          leftSpokes,
          (left) =>
            spokes.reap(left).pipe(
              Effect.tap((reaped) =>
                log(
                  [
                    `the spoke ${left.pid} of ${shortRunId(left.runId)} from the hub before ${reaped.process}`,
                    ...Option.toArray(
                      Option.liftPredicate(
                        "; its journal couldn't be read",
                        () => !reaped.journalRead,
                      ),
                    ),
                  ].join(""),
                ),
              ),
              Effect.map((reaped) => Option.liftPredicate(left.runId, () => !reaped.journalRead)),
            ),
          { concurrency: 8 },
        )).flatMap(Option.toArray),
      );

      // Runs in flight that started under an SDK this binary doesn't run go
      // to a person, released as a cancel releases them, rather than resume.
      for (const { reason, run } of (yield* (yield* RunsQueries).ListUnsupportedRunsQuery()).runs) {
        const ended = yield* RunFlowsCommands.use((runs) =>
          runs.CancelRunCommand({
            target: CancelTarget.cases.ById.make({ asked: run.id }),
            by: "chernabog",
            closeSessions: false,
            endAs: Option.some({ ending: "needs-human", reason }),
          }),
        ).pipe(Effect.result);

        yield* log(
          Result.match(ended, {
            onSuccess: (done) =>
              [
                `ended ${run.id} (${runLabel(run)}) for a person: ${reason}`,
                ...done.leftForPerson,
              ].join("; "),
            onFailure: (error) =>
              `could not end ${run.id} (${runLabel(run)}), which ${reason}: ${error.message}`,
          }),
        );
      }

      for (const repo of repos) {
        if (Option.isSome(repo.repo)) {
          yield* adoptRuns(repo.repo.value);
        }
      }

      // Every run this hub finds running was a spoke's of the hub before it.
      // One that hub meant an ending for (a cancel, a lost lease, a bound)
      // ends as it meant; any other ends as interrupted, keeping what it put
      // on its item and letting go of its claim ref, and its phase repeats in
      // a new run once the trigger reports its item again (decision 7).
      const meant = new Map(
        leftSpokes.flatMap((left) =>
          Option.toArray(Option.map(left.ending, (ending) => [left.runId, ending] as const)),
        ),
      );

      const leftRunning = yield* RunsQueries.use((runs) => runs.ListActiveRunsQuery(everyRun));

      for (const run of leftRunning.runs) {
        const lost = Option.match(
          Option.liftPredicate(run.id, (id) => unreadable.has(id)),
          { onNone: () => "", onSome: () => `; ${UNREADABLE_JOURNAL}` },
        );

        // A run nobody meant an ending for closes its agent's sessions: the
        // spoke that owned them is dead, so nobody watches them, and the run
        // that repeats the phase would work beside them (#665). A session a
        // person works in stays open.
        const request = Option.getOrElse(Option.fromUndefinedOr(meant.get(run.id)), () => ({
          by: "chernabog",
          closeSessions: true,
          endAs: Option.some({ ending: "interrupted" as const, reason: INTERRUPTED_REASON }),
        }));

        const endAs = Option.map(request.endAs, (as) => ({ ...as, reason: `${as.reason}${lost}` }));
        const ending = endingOf(request);

        yield* RunFlowsCommands.use((runs) =>
          runs.CancelRunCommand({
            target: CancelTarget.cases.ById.make({ asked: run.id }),
            by: request.by,
            closeSessions: request.closeSessions,
            // A person's own cancel, meant before the hub stopped, closes what
            // it asked to.
            sparePersonSessions: !meant.has(run.id),
            endAs,
          }),
        ).pipe(
          Effect.map((done) =>
            [
              `ended ${run.id} (${runLabel(run)}) as ${ending}: ${Option.getOrElse(done.run.summary, () => ending)}`,
              ...done.closedSessions.map(
                (session) => `closed its ${session.launcher} session ${session.handle}`,
              ),
              ...done.leftForPerson,
            ].join("; "),
          ),
          Effect.catch((error) =>
            Effect.succeed(
              `could not end ${run.id} (${runLabel(run)}) as ${ending}: ${error.message}`,
            ),
          ),
          Effect.flatMap(log),
        );
      }

      // Their records are done with: a run ended above forgot its own as it
      // ended; one that had ended before is forgotten here.
      for (const left of leftSpokes) {
        yield* forgetSpoke(left.runId);
      }

      // The journals of runs that have ended, which a crash left before their
      // ending's reaction deleted them.
      const swept = yield* (yield* RunFlowsCommands).SweepJournalsCommand();

      for (const runId of swept.swept) {
        yield* log(`deleted the journal of ${runId}, which had ended`);
      }

      // The containers labelled with a run that has ended, which a session's
      // shim or the runtime's VM dying left running (ADR 24, decision 9): now,
      // and every minute after, on a fiber of its own. A runtime that can't
      // answer is logged when what it says changes, not every minute.
      const containerFailures = yield* Ref.make<ReadonlyMap<string, string>>(new Map());

      const sweepContainers = Effect.gen(function* () {
        const sweptContainers = yield* (yield* RunFlowsCommands).SweepContainersCommand();

        for (const removed of sweptContainers.removed) {
          yield* log(
            `removed ${removed.runtime} container ${removed.id} of ${shortRunId(removed.runId)}, which had ended`,
          );
        }

        const before = yield* Ref.get(containerFailures);

        const now = new Map(
          sweptContainers.failed.map((failed) => [failed.runtime, failed.message]),
        );

        for (const [runtime, message] of now) {
          if (before.get(runtime) !== message) {
            yield* log(`sweeping ${runtime} containers failed: ${message}`);
          }
        }

        yield* Ref.set(containerFailures, now);
      }).pipe(Effect.catchCause((cause) => log(`sweeping containers failed: ${String(cause)}`)));

      // The first sweep too, so a runtime that hangs rather than failing
      // doesn't hold the daemon's start for its timeout.
      yield* Effect.forkScoped(
        sweepContainers.pipe(
          Effect.andThen(
            Effect.forever(Effect.sleep("1 minute").pipe(Effect.andThen(sweepContainers))),
          ),
        ),
      );

      // What finished work left on disk (#926), swept, or with `dryRun` only
      // listed: its worktrees, and the snapshots of .chernabog/ nothing runs
      // from. Each removal is logged with the disk it held, and each failure,
      // for a person. One sweep at a time: a `gc` asked during the hourly
      // sweep waits for it, rather than both removing the same worktree.
      const sweeping = yield* Semaphore.make(1);

      const sweepFinished = (dryRun: boolean) =>
        Effect.gen(function* () {
          const commands = yield* RunFlowsCommands;
          const worktrees = yield* commands.ReapWorktreesCommand({ dryRun });
          const snapshots = yield* commands.SweepSnapshotsCommand({ dryRun });

          for (const removed of worktrees.removed.filter(() => !dryRun)) {
            yield* log(
              `removed worktree ${removed.path} (${formatBytes(removed.bytes)}): ${removed.describe} is done`,
            );
          }

          for (const failed of worktrees.failed) {
            yield* log(`sweeping ${failed.repo}'s worktrees failed: ${failed.message}`);
          }

          for (const removed of snapshots.removed.filter(() => !dryRun)) {
            yield* log(
              `removed snapshot ${removed.name} (${formatBytes(removed.bytes)}), which nothing runs from`,
            );
          }

          for (const failed of snapshots.failed) {
            yield* log(`sweeping snapshot ${failed.name} failed: ${failed.message}`);
          }

          return { worktrees, snapshots };
        }).pipe(sweeping.withPermits(1));

      // At start and every hour after, on a fiber of its own; a failure is
      // logged hourly until it clears.
      const sweepFinishedWork = sweepFinished(false).pipe(
        Effect.asVoid,
        Effect.catchCause((cause) => log(`sweeping finished work failed: ${String(cause)}`)),
      );

      yield* Effect.forkScoped(
        sweepFinishedWork.pipe(
          Effect.andThen(
            Effect.forever(Effect.sleep("1 hour").pipe(Effect.andThen(sweepFinishedWork))),
          ),
        ),
      );

      const reloadPending = yield* Ref.make(false);
      // Set once chernabog's binary changes under the daemon: it starts no new
      // runs, and restarts on the new binary once none is executing.
      const draining = yield* Ref.make(false);

      // Sets a reload pending or the daemon draining, and tells the /events
      // stream's clients the first time.
      const reloading = (flag: Ref.Ref<boolean>, reason: DaemonReloading["reason"]) =>
        Effect.gen(function* () {
          if (yield* Ref.getAndSet(flag, true)) {
            return;
          }

          const at = DateTime.formatIso(yield* DateTime.now);

          yield* broadcastDaemonEvents([
            DaemonReloading.make({ eventId: `daemon:${reason}:${at}`, reason, at }),
          ]);
        });

      const executable = yield* watchedExecutable;

      const startedAs = yield* Option.match(executable, {
        onNone: () => Effect.succeedNone,
        onSome: fileIdentity,
      });

      const reloaded = yield* Deferred.make<true>();

      const active = RunsQueries.use((runs) => runs.ListActiveRunsQuery(everyRun)).pipe(
        Effect.map((found) => found.runs),
      );

      // Each run in flight whose stillValid keeps failing: how often in a
      // row, and why. Status shows them; the runs carry on.
      const checkFailures = new Map<string, CheckFailures>();

      // Ends a run whose work item went as superseded, released as a cancel
      // releases it; its agent sessions stay open. What its spoke has
      // reported is folded first, so its ending names the step it was in.
      const supersede = (run: ActiveRun, reason: string) =>
        spokes.fold(run.id).pipe(
          Effect.andThen(
            RunFlowsCommands.use((runs) =>
              runs.CancelRunCommand({
                target: CancelTarget.cases.ById.make({ asked: run.id }),
                by: "chernabog",
                closeSessions: false,
                endAs: Option.some({ ending: "superseded", reason }),
              }),
            ),
          ),
          Effect.result,
          Effect.flatMap((ended) =>
            log(
              Result.match(ended, {
                onSuccess: (done) =>
                  [
                    `superseded ${run.id} (${runLabel(run)}): ${Option.getOrElse(done.run.summary, () => reason)}`,
                    ...done.leftForPerson,
                  ].join("; "),
                onFailure: (error) =>
                  `could not end ${run.id} (${runLabel(run)}) as superseded (${reason}): ${error.message}`,
              }),
            ),
          ),
        );

      // A check that failed: logged when the run's checks start failing, and
      // counted for status. The run carries on.
      const noteFailure = (run: ActiveRun, message: string) =>
        Effect.gen(function* () {
          const previous = Option.fromUndefinedOr(checkFailures.get(run.id));
          checkFailures.set(run.id, noteCheckFailure(previous, message));

          if (Option.isNone(previous)) {
            yield* log(
              `${run.id} (${runLabel(run)}): stillValid failed: ${message}; the run carries on`,
            );
          }
        });

      // The leases of each run in flight, as their last check found them, and
      // when this daemon last renewed each run's.
      const leaseNotes = new Map<string, ReadonlyArray<LeaseNote>>();
      const leasesRenewed = new Map<string, DateTime.Utc>();

      // Ends a run whose lease someone else took over as lost. What it left on
      // the item, worktree included, stays for whoever took it over. What its
      // spoke has reported is folded first.
      const loseRun = (run: ActiveRun, reason: string) =>
        spokes.fold(run.id).pipe(
          Effect.andThen(
            RunFlowsCommands.use((runs) =>
              runs.CancelRunCommand({
                target: CancelTarget.cases.ById.make({ asked: run.id }),
                by: "chernabog",
                closeSessions: false,
                endAs: Option.some({ ending: "lost", reason }),
              }),
            ),
          ),
          Effect.result,
          Effect.flatMap((ended) =>
            log(
              Result.match(ended, {
                onSuccess: (done) =>
                  `lost ${run.id} (${runLabel(run)}): ${Option.getOrElse(done.run.summary, () => reason)}`,
                onFailure: (error) =>
                  `could not end ${run.id} (${runLabel(run)}) as lost (${reason}): ${error.message}`,
              }),
            ),
          ),
          Effect.tap(() =>
            Effect.sync(() => {
              leaseNotes.delete(run.id);
              leasesRenewed.delete(run.id);
            }),
          ),
        );

      // Checks, or renews, a run's leases: whether it still holds its work. A
      // run that lost it ends as lost; a check that fails leaves the
      // lease at risk, and the run running.
      const checkLeases = (run: ActiveRun, renew: Option.Option<Duration.Duration>) =>
        Effect.gen(function* () {
          // What its spoke has reported is folded first, so the claims checked
          // are the ones it holds: a claim it took since the last fold, and
          // another run took over, is lost, not missing (the item then reads
          // as gone, and the run would be superseded instead).
          yield* spokes.fold(run.id);

          const found = yield* (yield* RunFlowsCommands).CheckRunLeasesCommand({
            runId: run.id,
            renew,
          });

          const known = leaseNotes.get(run.id) ?? [];

          yield* RunLeases.match(found, {
            // A check that can't read a lease says nothing of when it runs
            // out, which its last renewal did.
            Held: ({ leases }) =>
              Effect.sync(() => {
                leaseNotes.set(
                  run.id,
                  leases.map((lease) => {
                    const before = Option.fromUndefinedOr(
                      known.find((note) => note.item === lease.item),
                    );

                    return {
                      ...lease,
                      expiresAt: Option.orElse(lease.expiresAt, () =>
                        Option.flatMap(before, (note) => note.expiresAt),
                      ),
                      renewedAt: Option.orElse(lease.renewedAt, () =>
                        Option.flatMap(before, (note) => note.renewedAt),
                      ),
                      atRisk: Option.none(),
                    };
                  }),
                );
              }),
            Lost: ({ reason }) => loseRun(run, reason),
            CheckFailed: ({ message }) =>
              Effect.sync(() => {
                leaseNotes.set(
                  run.id,
                  known.map((lease) => ({ ...lease, atRisk: Option.some(message) })),
                );
              }),
            Unchecked: () => Effect.void,
          });

          return !Predicate.isTagged(found, "Lost");
        });

      // Why a parked run ends, for its summary.
      const PARKED_REASON =
        "it waits on a person or another system: its record carries the wait, and a later run takes it up";

      // Ends every run parked on a signal, as a CI job's run ends at its park
      // (ADR 0021, decision 4): its record says where its item is, and the
      // flow's trigger offers the item as work a run may start once what it
      // waits on settles, here, on another machine or in CI. What it left on
      // the item stays for that run; its claim ref goes, so that run may be
      // anywhere.
      const endParked = Effect.gen(function* () {
        // A spoke's park ends its run once the spoke has exited, from what it
        // reported: only a run with no live spoke is ended here.
        for (const run of (yield* active).filter(
          (found) => found.parked && !spokes.has(found.id),
        )) {
          yield* RunFlowsCommands.use((runs) =>
            runs.CancelRunCommand({
              target: CancelTarget.cases.ById.make({ asked: run.id }),
              by: "chernabog",
              closeSessions: false,
              endAs: Option.some({ ending: "ended-at-park", reason: PARKED_REASON }),
            }),
          ).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                leaseNotes.delete(run.id);
                leasesRenewed.delete(run.id);
              }),
            ),
            Effect.as(`ended ${run.id} (${runLabel(run)}) at its park`),
            Effect.catchTag("RunNotParked", () =>
              Effect.succeed(`left ${run.id} (${runLabel(run)}) running: a signal woke it`),
            ),
            Effect.catch((error) =>
              Effect.succeed(
                `could not end ${run.id} (${runLabel(run)}) at its park: ${error.message}`,
              ),
            ),
            Effect.flatMap(log),
          );
        }
      }).pipe(Effect.catchCause((cause) => log(`ending parked runs failed: ${String(cause)}`)));

      // Renews the leases of every run in flight whose renewal is due, in
      // every repo, paused or draining included: a run in flight still holds
      // its work. A run parked on a signal ends at its park (endParked), so
      // every lease lasts leaseTtl.
      const renewLeases = Effect.gen(function* () {
        const now = yield* DateTime.now;

        for (const run of yield* active) {
          const limits = Option.match(
            Option.fromUndefinedOr(repos.find((repo) => repo.name === run.repo)),
            { onNone: () => DEFAULT_LEASE_LIMITS, onSome: leasesOf },
          );

          if (
            !renewalDue(Option.fromUndefinedOr(leasesRenewed.get(run.id)), limits.renewEvery, now)
          ) {
            continue;
          }

          leasesRenewed.set(run.id, now);
          yield* checkLeases(run, Option.some(limits.ttl));
        }
      }).pipe(Effect.catchCause((cause) => log(`renewing runs' leases failed: ${String(cause)}`)));

      // Asks whether a run still holds its work item, and whether the item is
      // still valid: a run whose claim another run took over ends as lost,
      // and one whose item went as superseded. Whether the run carries on.
      const checkRun = (run: ActiveRun) =>
        Effect.gen(function* () {
          if (!(yield* checkLeases(run, Option.none()))) {
            return false;
          }

          const found = yield* (yield* RunFlowsQueries).CheckRunValidityQuery({ runId: run.id });

          if (!Predicate.isTagged(found, "CheckFailed")) {
            checkFailures.delete(run.id);
          }

          yield* RunValidity.match(found, {
            CheckFailed: ({ message }) => noteFailure(run, message),
            // Its claim may have been taken over since its leases were
            // checked: a run that lost its item ends as lost, not superseded.
            Gone: ({ reason }) =>
              Effect.gen(function* () {
                if (yield* checkLeases(run, Option.none())) {
                  yield* supersede(run, reason);
                }
              }),
            Valid: () => Effect.void,
            Unchecked: () => Effect.void,
          });

          return !isGone(found);
        });

      const tick = (repo: RepoState, schedule: FlowSchedule, options: TickOptions) =>
        Effect.gen(function* () {
          const { handle, own: settings, persona } = schedule;
          const ref = { repo: repo.name, flow: handle.name, persona };

          if (yield* Ref.get(draining)) {
            return { started: [], skipped: Option.some(DRAINING) } satisfies TickResult;
          }

          // A reload restarts the hub once no spoke is live, so it starts no
          // new one meanwhile (ADR 23, decision 7).
          if (yield* Ref.get(reloadPending)) {
            return { started: [], skipped: Option.some(RELOADING) } satisfies TickResult;
          }

          // Not knowing whether a repo is paused starts nothing in it.
          const paused = yield* Option.match(
            Option.liftPredicate(options, () => options.gates),
            {
              onNone: () => Effect.succeed(Result.succeed(false)),
              onSome: () =>
                Effect.result(
                  EnrollmentQueries.use((enrollment) => enrollment.ListPausedReposQuery()).pipe(
                    Effect.map((found) => found.repos.includes(RepoSlug.make(repo.enrolled.repo))),
                  ),
                ),
            },
          );

          if (Result.isFailure(paused)) {
            const reason = `could not tell whether it is paused: ${paused.failure.message}`;
            yield* RunsCommands.use((runs) =>
              runs.RecordSkipCommand({ ...ref, itemKey: Option.none(), reason }),
            );

            return { started: [], skipped: Option.some(reason) } satisfies TickResult;
          }

          const plan = yield* (yield* RunFlowsCommands).PlanTickCommand({
            flow: ref,
            gates: options.gates,
            item: options.item,
            conditions: {
              enabled: settings.enabled,
              flowOff: flowOff(settings, handle.name),
              paused: paused.success,
              quietHours: machine.quietHours,
              activeHours: settings.activeHours,
            },
            concurrency: {
              flow: Option.getOrElse(
                Option.flatMap(Record.get(settings.flows, handle.name), (found) =>
                  Option.fromUndefinedOr(found.concurrency),
                ),
                () => handle.flow.concurrency ?? 1,
              ),
              machine: machine.concurrency,
            },
          });

          for (const routed of Option.toArray(plan.routed)) {
            schedule.lastTick = Option.some(yield* DateTime.now);
            schedule.lastCause = Option.some(options.cause);
            schedule.queued = routed.queued;
            schedule.elsewhere = routed.elsewhere;
            schedule.waiting = routed.waiting;
          }

          const started: Array<RunView> = [];
          let skipped = plan.skipped;

          for (const item of plan.start) {
            // The flow's own gate holds back every item left this tick, not only this one.
            const gated = yield* Option.match(
              Option.liftPredicate(options, () => options.gates),
              {
                onNone: () => Effect.succeedNone,
                onSome: () =>
                  RunFlowsCommands.use((runs) =>
                    runs.GateFlowCommand({ flow: ref, itemKey: item.key }),
                  ).pipe(Effect.map((found) => found.held)),
              },
            );

            if (Option.isSome(gated)) {
              skipped = gated;
              break;
            }

            // Recorded, with its execution attached, before its spoke is
            // spawned: only the tick that recorded it starts one (ADR 23,
            // decision 2), and a crash between leaves a run the next hub
            // ends as interrupted.
            const outcome = yield* (yield* RunFlowsCommands).StartSpokeRunCommand({
              flow: ref,
              item,
            });

            for (const run of Option.toArray(Option.filter(outcome.run, () => outcome.started))) {
              const handedOver = yield* spokes
                .start({
                  runId: run.id,
                  run,
                  repo: repo.name,
                  checkout: repo.enrolled.path,
                  flow: handle.name,
                  persona,
                  item,
                  tree: repo.tree,
                })
                .pipe(Effect.result);

              if (Result.isFailure(handedOver)) {
                yield* log(`could not start ${run.id} (${runLabel(run)}): ${handedOver.failure}`);
                yield* RunsCommands.use((runs) =>
                  runs.FinishRunCommand({
                    runId: run.id,
                    status: "failed",
                    summary: handedOver.failure,
                  }),
                ).pipe(Effect.ignore);
                continue;
              }

              yield* log(`started ${run.id} (${runLabel(run)})`);
              started.push(run);
            }
          }

          return {
            started: started.map((run) => run.id),
            skipped,
          } satisfies TickResult;
        }).pipe(
          Effect.catchCause((cause) =>
            log(`${scheduleName(repo.name, schedule)}: tick failed: ${String(cause)}`).pipe(
              Effect.as({ started: [], skipped: Option.some("tick failed") } satisfies TickResult),
            ),
          ),
          // Told to the /events stream's clients, whatever it did.
          Effect.tap((result) =>
            Effect.gen(function* () {
              const at = DateTime.formatIso(yield* DateTime.now);

              yield* broadcastDaemonEvents([
                TickRan.make({
                  eventId: `${scheduleName(repo.name, schedule)}:ticked:${at}`,
                  repo: repo.name,
                  flow: schedule.handle.name,
                  persona: schedule.persona,
                  cause: options.cause,
                  started: result.started,
                  skipped: result.skipped,
                  queued: schedule.queued,
                  at,
                }),
              ]);
            }),
          ),
        );

      // A repo whose flows may run: loaded, and its default branch still on the
      // trusted tree. Its services, as each persona.
      const runnable = (repo: RepoState) =>
        Option.filter(
          repo.repo,
          () => repo.status === "ready" && sameTree(repo.latestTree, repo.tree),
        ).pipe(
          Option.flatMap(() =>
            Option.map(Option.fromUndefinedOr(contexts.get(repo.name)), (personas) => ({
              contextFor: servicesFrom(personas),
            })),
          ),
        );

      // The sweep behind the markers' release on RunFinished
      // (release-run-markers), logged as that is: tries releases that failed
      // again once their backoff is up, and releases what an ending left
      // untried once the grace after it ended is up, as when a crash came
      // between its commit and its reaction. It leaves an untried marker to
      // its run's ending until then, so the two never release one at once.
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.gen(function* () {
            yield* logReleases(yield* (yield* RunFlowsCommands).ReleaseMarkersCommand());

            yield* Effect.sleep("5 seconds");
          }).pipe(
            Effect.catchCause((cause) =>
              log(`releasing markers failed: ${String(cause)}`).pipe(
                Effect.andThen(Effect.sleep("5 seconds")),
              ),
            ),
          ),
        ),
      );

      // Runs each flow's trigger when its schedule comes due.
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.gen(function* () {
            yield* wake.close;
            const now = yield* DateTime.now;
            const ticking = !(yield* Ref.get(draining)) && !(yield* Ref.get(reloadPending));

            for (const repo of repos.filter(() => ticking)) {
              const ready = runnable(repo);

              if (Option.isNone(ready)) {
                continue;
              }

              for (const schedule of repo.flows) {
                const due = (at: Option.Option<DateTime.Utc>) =>
                  Option.exists(at, (next) => DateTime.isLessThanOrEqualTo(next, now));

                const cron = due(schedule.next);
                const event = due(eventDueAt(repo, schedule));

                if (!cron && !event) {
                  continue;
                }

                // Cron's tick reads the same state an event's would, so it covers what's pending.
                const cause = Option.getOrElse(
                  Option.map(
                    Option.filter(schedule.pending, () => !cron),
                    causeOf,
                  ),
                  () => "cron",
                );

                if (cron) {
                  schedule.next = Option.flatMap(schedule.expression, (expression) =>
                    nextTick(expression, now),
                  );
                } else {
                  schedule.lastEventTick = Option.some(now);
                }

                schedule.pending = Option.none();
                const context = ready.value.contextFor(schedule.persona);

                if (Option.isNone(context)) {
                  continue;
                }

                const result = yield* tick(repo, schedule, {
                  gates: true,
                  item: Option.none(),
                  cause,
                });

                if (Option.isSome(result.skipped)) {
                  yield* log(
                    `${scheduleName(repo.name, schedule)}: skipped: ${result.skipped.value}`,
                  );
                }
              }
            }

            const dueIn = repos
              .flatMap((repo) =>
                repo.flows.flatMap((flow) => [
                  ...Option.toArray(flow.next),
                  ...Option.toArray(eventDueAt(repo, flow)),
                ]),
              )
              .map((next) => DateTime.toEpochMillis(next) - DateTime.toEpochMillis(now));

            // An event that makes a tick due wakes the loop before the sleep is out.
            yield* Effect.timeoutOrElse(wake.await, {
              duration: Math.max(SOONEST_MS, Math.min(LATEST_MS, ...dueIn)),
              orElse: () => Effect.void,
            });
          }),
        ),
      );

      // When each repo's runs were last checked, by its name.
      const validityChecked = new Map<string, DateTime.Utc>();
      const validityWake = yield* Latch.make();

      // Each issue or pull request a notification was about, by repo name
      // and number: its runs' check, pending until the burst settles, and
      // when they were last checked for one. Checks for one item are
      // limits.eventTickMin apart, as a flow's event ticks are.
      const notifiedItems = new Map<string, NotifiedItem>();

      const tickMinOf = (item: NotifiedItem) =>
        Option.match(Option.fromUndefinedOr(repos.find((repo) => repo.name === item.repo)), {
          onNone: () => DEFAULT_EVENT_TICK_MIN,
          onSome: eventTickMinOf,
        });

      // When a notified item's runs are checked, if a check is pending.
      const notifiedDueAt = (item: NotifiedItem) =>
        Option.map(item.pending, (pending) =>
          eventTickAt(pending, item.lastChecked, tickMinOf(item)),
        );

      // Asks for the runs of the item news is about to be checked soon; news
      // about no item waits for the interval. Whether it marked any.
      const checkSoon = (news: NotificationNews, now: DateTime.Utc) =>
        Option.match(news.item, {
          onNone: () => false,
          onSome: (number) => {
            const about = repos.filter(
              (candidate) => candidate.enrolled.repo.toLowerCase() === news.repo.toLowerCase(),
            );

            for (const repo of about) {
              const key = `${repo.name}#${number}`;

              const item = notifiedItems.get(key) ?? {
                repo: repo.name,
                number,
                pending: Option.none(),
                lastChecked: Option.none(),
              };

              item.pending = Option.some(noteEvent(item.pending, news.cause, now));
              notifiedItems.set(key, item);
            }

            return about.length > 0;
          },
        });

      // Checks the runs in flight, executing or parked, of each repo whose
      // flows may run, once its limits.validityEvery comes round, and the
      // runs of each item a notification was about, once it's due. A run
      // whose item went ends as superseded; a check that fails leaves it running.
      const checkValidity = Effect.gen(function* () {
        const now = yield* DateTime.now;

        // The notified items due now, taken before anything here can fail:
        // a pass that fails leaves none of them due, so the loop never spins
        // on one. The interval, or the next notification, checks it again.
        const notified: Array<NotifiedItem> = [];

        for (const [key, item] of notifiedItems) {
          if (Option.exists(notifiedDueAt(item), (due) => DateTime.isLessThanOrEqualTo(due, now))) {
            item.pending = Option.none();
            item.lastChecked = Option.some(now);
            notified.push(item);
          } else if (
            // Forgotten once eventTickMin has passed since its last check:
            // the next notification about it is checked as soon as it settles.
            Option.isNone(item.pending) &&
            Option.exists(item.lastChecked, (last) =>
              DateTime.isLessThanOrEqualTo(DateTime.addDuration(last, tickMinOf(item)), now),
            )
          ) {
            notifiedItems.delete(key);
          }
        }

        const running = yield* active;
        const checked = new Set<string>();
        const checking = repos.filter((candidate) => Option.isSome(runnable(candidate)));

        for (const repo of checking) {
          const last = Option.fromUndefinedOr(validityChecked.get(repo.name));

          if (!validityDue(last, validityEveryOf(repo), now)) {
            continue;
          }

          validityChecked.set(repo.name, now);

          for (const run of running.filter((found) => found.repo === repo.name)) {
            checked.add(run.id);
            yield* checkRun(run);
          }
        }

        for (const item of notified) {
          const about = running.filter(
            (run) =>
              run.repo === item.repo &&
              checking.some((repo) => repo.name === run.repo) &&
              !checked.has(run.id) &&
              runIsAbout(run, item.number),
          );

          for (const run of about) {
            checked.add(run.id);
            yield* checkRun(run);
          }
        }

        // A run that ended has no checks left to fail, and no leases.
        for (const runId of checkFailures.keys()) {
          if (!running.some((run) => run.id === runId)) {
            checkFailures.delete(runId);
          }
        }

        for (const runId of [...leaseNotes.keys(), ...leasesRenewed.keys()]) {
          if (!running.some((run) => run.id === runId)) {
            leaseNotes.delete(runId);
            leasesRenewed.delete(runId);
          }
        }
      }).pipe(
        Effect.catchCause((cause) => log(`checking runs' work items failed: ${String(cause)}`)),
      );

      // Until the next notified item's check is due, or VALIDITY_POLL (or a
      // repo's limits.validityEvery or leaseRenewEvery, if sooner) at the latest.
      const untilNextCheck = Effect.map(DateTime.now, (now) =>
        Arr.reduce(
          [...notifiedItems.values()],
          Arr.reduce(repos, VALIDITY_POLL, (soonest, repo) =>
            Duration.min(soonest, Duration.min(validityEveryOf(repo), leasesOf(repo).renewEvery)),
          ),
          (soonest, item) =>
            Option.match(notifiedDueAt(item), {
              onNone: () => soonest,
              onSome: (at) =>
                Duration.min(soonest, Duration.max(Duration.zero, DateTime.distance(now, at))),
            }),
        ),
      );

      yield* Effect.forkScoped(
        Effect.forever(
          Effect.gen(function* () {
            yield* validityWake.close;
            yield* endParked;
            yield* renewLeases;
            yield* checkValidity;
            yield* Effect.timeoutOrElse(validityWake.await, {
              duration: yield* untilNextCheck,
              orElse: () => Effect.void,
            });
          }),
        ),
      );

      // Each persona's notifications poll, and why it fails, if it does.
      const notifications = new Map<string, Option.Option<string>>();

      // Makes a persona's flows in the repo news is about due.
      const markNews = (persona: Persona, news: NotificationNews, now: DateTime.Utc) =>
        repos
          .filter((repo) => repo.enrolled.repo.toLowerCase() === news.repo.toLowerCase())
          .map((repo) =>
            markDue(
              repo.flows.filter((schedule) => samePersona(schedule.persona, persona)),
              news.cause,
              now,
            ),
          )
          .some(Boolean);

      // Polls a persona's GitHub notifications as often as GitHub asks, and makes
      // the flows it runs in a repo a notification is about due. A poll that
      // fails is shown in status, with its fix, and tried again later; its
      // flows go on ticking on cron.
      const pollNotifications = (persona: Persona) =>
        Effect.gen(function* () {
          const key = Option.getOrElse(persona, () => "");

          const who = Option.match(persona, {
            onNone: () => "",
            onSome: (named) => ` for ${named}`,
          });

          const cursor = yield* Ref.make({
            lastModified: Option.none<string>(),
            since: DateTime.formatIso(startedAt),
          });

          notifications.set(key, Option.none());

          const pollOnce = Effect.gen(function* () {
            const slugs = repos
              .filter((repo) => Option.isSome(runnable(repo)))
              .map((repo) => repo.enrolled.repo);

            const polled = yield* Effect.result(
              (yield* NotificationsQueries).PollNotificationsQuery({
                persona,
                cursor: yield* Ref.get(cursor),
                repos: slugs,
              }),
            );

            if (Result.isFailure(polled)) {
              // Logged once, when it starts failing; status shows it meanwhile.
              if (!Option.exists(Option.fromUndefinedOr(notifications.get(key)), Option.isSome)) {
                yield* log(`notifications${who}: ${polled.failure.message}`);
              }

              notifications.set(key, Option.some(polled.failure.message));

              return Duration.toMillis(NOTIFICATIONS_RETRY);
            }

            notifications.set(key, Option.none());
            yield* Ref.set(cursor, {
              lastModified: polled.success.lastModified,
              since: polled.success.since,
            });

            const now = yield* DateTime.now;
            const marked = polled.success.news.map((news) => markNews(persona, news, now));

            // News about an issue or pull request may be its runs' work item going.
            const checking = polled.success.news.map((news) => checkSoon(news, now));

            if (checking.some(Boolean)) {
              yield* validityWake.open;
            }

            if (marked.some(Boolean)) {
              yield* wake.open;
            }

            return polled.success.pollIntervalMs;
          });

          return yield* Effect.forever(pollOnce.pipe(Effect.flatMap(Effect.sleep)));
        });

      for (const persona of notifiedPersonas(machine)) {
        yield* Effect.forkScoped(pollNotifications(persona));
      }

      // A desktop notification for a repo whose new tree waits on a person's
      // trust, once per repo and tree.
      const notifyUntrusted = yield* untrustedNotices;

      // Restarts the daemon on a repo's trusted tree, only the first time it does.
      const reloadOn = (repo: RepoState, tree: string) =>
        Effect.gen(function* () {
          const claim = yield* (yield* TrustCommands).ClaimReloadCommand({
            repo: RepoSlug.make(repo.enrolled.repo),
            tree,
          });

          if (claim.first) {
            yield* reloading(reloadPending, "reload-pending");
          }
        });

      // A repo that opted in (autoTrust.fromRepo) has a new tree trusted with no
      // person when AutoTrust's rule holds (#924); whether it did is answered, and
      // what was found is logged either way. Whatever fails leaves the tree for a
      // person, never trusts it.
      const trustAutomatically = (repo: RepoState, tree: string) =>
        Effect.gen(function* () {
          if (repo.enrolled.autoTrust?.fromRepo !== true) {
            return false;
          }

          const outcome = yield* (yield* TrustCommands).AutoTrustRepoCommand({
            repo: RepoSlug.make(repo.enrolled.repo),
            path: repo.enrolled.path,
            enabled: true,
            personas: machine.github,
            shipLabel: SHIP_LABEL,
          });

          const why = Option.getOrElse(outcome.reason, () => "");

          if (!outcome.trusted) {
            yield* log(`${repo.name}: ${tree.slice(0, 8)} waits for a person's trust: ${why}`);

            return false;
          }

          yield* log(`${repo.name}: trusted ${tree.slice(0, 8)} automatically: ${why}`);
          yield* notifyUntrusted(
            { name: repo.name, slug: repo.enrolled.repo },
            tree,
            Option.some(why),
          );

          return true;
        }).pipe(
          Effect.catchCause((cause) =>
            log(
              `${repo.name}: could not check ${tree.slice(0, 8)} for automatic trust: ${Cause.pretty(cause)}`,
            ).pipe(Effect.as(false)),
          ),
        );

      // Notices a new .chernabog/ on a config branch, GitHub's default: trusted, it restarts the
      // daemon on it once nothing is executing; untrusted, the repo starts no new runs.
      const checkConfig = Effect.gen(function* () {
        for (const repo of repos) {
          const tree = yield* Effect.result(configTree(repo.enrolled.path));

          if (Result.isFailure(tree) || Option.contains(repo.latestTree, tree.success)) {
            continue;
          }

          repo.latestTree = Option.some(tree.success);

          const trusted = Option.contains(
            (yield* (yield* TrustQueries).FindTrustedTreeQuery({
              repo: RepoSlug.make(repo.enrolled.repo),
            })).tree,
            tree.success,
          );

          yield* log(
            `${repo.name}: .chernabog/ changed (${tree.success.slice(0, 8)}); ${changedAction(trusted)}`,
          );

          if (trusted) {
            yield* reloadOn(repo, tree.success);
          } else if (!(yield* trustAutomatically(repo, tree.success))) {
            yield* notifyUntrusted({ name: repo.name, slug: repo.enrolled.repo }, tree.success);
          }
        }

        // A repo trusted since: restart so it loads. One that failed to load
        // on a trusted tree doesn't; restarting on the same tree won't help.
        for (const repo of repos) {
          if (!untrusted(repo) || Option.isNone(repo.latestTree)) {
            continue;
          }

          const trusted = (yield* (yield* TrustQueries).FindTrustedTreeQuery({
            repo: RepoSlug.make(repo.enrolled.repo),
          })).tree;

          if (sameTree(trusted, repo.latestTree)) {
            yield* reloadOn(repo, repo.latestTree.value);
          }
        }
      });

      // Notices a checkout that went missing or came back, and restarts the
      // daemon on it once nothing is executing.
      const noticed = new Set<string>();

      const checkCheckouts = Effect.gen(function* () {
        for (const repo of repos) {
          const missing = !(yield* checkoutExists(repo.enrolled));

          if (noticed.has(repo.name) || missing === (repo.status === "missing")) {
            continue;
          }

          noticed.add(repo.name);
          yield* log(
            `${repo.name}: checkout ${checkoutChange(missing)} at ${repo.enrolled.path}; restarting on it when idle`,
          );
          yield* reloading(reloadPending, "reload-pending");
        }
      });

      // Notices a repo enrolled, dropped or changed in machine config since
      // the daemon started, and restarts the daemon on it once nothing is executing.
      let enrolledChanged = false;

      const checkEnrolled = Effect.gen(function* () {
        const current = yield* Effect.option(loadMachineConfig);

        if (
          enrolledChanged ||
          Option.isNone(current) ||
          (sameEnrolled(current.value.repos, machine.repos) &&
            sameLogins(current.value.github, machine.github))
        ) {
          return;
        }

        enrolledChanged = true;
        yield* log("enrolled repos changed; restarting on them when idle");
        yield* reloading(reloadPending, "reload-pending");
      });

      // Notices chernabog's binary changing under the daemon, as a Homebrew
      // upgrade changes it, and drains it to restart on the new one.
      const checkExecutable = Effect.gen(function* () {
        if (yield* Ref.get(draining)) {
          return;
        }

        for (const path of Option.toArray(executable)) {
          const now = yield* fileIdentity(path);

          if (Option.isNone(now) || Option.isNone(startedAs) || now.value === startedAs.value) {
            continue;
          }

          yield* reloading(draining, "draining");
          yield* log(
            `chernabog changed at ${path}; draining: starting no new runs, and restarting on it once the runs executing now finish (a run that parks ends at its park, and a later run takes its item up)`,
          );
        }
      });

      yield* Effect.forkScoped(
        Effect.forever(Effect.sleep("5 minutes").pipe(Effect.andThen(checkConfig))),
      );
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.sleep("10 seconds").pipe(
            Effect.andThen(checkCheckouts),
            Effect.andThen(checkEnrolled),
            Effect.andThen(checkExecutable),
          ),
        ),
      );

      yield* Effect.forkScoped(
        Effect.forever(
          Effect.gen(function* () {
            yield* Effect.sleep("2 seconds");

            // Draining waits on whole runs, not steps: one restarted between two
            // steps would resume under the new binary. A run that parked still
            // has its spoke until the spoke has exited and the hub has ended
            // the run at its park, so the drain waits for no live spoke too.
            if (yield* Ref.get(draining)) {
              const executing = (yield* active).filter((run) => !run.parked);

              if (executing.length === 0 && (yield* spokes.live) === 0) {
                yield* Deferred.succeed(reloaded, true);
              }

              return;
            }

            if ((yield* Ref.get(reloadPending)) && (yield* spokes.live) === 0) {
              yield* Deferred.succeed(reloaded, true);
            }
          }),
        ),
      );

      const repoStatus = (paused: ReadonlyArray<RepoSlug>) => (repo: RepoState) => {
        const offReason = (schedule: FlowSchedule) => flowOff(schedule.own, schedule.handle.name);

        const status: RepoStatus = {
          name: repo.name,
          slug: repo.enrolled.repo,
          status: repo.status,
          message: repo.message,
          paused: paused.includes(RepoSlug.make(repo.enrolled.repo)),
          enabled: Option.match(repo.repo, {
            onNone: () => true,
            onSome: (settings) => settings.personas.some((own) => own.enabled),
          }),
          tree: repo.tree,
          launcher: Option.map(repo.repo, (loaded) => describeLauncher(loaded.settings)),
          ...Option.match(repo.repo, {
            onNone: () => ({}),
            onSome: (loaded) => ({ opensSessions: opensSessions(loaded.settings) }),
          }),
          flows: repo.flows.map((flow) => ({
            name: flow.handle.name,
            ...Option.match(flow.persona, {
              onNone: () => ({}),
              onSome: (persona) => ({ persona }),
            }),
            schedule: Option.getOrElse(flow.expression, () =>
              manualSchedule(flow.handle.name, flow.handle.flow.start === true),
            ),
            // A manual flow has no schedule, the team's or anyone's.
            ...Option.match(flow.teamExpression, {
              onNone: () => ({ manual: true }),
              onSome: (teamSchedule) => ({ teamSchedule }),
            }),
            ...Option.match(
              Option.fromUndefinedOr(flow.own.own.flows?.[flow.handle.name]?.schedule),
              { onNone: () => ({}), onSome: (ownSchedule) => ({ ownSchedule }) },
            ),
            // A pending event tick is the next one, when it comes before cron's.
            next: formatOption(
              Option.match(eventDueAt(repo, flow), {
                onNone: () => flow.next,
                onSome: (event) =>
                  Option.some(
                    Option.match(flow.next, {
                      onNone: () => event,
                      onSome: (cron) => DateTime.min(cron, event),
                    }),
                  ),
              }),
            ),
            lastTick: formatOption(flow.lastTick),
            ...Option.match(flow.lastCause, {
              onNone: () => ({}),
              onSome: (lastCause) => ({ lastCause }),
            }),
            ...Option.match(flow.pending, {
              onNone: () => ({}),
              onSome: (pending) => ({ pending: causeOf(pending) }),
            }),
            queued: flow.queued,
            assignedElsewhere: flow.elsewhere,
            ...Option.match(Option.liftPredicate(flow.waiting, Arr.isReadonlyArrayNonEmpty), {
              onNone: () => ({}),
              onSome: (waiting) => ({ waiting }),
            }),
            ...Option.match(Option.fromUndefinedOr(flow.handle.flow.start), {
              onNone: () => ({}),
              onSome: (start) => ({ start }),
            }),
            ...Option.match(flowSourceOf(flow.handle.flow), {
              onNone: () => ({}),
              onSome: (source) => ({ source: describeSource(source) }),
            }),
            // A flow compiled from a document carries its plan, which the
            // dashboard's flows page draws; one this binary can't read has none.
            ...Option.match(
              Option.flatMap(flowPlanOf(flow.handle.flow), Schema.decodeUnknownOption(FlowPlan)),
              { onNone: () => ({}), onSome: (plan) => ({ plan }) },
            ),
            enabled: Option.isNone(offReason(flow)),
            ...Option.match(offReason(flow), {
              onNone: () => ({}),
              onSome: (reason) => ({ offReason: reason }),
            }),
          })),
          ...Option.match(repo.repo, {
            onNone: () => ({}),
            onSome: (loaded) => ({ personas: loaded.personas.map(personaStatus) }),
          }),
        };

        if (!stale(repo)) {
          return status;
        }

        return {
          ...status,
          status: "untrusted",
          message: Option.some(
            `.chernabog/ changed on the default branch; review it with chernabog trust ${repo.name}`,
          ),
        } satisfies RepoStatus;
      };

      const status = Effect.gen(function* () {
        const runsQueries = yield* RunsQueries;

        return {
          pid: process.pid,
          startedAt: DateTime.formatIso(startedAt),
          busy: yield* spokes.live,
          reloadPending: yield* Ref.get(reloadPending),
          draining: yield* Ref.get(draining),
          repos: repos.map(
            repoStatus(
              yield* EnrollmentQueries.use((enrollment) => enrollment.ListPausedReposQuery()).pipe(
                Effect.map((found) => found.repos),
                Effect.orElseSucceed((): ReadonlyArray<RepoSlug> => []),
              ),
            ),
          ),
          accounts: machine.accounts.map((account) => ({
            name: account.name,
            agent: account.agent,
          })),
          active: yield* active,
          // Enough for the live view's project tabs and persona filter to
          // still have runs to show.
          recent: (yield* runsQueries.ListRecentRunsQuery({ latest: RECENT_RUNS })).runs,
          skips: (yield* runsQueries.ListRecentSkipsQuery({ latest: 20 })).skips,
          // Only a flow the daemon still schedules, and has on, holds anything:
          // an unenrolled repo's or a turned-off flow's last holds aren't current.
          holds: (yield* runsQueries.ListHoldsQuery()).holds.filter((hold) =>
            repos.some(
              (repo) =>
                repo.name === hold.repo &&
                repo.flows.some(
                  (schedule) =>
                    schedule.handle.name === hold.flow &&
                    samePersona(schedule.persona, hold.persona) &&
                    schedule.own.enabled &&
                    Option.isNone(flowOff(schedule.own, hold.flow)),
                ),
            ),
          ),
          notifications: [...notifications].map(([persona, problem]) => ({
            ...Option.match(
              Option.liftPredicate(persona, (named) => named.length > 0),
              {
                onNone: () => ({}),
                onSome: (named) => ({ persona: named }),
              },
            ),
            problem,
          })),
          validity: [...checkFailures].map(([runId, failures]) => ({
            runId,
            failures: failures.count,
            problem: failures.message,
          })),
          leases: [...leaseNotes].flatMap(([runId, leases]) =>
            leases.map((lease) => ({ runId, ...lease })),
          ),
          markers: (yield* runsQueries.ListUnreleasedMarkersQuery()).markers,
        } satisfies DaemonStatus;
      });

      // GET /events: the status, then what happens, to the dashboard and the TUI.
      const feed = yield* openEventFeed(status);

      // What the bus can't hear: machine config, paused.json or trust.json
      // edited by a person or another process, and state.db written by
      // another process's engine (a foreground run, a rehearsal). Told to
      // the /events stream's clients, once a second at most, to ask /status
      // again. A change the daemon made itself is told on the bus already.
      const inHome = (path: string) => path.slice(path.lastIndexOf("/") + 1);

      yield* Effect.forkScoped(
        Stream.runForEach(
          watchStateChanges({
            dir: paths.state.slice(0, paths.state.lastIndexOf("/")),
            files: [paths.machineConfig, paths.paused, paths.trust].map(inHome),
            database: {
              name: inHome(paths.state),
              version: RunsQueries.use((runs) => runs.ReadStateVersionQuery()).pipe(
                Effect.map((found) => found.version),
              ),
            },
          }),
          (files) =>
            Effect.gen(function* () {
              const at = DateTime.formatIso(yield* DateTime.now);

              yield* broadcastDaemonEvents([
                StatusChanged.make({ eventId: `status:changed:${at}`, files, at }),
              ]);
            }),
        ).pipe(
          Effect.catchCause((cause) =>
            log(`watching the home for changes failed: ${String(cause)}`),
          ),
        ),
      );

      // The schedule a person names: the flow's only persona, or the one asked for.
      const findSchedule = (repoName: string, flowName: string, persona: Option.Option<string>) => {
        const repo = Arr.findFirst(
          repos,
          (candidate) => candidate.name === repoName || candidate.enrolled.repo === repoName,
        );

        if (Option.isNone(repo)) {
          return Result.fail(`no enrolled repo named ${repoName}`);
        }

        const ready = runnable(repo.value);

        if (Option.isNone(ready)) {
          return Result.fail(
            `${repo.value.name} is ${repo.value.status}: ${Option.getOrElse(repo.value.message, () => "not ready")}`,
          );
        }

        const named = repo.value.flows.filter((flow) => flow.handle.name === flowName);

        if (named.length === 0) {
          return Result.fail(
            `${repo.value.name} has no flow named ${flowName} (flows: ${Arr.dedupe(repo.value.flows.map((flow) => flow.handle.name)).join(", ")})`,
          );
        }

        const personas = named.flatMap((flow) => Option.toArray(flow.persona));

        const schedule = Option.match(persona, {
          onNone: () => Option.liftPredicate(named[0], () => named.length === 1),
          onSome: (wanted) => Arr.findFirst(named, (flow) => Option.contains(flow.persona, wanted)),
        });

        if (Option.isNone(schedule)) {
          return Result.fail(
            Option.match(persona, {
              onNone: () =>
                `${repo.value.name} runs ${flowName} as ${personas.join(", ")}; name one with --as`,
              onSome: (wanted) =>
                `${repo.value.name} doesn't run ${flowName} as ${wanted} (it runs it as ${personas.join(", ")})`,
            }),
          );
        }

        const context = ready.value.contextFor(schedule.value.persona);

        if (Option.isNone(context)) {
          return Result.fail(
            `${repo.value.name} has no services for ${scheduleName(repo.value.name, schedule.value)}`,
          );
        }

        return Result.succeed({
          repo: repo.value,
          context: context.value,
          schedule: schedule.value,
        });
      };

      const refuse = (code: number, error: string) =>
        HttpServerResponse.schemaJson(Refusal)({ error }, { status: code });

      const answer = <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
        handler.pipe(Effect.catch((error) => refuse(500, describeError(error))));

      const runOrTick = (gates: boolean) =>
        Effect.gen(function* () {
          const body = yield* HttpServerRequest.schemaBodyJson(RunRequest);

          if (yield* Ref.get(draining)) {
            return yield* refuse(503, DRAINING);
          }

          const found = findSchedule(body.repo, body.flow, Option.fromUndefinedOr(body.persona));

          if (Result.isFailure(found)) {
            return yield* refuse(404, found.failure);
          }

          const { repo, schedule } = found.success;

          // Nothing finds a manual flow's work, so a person must name it.
          if (Option.isNone(schedule.expression) && Option.isNone(body.item)) {
            return yield* refuse(
              400,
              nothingNamed(schedule.handle.name, schedule.handle.flow.start === true),
            );
          }

          return yield* HttpServerResponse.schemaJson(TickResult)(
            yield* tick(repo, schedule, { gates, item: body.item, cause: "manual" }),
          );
        });

      // A run a person cancels; a repo they name by its slug is the one it runs as.
      const cancel = Effect.gen(function* () {
        const body = yield* HttpServerRequest.schemaBodyJson(CancelRequest);

        const target = CancelTarget.match(body.target, {
          ById: (byId): CancelTarget => byId,
          ByItem: (byItem): CancelTarget => ({
            ...byItem,
            repo: Option.getOrElse(
              Option.map(
                Arr.findFirst(
                  repos,
                  (candidate) =>
                    candidate.name === byItem.repo || candidate.enrolled.repo === byItem.repo,
                ),
                (found) => found.name,
              ),
              () => byItem.repo,
            ),
          }),
        });

        const cancelled = yield* RunFlowsCommands.use((runs) =>
          runs.CancelRunCommand({
            target,
            by: body.by,
            closeSessions: body.closeSessions,
            endAs: Option.none(),
          }),
        ).pipe(Effect.result);

        if (Result.isFailure(cancelled)) {
          return yield* refuse(409, cancelled.failure.message);
        }

        if (cancelled.success.alreadyEnded) {
          yield* log(
            `released ${[...(cancelled.success.releasedMarkers ?? []), ...cancelled.success.releasedClaims].join(", ")} of ended run ${cancelled.success.run.id} (${runLabel(cancelled.success.run)})`,
          );
        } else {
          yield* log(
            `cancelled ${cancelled.success.run.id} (${runLabel(cancelled.success.run)}): ${Option.getOrElse(cancelled.success.run.summary, () => "")}`,
          );
        }

        return yield* HttpServerResponse.schemaJson(CancelledRun)(cancelled.success);
      });

      // POST /gc: `chernabog gc`, the sweep of finished work now, or a dry run
      // of it (#926). Socket-only: it removes files on this machine.
      const gc = Effect.gen(function* () {
        const body = yield* HttpServerRequest.schemaBodyJson(GcRequest);
        const finished = yield* sweepFinished(body.dryRun);

        return yield* HttpServerResponse.schemaJson(GcResult)(finished);
      });

      // POST /runs/:id/attach: the dashboard's "Open in launcher". A browser
      // can't take over a terminal, so the daemon brings the run's latest
      // session up in its launcher (Orca's tab, a tmux client), on this machine.
      const attachRun = Effect.gen(function* () {
        const { id } = yield* HttpRouter.schemaPathParams(Schema.Struct({ id: RunId }));
        const opened = yield* openRunSession(id).pipe(Effect.result);

        if (Result.isFailure(opened)) {
          return yield* refuse(409, opened.failure.message);
        }

        yield* log(
          `opened ${id}'s session ${opened.success.sessionId} in ${opened.success.launcher}`,
        );

        return yield* HttpServerResponse.schemaJson(AttachOpened)(opened.success);
      });

      // The dashboard's 127.0.0.1 listener, which only the socket's
      // /dashboard routes open and close (a browser never reaches them).
      const dashboardListener = yield* openDashboardListener((yield* Home).root, log);

      const dashboardStart = Effect.gen(function* () {
        const body = yield* HttpServerRequest.schemaBodyJson(DashboardStart);

        const started = yield* dashboardListener
          .start(Option.fromUndefinedOr(body.port))
          .pipe(Effect.result);

        if (Result.isFailure(started)) {
          return yield* refuse(409, started.failure.message);
        }

        return yield* HttpServerResponse.schemaJson(DashboardState)(started.success);
      });

      const dashboardAnswer = <E, R>(found: Effect.Effect<DashboardState, E, R>) =>
        answer(found.pipe(Effect.flatMap(HttpServerResponse.schemaJson(DashboardState))));

      // What changed under the daemon since it started: a repo's trusted
      // config, its checkout, the enrolled repos, chernabog's binary.
      const recheck = checkConfig.pipe(
        Effect.andThen(checkCheckouts),
        Effect.andThen(checkEnrolled),
        Effect.andThen(checkExecutable),
      );

      const routes = Layer.mergeAll(
        HttpRouter.add("GET", "/dashboard", dashboardAnswer(dashboardListener.state)),
        HttpRouter.add("POST", "/dashboard/start", answer(dashboardStart)),
        HttpRouter.add("POST", "/dashboard/stop", dashboardAnswer(dashboardListener.stop)),
        HttpRouter.add("POST", "/dashboard/token", dashboardAnswer(dashboardListener.rotate)),
        HttpRouter.add(
          "GET",
          "/status",
          answer(status.pipe(Effect.flatMap(HttpServerResponse.schemaJson(DaemonStatus)))),
        ),
        runsRoutes(answer),
        // The dashboard's review of an untrusted repo and its Trust button. A
        // newly trusted tree is logged, then checked at once, as a command
        // dispatched here is, so the daemon restarts on it when idle.
        trustRoutes(answer, (outcome) =>
          log(`${outcome.repo}: trusted ${outcome.tree.slice(0, 8)} from the dashboard`).pipe(
            Effect.andThen(recheck),
            Effect.catch((error) =>
              log(`could not check what trusting changed: ${describeError(error)}`),
            ),
          ),
        ),
        eventsRoute(feed),
        HttpRouter.add(
          "POST",
          "/reload",
          answer(
            recheck.pipe(
              Effect.andThen(Ref.get(reloadPending)),
              Effect.flatMap((pending) =>
                HttpServerResponse.schemaJson(Reloaded)({ reloadPending: pending }),
              ),
            ),
          ),
        ),
        // A command a client dispatches here changes what /reload checks
        // (machine config, trust), so the daemon checks it at once, as a
        // client's /reload would have had it do.
        commandsRoute(
          answer,
          recheck.pipe(
            Effect.catch((error) =>
              log(`could not check what a command changed: ${describeError(error)}`),
            ),
          ),
        ),
        HttpRouter.add("POST", "/run", answer(runOrTick(false))),
        HttpRouter.add("POST", "/cancel", answer(cancel)),
        HttpRouter.add("POST", "/gc", answer(gc)),
        HttpRouter.add("POST", "/tick", answer(runOrTick(true))),
        HttpRouter.add("POST", "/runs/:id/attach", answer(attachRun)),
      );

      yield* fs.remove(paths.socket, { force: true });
      yield* Effect.addFinalizer(() =>
        fs.remove(paths.socket, { force: true }).pipe(Effect.ignore),
      );
      yield* Layer.build(
        HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
          Layer.provide(
            BunHttpServer.layer({
              unix: paths.socket,
              // The dashboard at /, and the scripts it loads, which Bun routes
              // itself; the routes above answer the rest.
              routes: { "/": dashboard },
              development: false,
            }),
          ),
        ),
      );
      yield* log(`daemon ${process.pid} listening on ${paths.socket}`);
      // The dashboard, if a person left it open before this restart.
      yield* dashboardListener.restore;

      yield* Deferred.await(reloaded);
      const upgraded = yield* Ref.get(draining);

      yield* log(
        Option.getOrElse(
          Option.liftPredicate("restarting on the new chernabog", () => upgraded),
          () => "restarting on new config",
        ),
      );

      return RELOAD_EXIT_CODE;
    }),
    engine,
  );
}).pipe(Effect.scoped);
