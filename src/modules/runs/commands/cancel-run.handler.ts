import { EventBus } from "@effect-server-utils/cqrs";
import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { RunId, runLabel, shortRunId } from "../../../kernel/run-id.id.ts";
import { Spec } from "../../../kernel/specification.ts";
import { FlowsClient } from "../domain/ports/clients/flows.client.ts";
import {
  type OpenSession,
  RunCleanupClient,
  type WorktreeCleanup,
} from "../domain/ports/clients/run-cleanup.client.ts";
import { RunLogsClient } from "../domain/ports/clients/run-logs.client.ts";
import { RunSpokesClient } from "../domain/ports/clients/run-spokes.client.ts";
import { WorkflowsClient } from "../domain/ports/clients/workflows.client.ts";
import {
  CancelledRun,
  CancelTarget,
  type EndAs,
} from "../domain/run/cancelled-run.value-object.ts";
import { type EndedSpoke } from "../domain/run/ended-spoke.value-object.ts";
import {
  type CleanupFailed,
  RunAlreadyFinished,
  RunNotFound,
  RunNotParked,
} from "../domain/run/run.errors.ts";
import { RunEvents } from "../domain/run/run.events.ts";
import { type RunRoot } from "../domain/run/run.root.ts";
import { RunRootOps } from "../domain/run/run.root-ops.ts";
import { RunSpecifications } from "../domain/run/run.specification.ts";
import { RunView } from "../domain/run/run-view.value-object.ts";
import { RunsRepository } from "../domain/run/runs.repository.ts";
import { claimOf, itemTarget } from "../domain/run/work-item.value-object.ts";
import { type RunMarkerRoot } from "../domain/run-marker/run-marker.root.ts";
import { RunMarkerRootOps } from "../domain/run-marker/run-marker.root-ops.ts";
import { RunMarkerSpecifications } from "../domain/run-marker/run-marker.specification.ts";
import { RunMarkersRepository } from "../domain/run-marker/run-markers.repository.ts";
import { RunWaitSpecifications } from "../domain/run-wait/run-wait.specification.ts";
import { RunWaitsRepository } from "../domain/run-wait/run-waits.repository.ts";
import { type CancelRunPayload } from "./cancel-run.command.ts";

// The unit of work around this command's reads and writes in state.db alone.
// What it asks of GitHub, git, a launcher or the engine stays outside it: a
// transaction holds state.db's one connection, which the runs' steps
// wait on (docs/adr/0010-commands-declare-their-unit-of-work.md).
const inUnitOfWork = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    withUnitOfWork,
    // state.db is a file on this machine: it has no outage to wait out.
    Effect.catchTag("PersistenceUnavailable", Effect.die),
  );

// How long cancel waits for an interrupted workflow to stop: ten seconds.
const STOPPING = { schedule: Schedule.spaced("250 millis"), times: 40 };

const endedAs = (found: RunRoot, endAs: EndAs, at: string) => {
  if (endAs.ending === "needs-human") {
    return RunRootOps.finish(found, "needs-human", endAs.reason, at);
  }

  return RunRootOps.supersede(
    found,
    endAs.reason,
    at,
    endAs.ending,
    Option.fromUndefinedOr(endAs.silentExits),
  );
};

// What the run's log says of its ending.
const noteOf = (ended: RunRoot) => {
  const summary = Option.getOrElse(ended.summary, () => ended.status);

  if (
    ended.status === "superseded" ||
    ended.status === "lost" ||
    ended.status === "ended-at-park" ||
    ended.status === "interrupted"
  ) {
    return `${ended.status}: ${summary}`;
  }

  return summary;
};

// The run a prefix names among every run with a log.
const namedAmongAll = (asked: string) =>
  RunLogsClient.use((logs) => logs.ids).pipe(
    Effect.flatMap((ids) => Effect.fromResult(RunRootOps.named(ids, asked))),
  );

// The run a person names: by its item, or by its id or a prefix of it, which
// names a running run before any other, so a prefix ambiguous only among
// finished runs still names it.
const named = (target: CancelTarget) =>
  Effect.gen(function* () {
    const runs = yield* RunsRepository;
    const running = yield* runs.findMany(RunSpecifications.running);

    if (CancelTarget.guards.ByItem(target)) {
      return yield* Effect.fromResult(RunRootOps.inFlightFor(running, target));
    }

    const exact = yield* runs.findOne(RunSpecifications.withId(RunId.make(target.asked)));

    if (Option.isSome(exact)) {
      return exact.value;
    }

    const inFlight = RunRootOps.named(
      running.map((run) => run.id),
      target.asked,
    );

    const id = yield* Result.match(inFlight, {
      onSuccess: (inFlightId) => Effect.succeed(inFlightId),
      onFailure: () => namedAmongAll(target.asked),
    });

    return yield* Effect.flatMap(runs.findOne(RunSpecifications.withId(id)), (found) =>
      Effect.fromOption(found).pipe(Effect.mapError(() => new RunNotFound({ runId: id }))),
    );
  });

