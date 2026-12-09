import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";

import { ReapedWorktrees } from "../src/modules/runs/domain/worktree/worktree.value-object.ts";
import { describeGc } from "../src/modules/runs/interface/cli/gc.output.ts";

const swept = (dryRun: boolean) =>
  ReapedWorktrees.make({
    dryRun,
    removed: [
      {
        repo: "demo",
        path: "/home/worktrees/demo/auto-issue-7",
        branch: Option.some("auto/issue-7"),
        describe: "pull request #12 (merged)",
        bytes: 1_500_000_000,
      },
    ],
    kept: [
      {
        repo: "demo",
        path: "/home/worktrees/demo/auto-issue-8",
        reason: "pull request #13 is still open",
      },
    ],
    failed: [{ repo: "other", message: "bob no longer runs other" }],
  });

describe("describeGc", () => {
  test("says what was removed and freed, what was kept and why, and what failed", () => {
    expect(describeGc({ worktrees: swept(false) })).toEqual([
      "removed worktree /home/worktrees/demo/auto-issue-7 (1.5 GB): pull request #12 (merged) is done",
      "kept worktree /home/worktrees/demo/auto-issue-8: pull request #13 is still open",
      "failed in other: bob no longer runs other",
      "freed 1.5 GB",
    ]);
  });

  test("a dry run says what it would remove and free", () => {
    const lines = describeGc({ worktrees: swept(true) });

    expect(lines[0]).toStartWith("would remove worktree /home/worktrees/demo/auto-issue-7");
    expect(lines.at(-1)).toBe("would free 1.5 GB");
  });
});
