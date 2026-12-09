import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { SnapshotsClient } from "../domain/ports/clients/snapshots.client.ts";
import { RunSpecifications } from "../domain/run/run.specification.ts";
import { RunsRepository } from "../domain/run/runs.repository.ts";
import { snapshotVerdict, SweptSnapshots } from "../domain/snapshot/snapshot.value-object.ts";

// The trees runs in flight started from. Its read of state.db is the
// command's unit of work; the folder is changed outside it.
const runningTrees = RunsRepository.use((runs) => runs.findMany(RunSpecifications.running)).pipe(
  Effect.map((running) => running.flatMap((run) => Option.toArray(run.configTree))),
  withUnitOfWork,
  // state.db is a file on this machine: it has no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);

export const sweepSnapshotsHandler = Effect.fn("sweepSnapshotsHandler")(function* (payload: {
  readonly dryRun: boolean;
}) {
  const snapshots = yield* SnapshotsClient;
  const listing = yield* snapshots.list.pipe(Effect.result);

  if (Result.isFailure(listing)) {
    return SweptSnapshots.make({
      dryRun: payload.dryRun,
      removed: [],
      failed: [{ name: "snapshots", message: listing.failure.message }],
    });
  }

  // Read after the listing, so a run that started meanwhile keeps its tree.
  const inUse = new Set([...snapshots.loadedTrees, ...(yield* runningTrees)]);
  const now = DateTime.toEpochMillis(yield* DateTime.now);

  const removed: Array<SweptSnapshots["removed"][number]> = [];
  const failed: Array<SweptSnapshots["failed"][number]> = [];

  for (const entry of listing.success) {
    if (!snapshotVerdict(entry, inUse, now).remove) {
      continue;
    }

    const bytes = yield* snapshots.sizeOf(entry);

    if (payload.dryRun) {
      removed.push({ name: entry.name, bytes });
      continue;
    }

    const removing = yield* snapshots.remove(entry).pipe(Effect.result);

    if (Result.isFailure(removing)) {
      failed.push({ name: entry.name, message: removing.failure.message });
    } else {
      removed.push({ name: entry.name, bytes });
    }
  }

  return SweptSnapshots.make({ dryRun: payload.dryRun, removed, failed });
});
