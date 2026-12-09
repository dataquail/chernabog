// What `chernabog gc` prints of the daemon's sweep of finished work (#926):
// the worktrees and snapshots it removed, or a dry run would, with the disk
// each held; the worktrees it kept, and why; what failed; and the disk
// freed, or that would be.

import * as Arr from "effect/Array";

import { type GcResult } from "../../../../interface/daemon/daemon.protocol.ts";
import { formatBytes } from "../../../../kernel/spoke-bounds.value-object.ts";

// The verbs for what was done, or would be.
const verbs = (dryRun: boolean) => {
  if (dryRun) {
    return { removing: "would remove", freeing: "would free" };
  }

  return { removing: "removed", freeing: "freed" };
};

export const describeGc = (result: GcResult): ReadonlyArray<string> => {
  const { snapshots, worktrees } = result;
  const { freeing, removing } = verbs(worktrees.dryRun);

  const freed = Arr.reduce(
    [...worktrees.removed, ...snapshots.removed],
    0,
    (total, each) => total + each.bytes,
  );

  return [
    ...worktrees.removed.map(
      (each) =>
        `${removing} worktree ${each.path} (${formatBytes(each.bytes)}): ${each.describe} is done`,
    ),
    ...worktrees.kept.map((each) => `kept worktree ${each.path}: ${each.reason}`),
    ...worktrees.failed.map((each) => `failed in ${each.repo}: ${each.message}`),
    ...snapshots.removed.map(
      (each) =>
        `${removing} snapshot ${each.name} (${formatBytes(each.bytes)}), which nothing runs from`,
    ),
    ...snapshots.failed.map((each) => `failed on snapshot ${each.name}: ${each.message}`),
    `${freeing} ${formatBytes(freed)}`,
  ];
};
