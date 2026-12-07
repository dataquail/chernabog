import { makeUnitOfWork } from "@effect-server-utils/unit-of-work";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effect } from "../../../../test/effect-test.ts";
import { DispatchedEvents, RecordedEvents, RecordedEventsInto } from "../../../../test/events.ts";
import { sqliteAfter } from "../../../../test/sqlite.ts";
import { RunId } from "../../../kernel/run-id.id.ts";
import { type LabelledContainer } from "../domain/ports/clients/run-cleanup.client.ts";
import { RunSpokesClient } from "../domain/ports/clients/run-spokes.client.ts";
import { CancelTarget, type EndAs } from "../domain/run/cancelled-run.value-object.ts";
import { type EndedSpoke } from "../domain/run/ended-spoke.value-object.ts";
import { RunAlreadyFinished } from "../domain/run/run.errors.ts";
import { RunFinished } from "../domain/run/run.events.ts";
import { RunRoot } from "../domain/run/run.root.ts";
import { RunSpecifications } from "../domain/run/run.specification.ts";
import { RunsRepository } from "../domain/run/runs.repository.ts";
import { RunMarkerRoot } from "../domain/run-marker/run-marker.root.ts";
import { RunMarkerSpecifications } from "../domain/run-marker/run-marker.specification.ts";
import { RunMarkersRepository } from "../domain/run-marker/run-markers.repository.ts";
import { endingOf } from "../domain/run-spoke/spoke-end-request.value-object.ts";
import { RunWaitRoot } from "../domain/run-wait/run-wait.root.ts";
import { RunWaitSpecifications } from "../domain/run-wait/run-wait.specification.ts";
import { RunWaitsRepository } from "../domain/run-wait/run-waits.repository.ts";
import { type FakeFlow, FlowsClientFake } from "../infrastructure/clients/flows.client-fake.ts";
import {
  type FakeHoldings,
  fakeHoldings,
  RunCleanupClientFake,
} from "../infrastructure/clients/run-cleanup.client-fake.ts";
import { RunLogsClientFake } from "../infrastructure/clients/run-logs.client-fake.ts";
import {
  type FakeSpokes,
  fakeSpokes,
  RunSpokesClientFake,
} from "../infrastructure/clients/run-spokes.client-fake.ts";
import {
  type FakeEngine,
  fakeEngine,
  WorkflowsClientFake,
} from "../infrastructure/clients/workflows.client-fake.ts";
import { RunMarkersRepositoryFake } from "../infrastructure/repositories/run-markers.repository-fake.ts";
import { RunWaitsRepositoryFake } from "../infrastructure/repositories/run-waits.repository-fake.ts";
import { RunWaitsRepositoryLive } from "../infrastructure/repositories/run-waits.repository-live.ts";
import { RunsRepositoryFake } from "../infrastructure/repositories/runs.repository-fake.ts";
import { RunsRepositoryLive } from "../infrastructure/repositories/runs.repository-live.ts";
import { StateDbTransactionDriverLive } from "../infrastructure/repositories/state-db.transaction-driver-live.ts";
import { findRunHandler } from "../queries/find-run.handler.ts";
import { cancelRunHandler } from "./cancel-run.handler.ts";

const run = (id: string, fields: Partial<RunRoot> = {}) =>
  RunRoot.make({
    id: RunId.make(id),
    coreVersion: "0.6.0",
    repo: "demo",
    persona: Option.some("bob"),
    flow: "review",
    itemKey: "pr-1",
    itemTitle: Option.none(),
    itemUrl: Option.none(),
    item: Option.none(),
    executionId: Option.some(`execution-${id}`),
    status: "running",
    currentStep: Option.none(),
    summary: Option.none(),
    startedAt: "2026-10-20T00:00:00.000Z",
    finishedAt: Option.none(),
    ...fields,
  });

const finished = run("done-1", {
  status: "done",
  summary: Option.some("merged"),
  finishedAt: Option.some("2026-10-21T00:00:00.000Z"),
});

const wait = (runId: string, deferred: string) =>
  RunWaitRoot.make({
    runId: RunId.make(runId),
    signal: "closed",
    deferred,
    token: "t",
    parkedAt: Option.none(),
  });

// An engine whose interrupted executions end at once, as the real one does.
const stoppingEngine = (...ids: ReadonlyArray<string>) => {
  const engine = fakeEngine();

  for (const id of ids) {
    engine.outcomes[`execution-${id}`] = { status: "failed", summary: "interrupted" };
  }

  return engine;
};

const runtime = (
  engine: FakeEngine,
  holdings: FakeHoldings,
  stored: {
    readonly runs: ReadonlyArray<RunRoot>;
    readonly waits?: ReadonlyArray<RunWaitRoot>;
    readonly markers?: ReadonlyArray<RunMarkerRoot>;
    readonly flows?: Readonly<Record<string, FakeFlow>>;
    readonly spokes?: FakeSpokes;
    // Where to write each event dispatched, in order, beside what else is.
    readonly events?: Array<string>;
  },
) =>
  Layer.mergeAll(
    Option.match(Option.fromUndefinedOr(stored.events), {
      onNone: () => RecordedEvents,
      onSome: RecordedEventsInto,
    }),
    RunsRepositoryFake(stored.runs),
    RunWaitsRepositoryFake(stored.waits ?? []),
    RunLogsClientFake(Object.fromEntries(stored.runs.map((one) => [one.id, ""]))),
    WorkflowsClientFake(engine),
    RunCleanupClientFake(holdings),
    RunMarkersRepositoryFake(stored.markers ?? []),
    FlowsClientFake(stored.flows ?? {}),
    RunSpokesClientFake(stored.spokes ?? fakeSpokes()),
  );