const describeFailure = (what: string) => (failure: CleanupFailed) =>
  Effect.succeed(`${what}: ${failure.message}`);

// Says the run ended, once cancel has stopped its workflow and cleaned up
// after it, so what reacts to the ending (its markers' release, the daemon)
// comes after the workflow stopped and after the claims cancel reports: a
// marker released while the workflow still ran could let another run take its
// item. A crash before it leaves the markers to the release sweep.
const tellEnded = (cancelled: RunRoot) =>
  EventBus.use((bus) => bus.dispatch(Option.toArray(RunEvents.finished(cancelled)))).pipe(
    inUnitOfWork,
  );

// Waits, a while, for an interrupted workflow to stop; whether it has.
const stopping = (run: RunRoot, executionId: string) =>
  WorkflowsClient.use((workflows) =>
    workflows.poll({ repo: run.repo, flow: run.flow, persona: run.persona }, executionId),
  ).pipe(Effect.repeat({ ...STOPPING, until: Option.isSome }), Effect.map(Option.isSome));

// The claim-ref marker's name, as core's Claims.refMarker defines it, and the
// item its arguments name (`issue-<n>`, `pr-<n>`, `epic-<n>`).
const CLAIM_REF_MARKER = "chernabog/claim-ref";

const ClaimArgs = Schema.Struct({ item: Schema.String });

const claimItemOf = (marker: RunMarkerRoot) =>
  Option.map(Schema.decodeUnknownOption(ClaimArgs)(marker.args), (args) => args.item);

// The claims a run held: each claim-ref marker's item, whatever its status
// (an epic's claim isn't its work item's), and the one its item derives, for
// a run from before claims were markers.
const claimsOf = (run: RunRoot) =>
  Effect.gen(function* () {
    const markers = yield* RunMarkersRepository;

    const held = yield* markers.findMany(RunMarkerSpecifications.forRun(run.id)).pipe(inUnitOfWork);

    const fromMarkers = held
      .filter((marker) => marker.name === CLAIM_REF_MARKER)
      .flatMap((marker) => Option.toArray(claimItemOf(marker)));

    const derived = Option.toArray(Option.map(itemTarget(run.itemKey), claimOf));

    return Arr.dedupe([...fromMarkers, ...derived]);
  });

// Deletes the claim refs the run held while they name it: the refs it
// deleted, and what it couldn't, for a person.
const releaseClaimRefs = (run: RunRoot, leftForPerson: Array<string>) =>
  Effect.gen(function* () {
    const cleanup = yield* RunCleanupClient;
    const released: Array<string> = [];

    for (const claim of yield* claimsOf(run)) {
      const release = yield* cleanup.releaseClaimRef(run, claim).pipe(Effect.result);

      if (Result.isFailure(release)) {
        leftForPerson.push(`deleting its claim ref on ${claim} failed: ${release.failure.message}`);
      }

      for (const ref of Option.toArray(Option.flatten(Result.getSuccess(release)))) {
        released.push(ref);
      }
    }

    return released;
  });

// Releases a cancelled run's claim on its issue, if its item is one: the
// assignment, and its branch unless the branch holds work, which is said.
// Labels are the flow's, and its markers release them.
const releaseIssueClaim = (cancelled: RunRoot, leftForPerson: Array<string>) =>
  Effect.gen(function* () {
    const cleanup = yield* RunCleanupClient;
    let released = Option.none<{ issue: number; deletedBranch: Option.Option<string> }>();
    const issue = Option.filter(itemTarget(cancelled.itemKey), (item) => item.kind === "issue");

    for (const { number } of Option.toArray(issue)) {
      const release = yield* cleanup.releaseClaim(cancelled, number).pipe(Effect.result);

      if (Result.isFailure(release)) {
        leftForPerson.push(`releasing its claim on #${number} failed: ${release.failure.message}`);
      }

      for (const { branch, kept } of Option.toArray(Option.flatten(Result.getSuccess(release)))) {
        released = Option.some({
          issue: number,
          deletedBranch: Option.liftPredicate(branch, () => Option.isNone(kept)),
        });

        for (const reason of Option.toArray(kept)) {
          leftForPerson.push(`kept branch ${branch}: ${reason}`);
        }
      }
    }

    return released;
  });

