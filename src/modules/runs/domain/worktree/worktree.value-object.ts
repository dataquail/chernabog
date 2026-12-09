// The worktrees chernabog prepares for a repo's runs, under its home, and
// when one's work is finished (#926): an implement run's claim branch, a pull
// request's branch, a review's or merge's detached checkout. Each stays while
// its work item is open, for the runs that go back to it; once the item is
// done, and nothing would be lost, it can go.

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

// What a worktree was for on GitHub, as the worktrees client found it.
export const WorkFound = Schema.TaggedStruct("Found", {
  // The work items a run on this work is for, by the SDK's keys: the pull
  // request's `pr-<n>`, and a claim branch's `issue-<n>`.
  items: Schema.Array(Schema.String),
  // Whether it's done: a pull request merged or closed, an issue closed
  // with no pull request from its branch.
  finished: Schema.Boolean,
  // How a person would name it: "pull request #7 (merged)".
  describe: Schema.String,
});

// A worktree whose work it can't tell, with why: one it never removes.
export const WorkUnknown = Schema.TaggedStruct("Unknown", { reason: Schema.String });

export const WorktreeWork = Schema.Union([WorkFound, WorkUnknown]);

export type WorktreeWork = typeof WorktreeWork.Type;

// One worktree under the home, and what decides whether it goes.
export const WorktreeFacts = Schema.Struct({
  repo: Schema.String,
  path: Schema.String,
  // The branch it has checked out; none for a detached checkout.
  branch: Schema.Option(Schema.String),
  work: WorktreeWork,
  // Why it holds work a person may want that nothing else keeps, if it
  // does: uncommitted changes, or commits on no remote that its pull
  // request's head doesn't have either.
  unsaved: Schema.Option(Schema.String),
});

export type WorktreeFacts = typeof WorktreeFacts.Type;

// A worktree to remove, with the work it was for; or one to keep, and why.
export type ReapVerdict =
  | { readonly remove: true; readonly describe: string }
  | { readonly remove: false; readonly reason: string };

const keep = (reason: string): ReapVerdict => ({ remove: false, reason });

// Whether a worktree goes, given the work items runs in flight are for, as
// their own or as subjects. Only finished work goes, and only when no run is
// on it and it holds nothing a person may want.
export const reapVerdict = (facts: WorktreeFacts, busy: ReadonlySet<string>): ReapVerdict => {
  const work = facts.work;

  if (Predicate.isTagged(work, "Unknown")) {
    return keep(work.reason);
  }

  if (!work.finished) {
    return keep(`${work.describe} is still open`);
  }

  const inFlight = Arr.findFirst(work.items, (item) => busy.has(item));

  if (Option.isSome(inFlight)) {
    return keep(`a run is in flight on ${inFlight.value}`);
  }

  return Option.match(facts.unsaved, {
    onNone: (): ReapVerdict => ({ remove: true, describe: work.describe }),
    onSome: keep,
  });
};

// A worktree removed, or that a dry run would remove, with the disk it held.
export const ReapedWorktree = Schema.Struct({
  repo: Schema.String,
  path: Schema.String,
  branch: Schema.Option(Schema.String),
  describe: Schema.String,
  bytes: Schema.Finite,
});

// What a sweep of the worktrees did, or a dry run would: the worktrees
// removed, those kept and why, and each repo or worktree that failed.
export class ReapedWorktrees extends Schema.Class<
  ReapedWorktrees,
  { readonly brand: "ReapedWorktrees" }
>("ReapedWorktrees")({
  dryRun: Schema.Boolean,
  removed: Schema.Array(ReapedWorktree),
  kept: Schema.Array(
    Schema.Struct({ repo: Schema.String, path: Schema.String, reason: Schema.String }),
  ),
  failed: Schema.Array(Schema.Struct({ repo: Schema.String, message: Schema.String })),
}) {}
