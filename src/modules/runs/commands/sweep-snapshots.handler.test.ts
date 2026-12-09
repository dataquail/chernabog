import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { effectOnTestClock as effect } from "../../../../test/effect-test.ts";
import { RecordedEvents } from "../../../../test/events.ts";
import { RunId } from "../../../kernel/run-id.id.ts";
import { RunRoot } from "../domain/run/run.root.ts";
import { type SnapshotEntry } from "../domain/snapshot/snapshot.value-object.ts";
import {
  type FakeSnapshots,
  fakeSnapshots,
  SnapshotsClientFake,
} from "../infrastructure/clients/snapshots.client-fake.ts";
import { RunsRepositoryFake } from "../infrastructure/repositories/runs.repository-fake.ts";
import { sweepSnapshotsHandler } from "./sweep-snapshots.handler.ts";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-09T12:00:00Z");

const run = (id: string, status: RunRoot["status"], tree: string) =>
  RunRoot.make({
    id: RunId.make(id),
    coreVersion: "0.6.0",
    repo: "demo",
    persona: Option.none(),
    flow: "implement",
    itemKey: "issue-1",
    itemTitle: Option.none(),
    itemUrl: Option.none(),
    item: Option.none(),
    executionId: Option.none(),
    status,
    configTree: Option.some(tree),
    currentStep: Option.none(),
    summary: Option.none(),
    startedAt: "2026-11-01T00:00:00.000Z",
    finishedAt: Option.none(),
  });

const entry = (name: string, hoursAgo: number): SnapshotEntry => ({
  name,
  path: `/home/snapshots/${name}`,
  usedAt: NOW - hoursAgo * HOUR,
});

const runtime = (state: FakeSnapshots) =>
  Layer.mergeAll(
    RecordedEvents,
    RunsRepositoryFake([run("live", "running", "resumed"), run("done", "done", "ended")]),
    SnapshotsClientFake(state),
  );

const at = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  TestClock.setTime(NOW).pipe(Effect.andThen(body));

// #926: the sweep removes the snapshots nothing runs from.
describe("sweepSnapshotsHandler", () => {
  const folder = () =>
    fakeSnapshots({
      entries: [
        entry("stale", 48),
        // An ended run's tree, unused for days: nothing runs from it.
        entry("ended", 72),
        entry("current", 24 * 30),
        entry("resumed", 24 * 30),
        entry("fresh", 2),
        entry("crashed.partial-a1", 3),
        entry("making.partial-b2", 0.1),
      ],
      loadedTrees: ["current"],
      sizes: { stale: 50_000_000 },
    });

  effect("removes what no loaded repo or run in flight uses and wasn't used today", () => {
    const state = folder();

    return at(
      Effect.gen(function* () {
        const swept = yield* sweepSnapshotsHandler({ dryRun: false });

        expect(swept.removed).toEqual([
          { name: "stale", bytes: 50_000_000 },
          { name: "ended", bytes: 0 },
          { name: "crashed.partial-a1", bytes: 0 },
        ]);
        expect(swept.failed).toEqual([]);
        expect(state.entries.map((each) => each.name)).toEqual([
          "current",
          "resumed",
          "fresh",
          "making.partial-b2",
        ]);
      }),
    ).pipe(Effect.provide(runtime(state)));
  });

  effect("a dry run removes nothing", () => {
    const state = folder();

    return at(
      Effect.gen(function* () {
        const swept = yield* sweepSnapshotsHandler({ dryRun: true });

        expect(swept.removed.map((each) => each.name)).toEqual([
          "stale",
          "ended",
          "crashed.partial-a1",
        ]);
        expect(state.removed).toEqual([]);
      }),
    ).pipe(Effect.provide(runtime(state)));
  });

  effect("a removal that fails is reported, and a repeat removes nothing twice", () => {
    const state = fakeSnapshots({
      entries: [entry("stale", 48), entry("locked", 48)],
      refusing: { locked: "EACCES: permission denied" },
    });

    return at(
      Effect.gen(function* () {
        const first = yield* sweepSnapshotsHandler({ dryRun: false });
        const again = yield* sweepSnapshotsHandler({ dryRun: false });

        expect(first.failed).toEqual([{ name: "locked", message: "EACCES: permission denied" }]);
        expect(again.removed).toEqual([]);
        expect(state.removed).toEqual(["stale"]);
      }),
    ).pipe(Effect.provide(runtime(state)));
  });
});
