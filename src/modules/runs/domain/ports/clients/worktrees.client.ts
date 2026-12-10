import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { type CleanupFailed } from "../../run/run.errors.ts";
import { type WorktreeFacts } from "../../worktree/worktree.value-object.ts";

// Every worktree under the home of the repos this process loaded, with what
// decides whether it goes; and each repo, or worktree, it couldn't read, with why.
export type WorktreeListing = {
  readonly worktrees: ReadonlyArray<WorktreeFacts>;
  readonly failed: ReadonlyArray<{ readonly repo: string; readonly message: string }>;
};

// The worktrees chernabog prepared for the repos this process loaded, under
// its home (#926), each read as the persona that runs its repo. It never
// lists or touches a worktree outside the home, such as a person's own.
export type WorktreesClientService = {
  readonly list: Effect.Effect<WorktreeListing>;
  // The disk it holds, in bytes; 0 when that can't be told.
  readonly sizeOf: (worktree: WorktreeFacts) => Effect.Effect<number>;
  // Removes it, and its local branch once no other worktree has it checked out.
  readonly remove: (worktree: WorktreeFacts) => Effect.Effect<void, CleanupFailed>;
};

export class WorktreesClient extends Context.Service<WorktreesClient, WorktreesClientService>()(
  "WorktreesClient",
) {}
