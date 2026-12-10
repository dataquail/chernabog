import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

import { SnapshotsClient } from "../../domain/ports/clients/snapshots.client.ts";
import { CleanupFailed } from "../../domain/run/run.errors.ts";
import { type SnapshotEntry } from "../../domain/snapshot/snapshot.value-object.ts";

// A test's snapshots: those in the folder, the trees the loaded repos run,
// the disk each holds by name, the names whose removal fails with a message,
// and the names removed, in order.
export type FakeSnapshots = {
  entries: Array<SnapshotEntry>;
  readonly loadedTrees: ReadonlyArray<string>;
  readonly sizes: Record<string, number>;
  readonly refusing: Record<string, string>;
  readonly removed: Array<string>;
};

export const fakeSnapshots = (held: Partial<FakeSnapshots> = {}): FakeSnapshots => ({
  entries: [],
  loadedTrees: [],
  sizes: {},
  refusing: {},
  removed: [],
  ...held,
});

export const SnapshotsClientFake = (state: FakeSnapshots) =>
  Layer.succeed(
    SnapshotsClient,
    SnapshotsClient.of({
      list: Effect.sync(() => [...state.entries]),
      loadedTrees: state.loadedTrees,
      sizeOf: (entry) =>
        Effect.succeed(Option.getOrElse(Record.get(state.sizes, entry.name), () => 0)),
      remove: (entry) =>
        Option.match(Record.get(state.refusing, entry.name), {
          onSome: (message) => Effect.fail(new CleanupFailed({ message })),
          onNone: () =>
            Effect.sync(() => {
              state.removed.push(entry.name);
              state.entries = state.entries.filter((each) => each.name !== entry.name);
            }),
        }),
    }),
  );
