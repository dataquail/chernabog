import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { WorktreesClient } from "../domain/ports/clients/worktrees.client.ts";
import { RunSpecifications } from "../domain/run/run.specification.ts";
import { RunsRepository } from "../domain/run/runs.repository.ts";
import {
  ReapedWorktrees,
  reapVerdict,
  type WorktreeFacts,
} from "../domain/worktree/worktree.value-object.ts";

// The work items runs in flight are for, as their own or as subjects. Its
// read of state.db is the command's unit of work; GitHub and git are asked
// outside it.
const busyItems = RunsRepository.use((runs) => runs.findMany(RunSpecifications.running)).pipe(
  Effect.map((running) => new Set(running.flatMap((run) => [run.itemKey, ...run.subjects]))),
  withUnitOfWork,
  // state.db is a file on this machine: it has no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);

export const reapWorktreesHandler = Effect.fn("reapWorktreesHandler")(function* (payload: {
  readonly dryRun: boolean;
}) {
  const worktrees = yield* WorktreesClient;
  const listing = yield* worktrees.list;

  // Read after the listing, so a run that started while GitHub was asked
  // about its worktree still keeps it.
  const busy = yield* busyItems;

  const removed: Array<ReapedWorktrees["removed"][number]> = [];
  const kept: Array<ReapedWorktrees["kept"][number]> = [];
  const failed = [...listing.failed];

  const reaped = (worktree: WorktreeFacts, describe: string, bytes: number) => ({
    repo: worktree.repo,
    path: worktree.path,
    branch: worktree.branch,
    describe,
    bytes,
  });

  for (const worktree of listing.worktrees) {
    const verdict = reapVerdict(worktree, busy);

    if (!verdict.remove) {
      kept.push({ repo: worktree.repo, path: worktree.path, reason: verdict.reason });
      continue;
    }

    const describe = verdict.describe;
    const bytes = yield* worktrees.sizeOf(worktree);

    if (payload.dryRun) {
      removed.push(reaped(worktree, describe, bytes));
      continue;
    }

    const removing = yield* worktrees.remove(worktree).pipe(Effect.result);

    if (Result.isFailure(removing)) {
      failed.push({
        repo: worktree.repo,
        message: `${worktree.path}: ${removing.failure.message}`,
      });
    } else {
      removed.push(reaped(worktree, describe, bytes));
    }
  }

  return ReapedWorktrees.make({ dryRun: payload.dryRun, removed, kept, failed });
});