const heldMarker = (runId: string, name: string, fields: Partial<RunMarkerRoot> = {}) =>
  RunMarkerRoot.make({
    runId: RunId.make(runId),
    name,
    args: { of: name },
    keepOn: [],
    status: "held",
    heldAt: "2026-10-20T00:00:00.000Z",
    attempts: 0,
    lastError: Option.none(),
    nextAttemptAt: Option.none(),
    settledAt: Option.none(),
    ...fields,
  });

const markersOf = (runId: string) =>
  RunMarkersRepository.use((markers) =>
    markers.findMany(RunMarkerSpecifications.forRun(RunId.make(runId))),
  );

const byId = (asked: string) => CancelTarget.cases.ById.make({ asked });
const asAlice = { by: "alice", closeSessions: false, endAs: Option.none<EndAs>() };

const statusOf = (id: string) =>
  findRunHandler({ runId: RunId.make(id) }).pipe(
    Effect.map((found) => Option.map(found.run, (one) => one.status)),
  );

describe("cancelRunHandler", () => {
  const engine = stoppingEngine("a");
  const holdings = fakeHoldings();

  effect("ends a waiting run as cancelled, clears its waits and interrupts its workflow", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("a"), ...asAlice });

      expect(cancelled.run.status).toBe("cancelled");
      expect(Option.getOrThrow(cancelled.run.summary)).toMatch(
        /^cancelled by alice at .*, interrupted in await-closed:approved$/,
      );
      expect([cancelled.stopped, cancelled.wakesCleared]).toEqual([true, 2]);
      expect(engine.interrupted).toEqual(["execution-a"]);
      expect(engine.notes).toEqual([`a: ${Option.getOrThrow(cancelled.run.summary)}`]);
      expect(
        (yield* (yield* RunWaitsRepository).findMany(RunWaitSpecifications.all)).map(
          (left) => left.runId,
        ),
      ).toEqual([RunId.make("other")]);
      // A pull request's run holds no claim.
      expect([holdings.cleaned, holdings.released]).toEqual([["a"], []]);
      expect(yield* statusOf("a")).toEqual(Option.some("cancelled"));
      expect(yield* DispatchedEvents).toEqual([
        RunFinished.make({
          eventId: "a:finished",
          runId: RunId.make("a"),
          status: "cancelled",
          summary: Option.getOrThrow(cancelled.run.summary),
          finishedAt: Option.getOrThrow(cancelled.run.finishedAt),
        }),
      ]);
    }).pipe(
      Effect.provide(
        runtime(engine, holdings, {
          runs: [
            run("a", { currentStep: Option.some("await-closed:approved") }),
            run("other", { itemKey: "pr-2" }),
          ],
          waits: [wait("a", "one"), wait("a", "two"), wait("other", "three")],
        }),
      ),
    ),
  );

  const unknown = fakeEngine();

  effect("an unknown, ambiguous or finished run fails and changes nothing", () =>
    Effect.gen(function* () {
      const failures = [];

      for (const asked of ["nope", "ab", "done-1", "done"]) {
        failures.push(
          (yield* Effect.flip(cancelRunHandler({ target: byId(asked), ...asAlice })))._tag,
        );
      }

      expect(failures).toEqual([
        "RunNotNamed",
        "AmbiguousRunPrefix",
        "RunAlreadyFinished",
        "RunAlreadyFinished",
      ]);
      expect([unknown.interrupted, unknown.notes]).toEqual([[], []]);
      expect(yield* statusOf("done-1")).toEqual(Option.some("done"));
    }).pipe(
      Effect.provide(
        runtime(unknown, fakeHoldings(), {
          runs: [run("abc"), run("abd"), finished],
        }),
      ),
    ),
  );

  const prefixed = stoppingEngine("abc");

  effect("a prefix names the run in flight before finished ones", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("ab"), ...asAlice });

      expect(cancelled.run.id).toBe(RunId.make("abc"));
    }).pipe(
      Effect.provide(
        runtime(prefixed, fakeHoldings(), {
          runs: [run("abc"), run("abd", { ...finished, id: RunId.make("abd") })],
        }),
      ),
    ),
  );

  const byItem = stoppingEngine("mine");

  effect("names a run by its repo's item, narrowed by flow and persona", () =>
    Effect.gen(function* () {
      const target = CancelTarget.cases.ByItem.make({
        repo: "demo",
        itemKey: "pr-1",
        flow: Option.none(),
        persona: Option.none(),
      });

      const several = yield* Effect.flip(cancelRunHandler({ target, ...asAlice }));

      const missing = yield* Effect.flip(
        cancelRunHandler({ target: { ...target, itemKey: "pr-9" }, ...asAlice }),
      );

      const cancelled = yield* cancelRunHandler({
        target: { ...target, persona: Option.some("alice") },
        ...asAlice,
      });

      expect([several._tag, missing._tag]).toEqual(["SeveralRunsInFlight", "NoRunInFlight"]);
      expect(cancelled.run.id).toBe(RunId.make("mine"));
    }).pipe(
      Effect.provide(
        runtime(byItem, fakeHoldings(), {
          runs: [run("theirs"), run("mine", { persona: Option.some("alice") })],
        }),
      ),
    ),
  );

  const issueEngine = stoppingEngine("i");

  const issueHoldings = fakeHoldings({
    worktrees: {
      i: {
        removed: ["/w/auto-issue-7"],
        kept: [{ path: "/w/auto-issue-7@bob", reason: "it has uncommitted changes" }],
      },
    },
    claims: { i: { branch: "auto/issue-7", kept: Option.none() } },
    sessions: { i: [{ sessionId: "s", launcher: "orca", handle: "term-1", withPerson: false }] },
  });

  effect("releases an issue's claim and removes worktrees, leaving sessions open", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("i"), ...asAlice });

      expect(issueHoldings.released).toEqual([7]);
      expect(cancelled.removedWorktrees).toEqual(["/w/auto-issue-7"]);
      expect(cancelled.released).toEqual(
        Option.some({ issue: 7, deletedBranch: Option.some("auto/issue-7") }),
      );
      expect(cancelled.leftForPerson).toEqual([
        "kept worktree /w/auto-issue-7@bob: it has uncommitted changes",
      ]);
      expect([cancelled.openSessions.length, issueHoldings.closed]).toEqual([1, []]);
    }).pipe(
      Effect.provide(
        runtime(issueEngine, issueHoldings, {
          runs: [run("i", { flow: "implement", itemKey: "issue-7" })],
        }),
      ),
    ),
  );

  const stale = stoppingEngine("old");

  const staleHoldings = fakeHoldings({
    claims: { old: { branch: "auto/issue-9", kept: Option.none() } },
  });

  effect(
    "ends a run this binary can't resume as needing a person, cleaning up as a cancel does",
    () =>
      Effect.gen(function* () {
        const ended = yield* cancelRunHandler({
          target: byId("old"),
          by: "chernabog",
          closeSessions: false,
          endAs: Option.some<EndAs>({
            ending: "needs-human",
            reason: "it started under @chernabog/sdk 0.5.0",
          }),
        });

        expect([ended.run.status, ended.run.summary]).toEqual([
          "needs-human",
          Option.some("it started under @chernabog/sdk 0.5.0"),
        ]);
        expect(stale.interrupted).toEqual(["execution-old"]);
        expect(staleHoldings.released).toEqual([9]);
      }).pipe(
        Effect.provide(
          runtime(stale, staleHoldings, {
            runs: [run("old", { flow: "implement", itemKey: "issue-9", coreVersion: "0.5.0" })],
          }),
        ),
      ),
  );

  const gone = stoppingEngine("g");

  const goneHoldings = fakeHoldings({
    claimRefs: { g: ["issue-7"] },
    claims: { g: { branch: "auto/issue-7", kept: Option.some("it has 1 commit not on main") } },
    sessions: { g: [{ sessionId: "s", launcher: "orca", handle: "term-1", withPerson: false }] },
  });

  effect(
    "ends a run whose item went as superseded, with why, releasing it as a cancel does and leaving its session open",
    () =>
      Effect.gen(function* () {
        const ended = yield* cancelRunHandler({
          target: byId("g"),
          by: "chernabog",
          closeSessions: false,
          endAs: Option.some<EndAs>({ ending: "superseded", reason: "#7 was closed" }),
        });

        expect([ended.run.status, ended.run.summary]).toEqual([
          "superseded",
          Option.some("#7 was closed; interrupted in implement"),
        ]);
        expect(gone.interrupted).toEqual(["execution-g"]);
        expect(gone.notes).toEqual(["g: superseded: #7 was closed; interrupted in implement"]);
        expect(ended.releasedClaims).toEqual(["refs/chernabog/claims/issue-7"]);
        expect(goneHoldings.released).toEqual([7]);
        expect([ended.openSessions.length, goneHoldings.closed]).toEqual([1, []]);
        expect(yield* statusOf("g")).toEqual(Option.some("superseded"));
      }).pipe(
        Effect.provide(
          runtime(gone, goneHoldings, {
            runs: [
              run("g", {
                flow: "implement",
                itemKey: "issue-7",
                currentStep: Option.some("implement"),
              }),
            ],
          }),
        ),
      ),
  );

  const parkedEngine = stoppingEngine("p");
  const parkedHoldings = fakeHoldings({ claimRefs: { p: ["issue-8"] } });

  effect("ends a run still waiting on a signal at its park, letting its claim ref go", () =>
    Effect.gen(function* () {
      const ended = yield* cancelRunHandler({
        target: byId("p"),
        by: "chernabog",
        closeSessions: false,
        endAs: Option.some<EndAs>({ ending: "ended-at-park", reason: "it waits on CI" }),
      });

      expect(ended.run.status).toBe("ended-at-park");
      expect(parkedEngine.notes).toEqual([
        `p: ended-at-park: ${Option.getOrThrow(ended.run.summary)}`,
      ]);
      expect(ended.releasedClaims).toEqual(["refs/chernabog/claims/issue-8"]);
      expect(yield* statusOf("p")).toEqual(Option.some("ended-at-park"));
    }).pipe(
      Effect.provide(
        runtime(parkedEngine, parkedHoldings, {
          runs: [run("p", { flow: "implement", itemKey: "issue-8" })],
          waits: [wait("p", "ci")],
        }),
      ),
    ),
  );

  const wokenEngine = stoppingEngine("w");
  const wokenHoldings = fakeHoldings({ claimRefs: { w: ["issue-8"] } });

  effect("a run a signal woke since it was found parked is left running", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(
        cancelRunHandler({
          target: byId("w"),
          by: "chernabog",
          closeSessions: false,
          endAs: Option.some<EndAs>({ ending: "ended-at-park", reason: "it waits on CI" }),
        }),
      );

      expect(failure._tag).toBe("RunNotParked");
      expect([wokenEngine.interrupted, wokenEngine.notes]).toEqual([[], []]);
      expect(yield* statusOf("w")).toEqual(Option.some("running"));
    }).pipe(
      Effect.provide(
        runtime(wokenEngine, wokenHoldings, {
          runs: [run("w", { flow: "implement", itemKey: "issue-8" })],
        }),
      ),
    ),
  );

  const closing = stoppingEngine("i");

  const closingHoldings = fakeHoldings({
    claims: {
      i: { branch: "auto/issue-7", kept: Option.some("it has 2 commits not on main") },
    },
    sessions: { i: [{ sessionId: "s", launcher: "orca", handle: "term-1", withPerson: false }] },
  });

  effect("closes sessions only when asked, and keeps a branch with work on it", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({
        target: byId("i"),
        by: "alice",
        closeSessions: true,
        endAs: Option.none(),
      });

      expect(closingHoldings.closed).toEqual(["term-1"]);
      expect(cancelled.closedSessions.length).toBe(1);
      expect(cancelled.released).toEqual(Option.some({ issue: 7, deletedBranch: Option.none() }));
      expect(cancelled.leftForPerson).toEqual([
        "kept branch auto/issue-7: it has 2 commits not on main",
      ]);
    }).pipe(
      Effect.provide(
        runtime(closing, closingHoldings, {
          runs: [run("i", { flow: "implement", itemKey: "issue-7" })],
        }),
      ),
    ),
  );

  const failing = stoppingEngine("i");

  effect("cleanup that fails is left for a person, and the run stays cancelled", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("i"), ...asAlice });

      expect(cancelled.run.status).toBe("cancelled");
      expect(cancelled.leftForPerson).toEqual([
        "removing its worktrees failed: gh is down",
        "deleting its claim ref on issue-7 failed: gh is down",
        "releasing its claim on #7 failed: gh is down",
      ]);
      expect(yield* statusOf("i")).toEqual(Option.some("cancelled"));
    }).pipe(
      Effect.provide(
        runtime(failing, fakeHoldings({ failing: { i: "gh is down" } }), {
          runs: [run("i", { flow: "implement", itemKey: "issue-7" })],
        }),
      ),
    ),
  );

  const holding = stoppingEngine("issue-run", "pr-run");

  const holdingRefs = fakeHoldings({
    claimRefs: { "issue-run": ["issue-7"], "pr-run": ["pr-1"] },
  });

  effect("deletes the claim ref a run holds, on an issue or a pull request", () =>
    Effect.gen(function* () {
      const onIssue = yield* cancelRunHandler({ target: byId("issue-run"), ...asAlice });
      const onPull = yield* cancelRunHandler({ target: byId("pr-run"), ...asAlice });

      expect([onIssue.releasedClaims, onPull.releasedClaims]).toEqual([
        ["refs/chernabog/claims/issue-7"],
        ["refs/chernabog/claims/pr-1"],
      ]);
      expect([onIssue.alreadyEnded, onPull.alreadyEnded]).toEqual([false, false]);
    }).pipe(
      Effect.provide(
        runtime(holding, holdingRefs, {
          runs: [
            run("issue-run", { flow: "implement", itemKey: "issue-7" }),
            run("pr-run", { itemKey: "pr-1-changes-2" }),
          ],
        }),
      ),
    ),
  );

  const leftBehind = fakeEngine();
  const leftRefs = fakeHoldings({ claimRefs: { "ended-1": ["issue-7"] } });

  effect(
    "a run that ended with its claim ref still held keeps its ending, and only lets the ref go",
    () =>
      Effect.gen(function* () {
        const released = yield* cancelRunHandler({ target: byId("ended-1"), ...asAlice });

        expect(released.alreadyEnded).toBe(true);
        expect(released.run.status).toBe("done");
        expect(released.releasedClaims).toEqual(["refs/chernabog/claims/issue-7"]);
        expect([leftRefs.cleaned, leftRefs.released]).toEqual([[], []]);
        expect([leftBehind.interrupted, leftBehind.notes]).toEqual([[], []]);
        expect(yield* statusOf("ended-1")).toEqual(Option.some("done"));

        // Once it is gone there is nothing left to let go of.
        const again = yield* Effect.flip(cancelRunHandler({ target: byId("ended-1"), ...asAlice }));
        expect(again._tag).toBe("RunAlreadyFinished");
      }).pipe(
        Effect.provide(
          runtime(leftBehind, leftRefs, {
            runs: [
              run("ended-1", {
                ...finished,
                id: RunId.make("ended-1"),
                flow: "implement",
                itemKey: "issue-7",
              }),
            ],
          }),
        ),
      ),
  );

  const epicEnded = fakeEngine();
  const epicRefs = fakeHoldings({ claimRefs: { "epic-1": ["epic-814"] } });

  effect("a run that ended holding an epic's claim ref lets it go, by its marker's item", () =>
    Effect.gen(function* () {
      const released = yield* cancelRunHandler({ target: byId("epic-1"), ...asAlice });

      expect(released.alreadyEnded).toBe(true);
      expect(released.releasedClaims).toEqual(["refs/chernabog/claims/epic-814"]);
    }).pipe(
      Effect.provide(
        runtime(epicEnded, epicRefs, {
          runs: [
            run("epic-1", {
              ...finished,
              id: RunId.make("epic-1"),
              flow: "epic",
              itemKey: "issue-814",
            }),
          ],
          markers: [
            heldMarker("epic-1", "chernabog/claim-ref", {
              args: { item: "epic-814", runId: "epic-1" },
              status: "released",
            }),
          ],
        }),
      ),
    ),
  );

  // Ended well past the grace its ending has to release what it held.
  const endedLongAgo = run("ended-2", {
    ...finished,
    id: RunId.make("ended-2"),
    flow: "implement",
    itemKey: "issue-7",
  });

  const releases: NonNullable<FakeFlow["releases"]> = [];

  effect(
    "a run that ended holding markers has them released by their definitions, newest first",
    () =>
      Effect.gen(function* () {
        const released = yield* cancelRunHandler({ target: byId("ended-2"), ...asAlice });

        expect(released.alreadyEnded).toBe(true);
        expect(released.run.status).toBe("done");
        expect(released.releasedMarkers).toEqual([
          'queue-lease {"of":"queue-lease"}',
          'chernabog/claim-ref {"of":"chernabog/claim-ref"}',
        ]);
        expect(released.releasedClaims).toEqual([]);
        expect(releases.map((one) => [one.runId, one.name, one.args])).toEqual([
          ["ended-2", "queue-lease", { of: "queue-lease" }],
          ["ended-2", "chernabog/claim-ref", { of: "chernabog/claim-ref" }],
        ]);

        // Each is settled, and one to stay on this ending is left to the sweep.
        expect((yield* markersOf("ended-2")).map((one) => [one.name, one.status])).toEqual([
          ["chernabog/claim-ref", "released"],
          ["stays-on-done", "held"],
          ["queue-lease", "released"],
        ]);

        // Once they are gone there is nothing left to let go of.
        const again = yield* Effect.flip(cancelRunHandler({ target: byId("ended-2"), ...asAlice }));
        expect(again._tag).toBe("RunAlreadyFinished");
      }).pipe(
        Effect.provide(
          runtime(fakeEngine(), fakeHoldings(), {
            runs: [endedLongAgo],
            markers: [
              heldMarker("ended-2", "chernabog/claim-ref"),
              heldMarker("ended-2", "stays-on-done", { keepOn: ["done"] }),
              heldMarker("ended-2", "queue-lease"),
            ],
            flows: {
              "demo/implement": {
                items: [],
                markers: ["chernabog/claim-ref", "stays-on-done", "queue-lease"],
                releases,
              },
            },
          }),
        ),
      ),
  );

  effect("a marker that won't release is left for a person and for the sweep to retry", () =>
    Effect.gen(function* () {
      const left = yield* cancelRunHandler({ target: byId("ended-2"), ...asAlice });

      expect(left.leftForPerson).toEqual(["releasing queue-lease failed: the queue is down"]);
      expect((yield* markersOf("ended-2")).map((one) => [one.status, one.attempts])).toEqual([
        ["held", 1],
      ]);
    }).pipe(
      Effect.provide(
        runtime(fakeEngine(), fakeHoldings(), {
          runs: [endedLongAgo],
          markers: [heldMarker("ended-2", "queue-lease")],
          flows: {
            "demo/implement": {
              items: [],
              markers: ["queue-lease"],
              releaseFails: ["the queue is down"],
            },
          },
        }),
      ),
    ),
  );

  const stillReleasing: NonNullable<FakeFlow["releases"]> = [];

  effect("a marker its run's ending is still releasing is left to it", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(cancelRunHandler({ target: byId("ended-3"), ...asAlice }));

      expect(refused._tag).toBe("RunAlreadyFinished");
      expect(stillReleasing).toEqual([]);
    }).pipe(
      Effect.provide(
        runtime(fakeEngine(), fakeHoldings(), {
          runs: [
            run("ended-3", {
              ...finished,
              id: RunId.make("ended-3"),
              flow: "implement",
              finishedAt: Option.some("2999-01-01T00:00:00.000Z"),
            }),
          ],
          markers: [heldMarker("ended-3", "queue-lease")],
          flows: {
            "demo/implement": { items: [], markers: ["queue-lease"], releases: stillReleasing },
          },
        }),
      ),
    ),
  );

  const shared = stoppingEngine("review");

  const sharedHoldings = fakeHoldings({
    worktrees: { review: { removed: ["/w/review-pr-1@bob"], kept: [] } },
  });

  effect("keeps the worktrees while another run in flight is on the same pull request", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("review"), ...asAlice });

      expect(cancelled.run.status).toBe("cancelled");
      expect(sharedHoldings.cleaned).toEqual([]);
      expect(cancelled.removedWorktrees).toEqual([]);
      expect(cancelled.leftForPerson).toEqual([
        "kept its worktrees: run re-review (demo/re-review pr-1-review-1 as bob) is in flight on the same item",
      ]);
    }).pipe(
      Effect.provide(
        runtime(shared, sharedHoldings, {
          runs: [run("review"), run("re-review", { flow: "re-review", itemKey: "pr-1-review-1" })],
        }),
      ),
    ),
  );

  const apart = stoppingEngine("review");
  const apartHoldings = fakeHoldings();

  effect("a run in flight on another pull request doesn't keep them", () =>
    Effect.gen(function* () {
      yield* cancelRunHandler({ target: byId("review"), ...asAlice });

      expect(apartHoldings.cleaned).toEqual(["review"]);
    }).pipe(
      Effect.provide(
        runtime(apart, apartHoldings, {
          runs: [run("review"), run("other", { itemKey: "pr-2" })],
        }),
      ),
    ),
  );

  const unloaded = fakeEngine();
  unloaded.unloaded.push("demo/review");

  effect("a flow this process didn't load is interrupted without waiting on it", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("a"), ...asAlice });

      expect([cancelled.stopped, unloaded.interrupted]).toEqual([false, ["execution-a"]]);
    }).pipe(Effect.provide(runtime(unloaded, fakeHoldings(), { runs: [run("a")] }))),
  );

  const spoked = fakeEngine();
  spoked.inSpokes.push(RunId.make("a"));

  effect("a run whose workflow is in a spoke is interrupted without waiting on it", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("a"), ...asAlice });

      expect(cancelled.run.status).toBe("cancelled");
      expect([cancelled.stopped, spoked.interrupted]).toEqual([false, ["execution-a"]]);
    }).pipe(Effect.provide(runtime(spoked, fakeHoldings(), { runs: [run("a")] }))),
  );

  // A spoke live here, which saw its run still running when it was ended,
  // for the ending asked of it, unless another was asked first.
  const liveSpoke = (
    seen: Array<string>,
    spoke: Omit<EndedSpoke, "endedFor">,
    first: Option.Option<EndedSpoke["endedFor"]> = Option.none(),
  ) =>
    Layer.effect(
      RunSpokesClient,
      Effect.gen(function* () {
        const runs = yield* RunsRepository;

        return RunSpokesClient.of({
          end: (runId, request) =>
            Effect.gen(function* () {
              const ending = endingOf(request);
              const found = yield* runs.findOne(RunSpecifications.withId(runId));
              seen.push(
                `${ending} while ${Option.getOrElse(
                  Option.map(found, (one) => one.status),
                  () => "gone",
                )}`,
              );

              return Option.some({ ...spoke, endedFor: Option.getOrElse(first, () => ending) });
            }).pipe(Effect.orDie),
          forget: (runId) =>
            Effect.sync(() => {
              seen.push(`forgot ${runId}`);
            }),
        });
      }),
    );

  const reported = (sessionId: string) => ({
    adapter: "claude",
    sessionId,
    launch: `/l/${sessionId}`,
  });

  const inSpoke = (
    spokeOf: FakeEngine,
    held: FakeHoldings,
    seen: Array<string>,
    first: Option.Option<EndedSpoke["endedFor"]> = Option.none(),
  ) =>
    Layer.provideMerge(
      liveSpoke(seen, { exit: "killed by SIGTERM", sessions: [reported("s1")] }, first),
      runtime(spokeOf, held, { runs: [run("a")] }),
    );

  const spokeEngine = fakeEngine();
  spokeEngine.journals.push(RunId.make("a"));
  spokeEngine.inSpokes.push(RunId.make("a"));
  const spokeSeen: Array<string> = [];

  const spokeHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false }],
    },
  });

  effect(
    "a run whose spoke is live here ends the spoke and deletes its journal before it is recorded cancelled",
    () =>
      Effect.gen(function* () {
        const cancelled = yield* cancelRunHandler({ target: byId("a"), ...asAlice });

        // The spoke was ended while its run still ran, so what it reported
        // landed on a running run, and then the run was recorded.
        // The hub forgets the spoke once RunFinished says the run ended.
        expect(spokeSeen).toEqual(["cancelled while running"]);
        expect(spokeEngine.discarded).toEqual([RunId.make("a")]);
        expect(spokeEngine.interrupted).toEqual([]);
        expect(cancelled.run.status).toBe("cancelled");
        expect(cancelled.stopped).toBe(true);
        expect(cancelled.spokeExited).toBe("killed by SIGTERM");
        expect(yield* statusOf("a")).toEqual(Option.some("cancelled"));
        expect((yield* DispatchedEvents).map((event) => event._tag)).toEqual(["RunFinished"]);
        // Without --close-session, the session its spoke reported is left open.
        expect(cancelled.openSessions).toEqual([
          { sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false },
        ]);
        expect(spokeHoldings.closed).toEqual([]);
      }).pipe(Effect.provide(inSpoke(spokeEngine, spokeHoldings, spokeSeen))),
  );

  const closingSpokeHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false }],
    },
  });

  effect("with --close-session, closes the sessions its spoke reported by their handles", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({
        target: byId("a"),
        by: "alice",
        closeSessions: true,
        endAs: Option.none(),
      });

      expect(closingSpokeHoldings.closed).toEqual(["term-1"]);
      expect(cancelled.closedSessions).toEqual([
        { sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false },
      ]);
      expect(cancelled.openSessions).toEqual([]);
    }).pipe(Effect.provide(inSpoke(fakeEngine(), closingSpokeHoldings, []))),
  );

  // A run a stopped process left, ended as the foreground run's takeover and
  // the hub's reap end one: closing its sessions, sparing a person's.
  const endLeftRun = (held: FakeHoldings) =>
    cancelRunHandler({
      target: byId("a"),
      by: "chernabog",
      closeSessions: true,
      sparePersonSessions: true,
      endAs: Option.some({ ending: "interrupted", reason: "its process stopped" }),
    }).pipe(Effect.provide(inSpoke(fakeEngine(), held, [])));

  const agentHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false }],
    },
  });

  effect("a run a stopped process left, ended as interrupted, closes its agent's session", () =>
    Effect.gen(function* () {
      const ended = yield* endLeftRun(agentHoldings);

      expect(ended.run.status).toBe("interrupted");
      expect(agentHoldings.closed).toEqual(["term-1"]);
      expect(ended.openSessions).toEqual([]);
    }),
  );

  const personHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-2", withPerson: true }],
    },
  });

  effect("a run a stopped process left, ended as interrupted, leaves a person's session open", () =>
    Effect.gen(function* () {
      const ended = yield* endLeftRun(personHoldings);

      expect(ended.run.status).toBe("interrupted");
      expect(personHoldings.closed).toEqual([]);
      expect(ended.openSessions.map((session) => session.handle)).toEqual(["term-2"]);
      expect(ended.leftForPerson).toContain("left orca session term-2 open: a person works in it");
    }),
  );

  const askedHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-2", withPerson: true }],
    },
  });

  effect("a person's --close-session closes even a session a person works in", () =>
    Effect.gen(function* () {
      yield* cancelRunHandler({
        target: byId("a"),
        by: "alice",
        closeSessions: true,
        endAs: Option.none(),
      });

      expect(askedHoldings.closed).toEqual(["term-2"]);
    }).pipe(Effect.provide(inSpoke(fakeEngine(), askedHoldings, []))),
  );

  const lostSeen: Array<string> = [];

  const lostHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false }],
    },
  });

  effect("a run lost while its spoke lives ends the spoke as lost, and keeps its sessions", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({
        target: byId("a"),
        by: "chernabog",
        closeSessions: false,
        endAs: Option.some({ ending: "lost", reason: "taken over" }),
      });

      expect(lostSeen).toEqual(["lost while running"]);
      expect(cancelled.run.status).toBe("lost");
      expect(cancelled.spokeExited).toBe("killed by SIGTERM");
      expect(lostHoldings.closed).toEqual([]);
    }).pipe(Effect.provide(inSpoke(fakeEngine(), lostHoldings, lostSeen))),
  );

  const boundEngine = fakeEngine();
  boundEngine.journals.push(RunId.make("a"));
  const boundSeen: Array<string> = [];

  const boundHoldings = fakeHoldings({
    sessions: {
      earlier: [{ sessionId: "s1", launcher: "orca", handle: "term-1", withPerson: false }],
    },
  });

  effect(
    "a spoke past a bound is ended as failed, naming the bound, and its sessions are closed",
    () =>
      Effect.gen(function* () {
        const failed = yield* cancelRunHandler({
          target: byId("a"),
          by: "chernabog",
          closeSessions: true,
          endAs: Option.some({
            ending: "failed",
            reason: "ended past its idle bound: 31m over 30m",
          }),
        });

        // The spoke was ended for failed while its run still ran, and its
        // journal deleted, before the run was recorded.
        expect(boundSeen).toEqual(["failed while running"]);
        expect(boundEngine.discarded).toEqual([RunId.make("a")]);
        expect(failed.run.status).toBe("failed");
        expect(Option.getOrElse(failed.run.summary, () => "")).toContain(
          "ended past its idle bound: 31m over 30m",
        );
        expect(yield* statusOf("a")).toEqual(Option.some("failed"));
        expect(boundHoldings.closed).toEqual(["term-1"]);
        expect(failed.openSessions).toEqual([]);
        // Its sessions closed before its worktrees went, so a session still
        // starting can't find its worktree gone and exit unclosed (#737).
        expect(boundHoldings.events).toEqual(["closed term-1", "removed the worktrees of a"]);
        expect((yield* DispatchedEvents).map((event) => event._tag)).toEqual(["RunFinished"]);
      }).pipe(Effect.provide(inSpoke(boundEngine, boundHoldings, boundSeen))),
  );

  const raceEngine = fakeEngine();
  const raceSeen: Array<string> = [];
  raceEngine.journals.push(RunId.make("a"));

  effect("a spoke another ending was asked of first is that ending's: this one is refused", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        cancelRunHandler({
          target: byId("a"),
          by: "chernabog",
          closeSessions: false,
          endAs: Option.some({ ending: "superseded", reason: "its item went" }),
        }),
      );

      expect(refused).toEqual(new RunAlreadyFinished({ runId: RunId.make("a"), status: "lost" }));
      // Whoever asked for lost records it, and deletes the journal.
      expect(yield* statusOf("a")).toEqual(Option.some("running"));
      expect(raceEngine.discarded).toEqual([]);
      expect(yield* DispatchedEvents).toEqual([]);
      // The spoke is still the first ending's: this command forgets nothing.
      expect(raceSeen).toEqual(["superseded while running"]);
    }).pipe(Effect.provide(inSpoke(raceEngine, fakeHoldings(), raceSeen, Option.some("lost")))),
  );

  const failingSeen: Array<string> = [];

  effect(
    "a command that fails after ending the spoke forgets it, so a later ending isn't refused",
    () =>
      Effect.gen(function* () {
        // Ended at its park, but no longer waiting: refused once the spoke is ended.
        const refused = yield* Effect.flip(
          cancelRunHandler({
            target: byId("a"),
            by: "chernabog",
            closeSessions: false,
            endAs: Option.some({ ending: "ended-at-park", reason: "parked" }),
          }),
        );

        expect(refused._tag).toBe("RunNotParked");
        expect(failingSeen).toEqual(["ended-at-park while running", "forgot a"]);
      }).pipe(Effect.provide(inSpoke(fakeEngine(), fakeHoldings(), failingSeen))),
  );

  const unexecuted = fakeEngine();

  effect("a run with no execution yet is cancelled with nothing to interrupt", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("a"), ...asAlice });

      expect([cancelled.stopped, unexecuted.interrupted]).toEqual([true, []]);
    }).pipe(
      Effect.provide(
        runtime(unexecuted, fakeHoldings(), {
          runs: [run("a", { executionId: Option.none() })],
        }),
      ),
    ),
  );

  // The stores in state.db, whose waits fail to go once the run is saved.
  const failingWaits = Layer.effect(
    RunWaitsRepository,
    Effect.gen(function* () {
      const live = yield* RunWaitsRepository;

      return RunWaitsRepository.of({ ...live, deleteOne: () => Effect.die("the disk filled up") });
    }),
  ).pipe(Layer.provide(RunWaitsRepositoryLive));

  const stateDb = (stopping: FakeEngine) =>
    Layer.mergeAll(
      RecordedEvents,
      RunsRepositoryLive,
      failingWaits,
      // In place of the pass-through one RecordedEvents brings: a later layer wins.
      makeUnitOfWork().pipe(Layer.provide(StateDbTransactionDriverLive)),
      RunLogsClientFake({ a: "" }),
      WorkflowsClientFake(stopping),
      RunCleanupClientFake(fakeHoldings()),
      RunMarkersRepositoryFake([]),
      FlowsClientFake({}),
      RunSpokesClientFake(fakeSpokes()),
    ).pipe(Layer.provideMerge(sqliteAfter(Effect.void)));

  const brokenDisk = stoppingEngine("a");

  effect("a failure after the run is saved leaves state.db as it was", () =>
    Effect.gen(function* () {
      yield* (yield* RunsRepository).upsertOne(run("a"));
      yield* (yield* RunWaitsRepository).upsertOne(wait("a", "one"));

      const ended = yield* cancelRunHandler({ target: byId("a"), ...asAlice }).pipe(
        Effect.as("cancelled"),
        Effect.catchDefect(() => Effect.succeed("died")),
      );

      expect(ended).toBe("died");
      expect(yield* statusOf("a")).toEqual(Option.some("running"));
      expect(
        (yield* (yield* RunWaitsRepository).findMany(RunWaitSpecifications.all)).map(
          (left) => left.deferred,
        ),
      ).toEqual(["one"]);
      // Nothing was asked of the engine for a run that wasn't cancelled.
      expect(brokenDisk.interrupted).toEqual([]);
    }).pipe(Effect.provide(stateDb(brokenDisk))),
  );
});

