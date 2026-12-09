// The snapshots of `.chernabog/` under the home, one a tree, each with its
// own node_modules, and when one can go (#926). A snapshot is made again when
// a run needs it, so one only goes once nothing runs from it: not the tree a
// loaded repo runs now, nor one a run in flight started from, nor one used
// within the last day. A half-made one an extraction that crashed left goes
// once it's an hour old.

import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

// One entry of the snapshots folder.
export type SnapshotEntry = {
  // The folder's name: a tree's hash, or `<tree>.partial-<random>` while it's made.
  readonly name: string;
  readonly path: string;
  // When it was last made or read, in milliseconds since the epoch.
  readonly usedAt: number;
};

export const SNAPSHOT_KEPT_FOR = Duration.days(1);
export const PARTIAL_KEPT_FOR = Duration.hours(1);

const PARTIAL = /\.partial-/;

export type SnapshotVerdict =
  { readonly remove: true } | { readonly remove: false; readonly reason: string };

const keep = (reason: string): SnapshotVerdict => ({ remove: false, reason });

const olderThan = (entry: SnapshotEntry, now: number, age: Duration.Duration) =>
  now - entry.usedAt > Duration.toMillis(age);

// Whether a snapshot goes, given the trees in use: those the loaded repos
// run, and those runs in flight started from.
export const snapshotVerdict = (
  entry: SnapshotEntry,
  inUse: ReadonlySet<string>,
  now: number,
): SnapshotVerdict => {
  if (PARTIAL.test(entry.name)) {
    if (olderThan(entry, now, PARTIAL_KEPT_FOR)) {
      return { remove: true };
    }

    return keep("it is being made");
  }

  if (inUse.has(entry.name)) {
    return keep("a loaded repo or a run in flight uses it");
  }

  if (!olderThan(entry, now, SNAPSHOT_KEPT_FOR)) {
    return keep("it was used within the last day");
  }

  return { remove: true };
};

// What a sweep of the snapshots did, or a dry run would: those removed with
// the disk each held, and each that failed. Those kept aren't listed: most
// are kept for being in use, which says nothing a person acts on.
export class SweptSnapshots extends Schema.Class<
  SweptSnapshots,
  { readonly brand: "SweptSnapshots" }
>("SweptSnapshots")({
  dryRun: Schema.Boolean,
  removed: Schema.Array(Schema.Struct({ name: Schema.String, bytes: Schema.Finite })),
  failed: Schema.Array(Schema.Struct({ name: Schema.String, message: Schema.String })),
}) {}
