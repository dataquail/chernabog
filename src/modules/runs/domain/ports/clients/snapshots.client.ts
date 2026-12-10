import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { type CleanupFailed } from "../../run/run.errors.ts";
import { type SnapshotEntry } from "../../snapshot/snapshot.value-object.ts";

// The snapshots of `.chernabog/` under the home (#926), and the trees the
// repos this process loaded run now.
export type SnapshotsClientService = {
  readonly list: Effect.Effect<ReadonlyArray<SnapshotEntry>, CleanupFailed>;
  readonly loadedTrees: ReadonlyArray<string>;
  // The disk it holds, in bytes; 0 when that can't be told.
  readonly sizeOf: (entry: SnapshotEntry) => Effect.Effect<number>;
  readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, CleanupFailed>;
};

export class SnapshotsClient extends Context.Service<SnapshotsClient, SnapshotsClientService>()(
  "SnapshotsClient",
) {}