// A container labelled with run `runId`, and with its session, if any.
const container = (
  id: string,
  runId: string,
  sessionId: Option.Option<string>,
): LabelledContainer => ({ runtime: "docker", id, runId, sessionId, launched: true });

// ADR 24, decision 9: cancel removes a run's containers by its label.
describe("cancelRunHandler and the run's containers", () => {
  const sessions = {
    c: [
      { sessionId: "agent", launcher: "orca", handle: "term-1", withPerson: false },
      { sessionId: "person", launcher: "orca", handle: "term-2", withPerson: true },
    ],
  };

  const withContainers = () =>
    fakeHoldings({
      sessions,
      containers: [
        container("k1", "c", Option.some("agent")),
        container("k2", "c", Option.some("person")),
        container("k3", "c", Option.none()),
        container("k4", "other", Option.some("elsewhere")),
      ],
    });

  const closingHeld = withContainers();

  effect(
    "removes a session's container it closes, and any of the run's no session holds, before it says the run ended",
    () =>
      Effect.gen(function* () {
        const cancelled = yield* cancelRunHandler({
          target: byId("c"),
          by: "alice",
          closeSessions: true,
          sparePersonSessions: true,
          endAs: Option.none(),
        });

        expect(cancelled.removedContainers).toEqual([
          { runtime: "docker", id: "k1" },
          { runtime: "docker", id: "k3" },
        ]);
        // A person's session it leaves open keeps its container, which its
        // own __launch removes as it exits; another run's is that run's.
        expect(closingHeld.containers.map((left) => left.id)).toEqual(["k2", "k4"]);
        expect(closingHeld.events).toEqual([
          "closed term-1",
          "removed k1",
          "removed k3",
          "removed the worktrees of c",
          "dispatched RunFinished",
        ]);
      }).pipe(
        Effect.provide(
          runtime(stoppingEngine("c"), closingHeld, {
            runs: [run("c", { flow: "implement", itemKey: "issue-7" })],
            events: closingHeld.events,
          }),
        ),
      ),
  );

  const leavingHeld = withContainers();

  effect("without --close-session, keeps the containers of the sessions it leaves open", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("c"), ...asAlice });

      expect(cancelled.removedContainers).toEqual([{ runtime: "docker", id: "k3" }]);
      expect(leavingHeld.containers.map((left) => left.id)).toEqual(["k1", "k2", "k4"]);
    }).pipe(
      Effect.provide(
        runtime(stoppingEngine("c"), leavingHeld, {
          runs: [run("c", { flow: "implement", itemKey: "issue-7" })],
        }),
      ),
    ),
  );

  const interruptedHeld = withContainers();

  effect("a run ended as interrupted removes its agent's container, not a person's", () =>
    Effect.gen(function* () {
      const ended = yield* cancelRunHandler({
        target: byId("c"),
        by: "chernabog",
        closeSessions: true,
        sparePersonSessions: true,
        endAs: Option.some({ ending: "interrupted", reason: "its process stopped" }),
      });

      expect(ended.run.status).toBe("interrupted");
      expect(ended.removedContainers).toEqual([
        { runtime: "docker", id: "k1" },
        { runtime: "docker", id: "k3" },
      ]);
      expect(interruptedHeld.containers.map((left) => left.id)).toEqual(["k2", "k4"]);
    }).pipe(
      Effect.provide(
        runtime(stoppingEngine("c"), interruptedHeld, {
          runs: [run("c", { flow: "implement", itemKey: "issue-7" })],
        }),
      ),
    ),
  );

  const downHeld = fakeHoldings({
    containers: [container("k1", "c", Option.none())],
    failingRuntimes: { docker: "`docker ps` failed: Cannot connect to the Docker daemon" },
  });

  effect("a runtime that doesn't answer is left for a person, and the run stays cancelled", () =>
    Effect.gen(function* () {
      const cancelled = yield* cancelRunHandler({ target: byId("c"), ...asAlice });

      expect(cancelled.run.status).toBe("cancelled");
      expect(cancelled.removedContainers).toEqual([]);
      expect(cancelled.leftForPerson).toContain(
        "removing its containers failed: `docker ps` failed: Cannot connect to the Docker daemon",
      );
      expect(yield* statusOf("c")).toEqual(Option.some("cancelled"));
    }).pipe(
      Effect.provide(
        runtime(stoppingEngine("c"), downHeld, {
          runs: [run("c", { flow: "implement", itemKey: "issue-7" })],
        }),
      ),
    ),
  );
});
