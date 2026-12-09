import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

import { WorktreesClient } from "../../domain/ports/clients/worktrees.client.ts";
import { CleanupFailed } from "../../domain/run/run.errors.ts";
import { type WorktreeFacts } from "../../domain/worktree/worktree.value-object.ts";

// A test's worktrees under the home: those listed, each repo the listing
// fails for, the disk each holds by path, the paths whose removal fails with
// a message, and the paths removed, in order.
export type FakeWorktrees = {
  worktrees: Array<WorktreeFacts>;
  readonly failing: Array<{ readonly repo: string; readonly message: string }>;
  readonly sizes: Record<string, number>;
  readonly refusing: Record<string, string>;
  readonly removed: Array<string>;
};

export const fakeWorktrees = (held: Partial<FakeWorktrees> = {}): FakeWorktrees => ({
  worktrees: [],
  failing: [],
  sizes: {},
  refusing: {},
  removed: [],
  ...held,
});

export const WorktreesClientFake = (state: FakeWorktrees) =>
  Layer.succeed(
    WorktreesClient,
    WorktreesClient.of({
      list: Effect.sync(() => ({ worktrees: [...state.worktrees], failed: state.failing })),
      sizeOf: (worktree) =>
        Effect.succeed(Option.getOrElse(Record.get(state.sizes, worktree.path), () => 0)),
      remove: (worktree) =>
        Option.match(Record.get(state.refusing, worktree.path), {
          onSome: (message) => Effect.fail(new CleanupFailed({ message })),
          onNone: () =>
            Effect.sync(() => {
              state.removed.push(worktree.path);
              state.worktrees = state.worktrees.filter((each) => each.path !== worktree.path);
            }),
        }),
    }),
  );