// Releases what an ended run still holds, by each marker's definition, newest
// first: its name and arguments, once each is gone. A marker to stay on the
// run's ending, or one its ending may still be releasing, is left to that and
// the sweep; one that fails is told to a person, and the sweep tries it again.
const releaseHeldMarkers = (found: RunRoot, leftForPerson: Array<string>) =>
  Effect.gen(function* () {
    const markers = yield* RunMarkersRepository;
    const flows = yield* FlowsClient;
    const now = yield* DateTime.now;
    const flow = { repo: found.repo, flow: found.flow, persona: found.persona };
    const released: Array<string> = [];

    const held = yield* markers
      .findMany(
        Spec.and(
          RunMarkerSpecifications.forRun(found.id),
          RunMarkerSpecifications.inStatus("held"),
        ),
      )
      .pipe(inUnitOfWork);

    for (const marker of RunMarkerRootOps.releaseOrder(held)) {
      if (
        RunMarkerRootOps.keptOn(marker, found.status) ||
        !RunMarkerRootOps.leftToSweep(marker, found.finishedAt, now)
      ) {
        continue;
      }

      const release = yield* flows
        .releaseMarker(flow, RunRootOps.questionOf(found), marker.name, marker.args)
        .pipe(Effect.result);

      yield* markers
        .upsertOne(RunMarkerRootOps.afterRelease(marker, release, now))
        .pipe(inUnitOfWork);

      if (Result.isFailure(release)) {
        leftForPerson.push(`releasing ${marker.name} failed: ${release.failure.message}`);
      } else {
        released.push(`${marker.name} ${RunMarkerRootOps.argsText(marker.args)}`);
      }
    }

    return released;
  });

// A run that has ended keeps its ending, but it may still hold markers whose
// release failed or never ran, and a flow that never let its claim go (one baked
// before claims were refs) holds no marker for the claim ref it leaves behind,
// which would hold the issue or pull request for good. Cancelling it releases
// those and nothing else; with neither to let go of, it fails as before.
const releaseEnded = (found: RunRoot) =>
  Effect.gen(function* () {
    const leftForPerson: Array<string> = [];
    const releasedMarkers = yield* releaseHeldMarkers(found, leftForPerson);
    const releasedClaims = yield* releaseClaimRefs(found, leftForPerson);

    if (releasedMarkers.length === 0 && releasedClaims.length === 0 && leftForPerson.length === 0) {
      return yield* new RunAlreadyFinished({ runId: found.id, status: found.status });
    }

    return CancelledRun.make({
      run: RunView.make({ ...found }),
      alreadyEnded: true,
      stopped: true,
      wakesCleared: 0,
      removedWorktrees: [],
      releasedClaims,
      releasedMarkers,
      released: Option.none(),
      closedSessions: [],
      openSessions: [],
      leftForPerson,
    });
  });

// The sessions the run left open: those its spoke reported opening, for a run
// whose spoke this process ended, or else those its agent calls recorded.
const sessionsLeft = (run: RunRoot, spoke: Option.Option<EndedSpoke>) =>
  RunCleanupClient.use((cleanup) =>
    Option.match(spoke, {
      onNone: () => cleanup.openSessions(run),
      onSome: (ended) => cleanup.openReported(ended.sessions),
    }),
  );

// How the run's spoke exited, for the result; nothing for a run with none.
const spokeExitOf = (spoke: Option.Option<EndedSpoke>) =>
  Option.match(spoke, {
    onNone: () => ({}),
    onSome: (ended) => ({ spokeExited: ended.exit }),
  });

