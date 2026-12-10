import { Command } from "@effect-server-utils/cqrs";
import * as Schema from "effect/Schema";

import { ReapedWorktrees } from "../domain/worktree/worktree.value-object.ts";

// Removes the worktrees under the home whose work is finished (#926): a pull
// request merged or closed, an issue closed with no pull request. It leaves a
// worktree a run in flight is on (its item or a subject), one holding work
// nothing else keeps, and one whose work it can't tell, and says why. Its
// local branch goes with it. `dryRun` removes nothing and says what would go.
export const ReapWorktreesCommand = Command.make("ReapWorktreesCommand", {
  payload: { dryRun: Schema.Boolean },
  success: ReapedWorktrees,
});