export const cancelRunHandler = Effect.fn("cancelRunHandler")(function* ({
  target,
  ...options
}: CancelRunPayload) {
  const runs = yield* RunsRepository;
  const waits = yield* RunWaitsRepository;
  const workflows = yield* WorkflowsClient;
  const cleanup = yield* RunCleanupClient;
  const spokes = yield* RunSpokesClient;
  const found = yield* named(target);

  // Closes the sessions asked, by their handles: none without closeSessions,
  // and not a person's when asked to spare those. What it couldn't close, and
  // what it spared, are left for a person, and said.
  const closeSessionsLeft = (sessions: ReadonlyArray<OpenSession>, leftForPerson: Array<string>) =>
    Effect.gen(function* () {
      const closedSessions: Array<OpenSession> = [];
      const openSessions: Array<OpenSession> = [];

      for (const session of sessions) {
        if (!options.closeSessions) {
          openSessions.push(session);
          continue;
        }

        if (options.sparePersonSessions === true && session.withPerson) {
          openSessions.push(session);
          leftForPerson.push(
            `left ${session.launcher} session ${session.handle} open: a person works in it`,
          );
          continue;
        }

        const closing = yield* cleanup.closeSession(session).pipe(Effect.result);

        if (Result.isSuccess(closing)) {
          closedSessions.push(session);
        } else {
          openSessions.push(session);
          leftForPerson.push(
            `closing ${session.launcher} session ${session.handle} failed: ${closing.failure.message}`,
          );
        }
      }

      return { closedSessions, openSessions };
    });

  // Removes the run's containers, by its label (ADR 24, decision 9), but for
  // those of the sessions it leaves open, which their own `__launch` removes
  // as it exits: an agent whose terminal is gone, or whose session it closed,
  // would otherwise run on in the runtime's daemon or VM. What it couldn't
  // remove is left for a person, and the sweep tries it again.
  const removeContainersLeft = (
    run: RunRoot,
    open: ReadonlyArray<OpenSession>,
    leftForPerson: Array<string>,
  ) =>
    cleanup
      .removeContainers(
        run,
        open.map((session) => session.sessionId),
      )
      .pipe(
        Effect.map((removed) => removed.map(({ id, runtime }) => ({ runtime, id }))),
        Effect.catch((failure) =>
          Effect.sync(() => {
            leftForPerson.push(`removing its containers failed: ${failure.message}`);

            return [];
          }),
        ),
      );

  if (found.status !== "running" && Option.isNone(options.endAs)) {
    return yield* releaseEnded(found);
  }

  const at = DateTime.formatIso(yield* DateTime.now);

  const cancelled = yield* Effect.fromResult(
    Option.match(options.endAs, {
      onNone: () => RunRootOps.cancel(found, options.by, at),
      onSome: (endAs) => endedAs(found, endAs, at),
    }),
  );

  // A run whose spoke is live here ends it first (ADR 23, decisions 5 and 6):
  // the spoke is signalled and waited for, and what it reported is folded
  // into state.db while its run still runs, so its last steps and markers
  // land, and the ending releases them. Its journal goes with it. Only then
  // is the run's ending recorded, and cleaning up after it starts.
  const spoke = yield* spokes.end(found.id, {
    by: options.by,
    closeSessions: options.closeSessions,
    endAs: options.endAs,
  });

  // Another ending asked of the spoke first (a lost lease while an item went)
  // is the run's: whoever asked for it records it.
  for (const ended of Option.toArray(spoke)) {
    if (ended.endedFor !== cancelled.status) {
      return yield* new RunAlreadyFinished({ runId: found.id, status: ended.endedFor });
    }
  }

  // The spoke this command ended is the hub's to forget once the run's ending
  // is recorded; if the command fails before then, it forgets it now, so a
  // later ending isn't refused for good.
  const ending = Effect.gen(function* () {
    if (Option.isSome(spoke)) {
      yield* workflows.discard(found.id);
    }

    // The run's ending and its waits go together; stopping its workflow and
    // cleaning up after it come once they have, and saying it ended last. A run
    // ended at its park must still be waiting: a signal delivered since it was
    // found parked took its wait and woke it, and it is left running.
    const parked = yield* Effect.gen(function* () {
      const waiting = yield* waits.findMany(RunWaitSpecifications.forRun(found.id));

      if (cancelled.status === "ended-at-park" && waiting.length === 0) {
        return yield* new RunNotParked({ runId: found.id });
      }

      yield* runs.upsertOne(cancelled);

      for (const wait of waiting) {
        yield* waits.deleteOne(wait);
      }

      return waiting;
    }).pipe(inUnitOfWork);

    const flow = { repo: found.repo, flow: found.flow, persona: found.persona };
    let stopped = Option.isNone(found.executionId) || Option.isSome(spoke);

    // A workflow that executes in this process is interrupted here; one in a
    // spoke stopped with its spoke, above.
    for (const executionId of Option.toArray(
      Option.filter(found.executionId, () => Option.isNone(spoke)),
    )) {
      yield* workflows.interrupt(flow, executionId);

      // Only a workflow executing here is waited for: one in a spoke no
      // process here runs stops with its spoke.
      if (workflows.runs(flow) && (yield* workflows.executing(found.id))) {
        stopped = yield* stopping(found, executionId);
      }
    }

    yield* workflows.note(found.id, noteOf(cancelled));

    const leftForPerson: Array<string> = [];

    // A run that lost its item leaves everything on it, worktree included, to
    // the run that took it over, and for a person to look at. One that ended at
    // a park leaves the same to the run that takes it up from its record, but
    // lets go of its claim ref, so that run may be on any machine or in CI
    // (and its ending's marker release lets go of any other claim ref it
    // holds, such as an epic's, #709); so does one interrupted by its hub's
    // stop, for the run that repeats its phase.
    if (
      cancelled.status === "lost" ||
      cancelled.status === "ended-at-park" ||
      cancelled.status === "interrupted"
    ) {
      const releasedClaims = yield* Option.match(
        Option.liftPredicate(cancelled, (run) => run.status !== "lost"),
        {
          onNone: () => Effect.succeed<ReadonlyArray<string>>([]),
          onSome: (run) => releaseClaimRefs(run, leftForPerson),
        },
      );

      yield* tellEnded(cancelled);

      const sessions = yield* closeSessionsLeft(
        yield* sessionsLeft(cancelled, spoke),
        leftForPerson,
      );

      return CancelledRun.make({
        run: RunView.make({ ...cancelled }),
        alreadyEnded: false,
        stopped,
        wakesCleared: parked.length,
        removedWorktrees: [],
        releasedClaims: [...releasedClaims],
        released: Option.none(),
        ...sessions,
        removedContainers: yield* removeContainersLeft(
          cancelled,
          sessions.openSessions,
          leftForPerson,
        ),
        leftForPerson,
        ...spokeExitOf(spoke),
      });
    }

    // Its sessions are closed first (ADR 23, decision 4, step 5): an agent
    // still working in a worktree as it is removed would go on spending in
    // it, may write into its path after it's gone, where the next run on the
    // item makes its worktree, and could commit after the check that keeps a
    // worktree holding work. A session still starting would instead find its
    // worktree gone and exit before it could be closed by its handle (#737).
    const { closedSessions, openSessions } = yield* closeSessionsLeft(
      yield* sessionsLeft(cancelled, spoke),
      leftForPerson,
    );

    // Then their containers, before the worktrees they mount go.
    const removedContainers = yield* removeContainersLeft(cancelled, openSessions, leftForPerson);

    // Worktrees another run in flight on the same issue or pull request may be
    // using stay, for the last run on it, or a person, to remove.
    const sharing = RunRootOps.sharingTarget(
      yield* runs.findMany(RunSpecifications.running),
      cancelled,
    );

    for (const other of sharing) {
      leftForPerson.push(
        `kept its worktrees: run ${shortRunId(other.id)} (${runLabel(other)}) is in flight on the same item`,
      );
    }

    const removing = Option.liftPredicate(cancelled, () => sharing.length === 0);

    const worktrees = yield* Option.match(removing, {
      onNone: (): Effect.Effect<WorktreeCleanup, CleanupFailed> =>
        Effect.succeed({ removed: [], kept: [] }),
      onSome: (run) => cleanup.removeWorktrees(run),
    }).pipe(
      Effect.catch((failure) =>
        describeFailure("removing its worktrees failed")(failure).pipe(
          Effect.map((said) => {
            leftForPerson.push(said);

            return { removed: [], kept: [] };
          }),
        ),
      ),
    );

    for (const kept of worktrees.kept) {
      leftForPerson.push(`kept worktree ${kept.path}: ${kept.reason}`);
    }

    // The claim ref goes first: it is what holds the issue or pull request.
    const releasedClaims = yield* releaseClaimRefs(cancelled, leftForPerson);
    const released = yield* releaseIssueClaim(cancelled, leftForPerson);

    yield* tellEnded(cancelled);

    return CancelledRun.make({
      run: RunView.make({ ...cancelled }),
      alreadyEnded: false,
      stopped,
      wakesCleared: parked.length,
      removedWorktrees: worktrees.removed,
      releasedClaims,
      released,
      closedSessions,
      openSessions,
      removedContainers,
      leftForPerson,
      ...spokeExitOf(spoke),
    });
  });

  return yield* ending.pipe(
    Effect.onError(() =>
      Option.match(spoke, {
        onNone: () => Effect.void,
        onSome: () => spokes.forget(found.id),
      }),
    ),
  );
});
