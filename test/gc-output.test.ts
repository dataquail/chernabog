import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";

import { SweptSnapshots } from "../src/modules/runs/domain/snapshot/snapshot.value-object.ts";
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

const snapshots = (dryRun: boolean) =>
  SweptSnapshots.make({
    dryRun,
    removed: [{ name: "4ce68714", bytes: 57_000_000 }],
    failed: [{ name: "f707cfdd", message: "EACCES: permission denied" }],
  });

describe("describeGc", () => {
  test("says what was removed and freed, what was kept and why, and what failed", () => {
    expect(describeGc({ worktrees: swept(false), snapshots: snapshots(false) })).toEqual([
      "removed worktree /home/worktrees/demo/auto-issue-7 (1.5 GB): pull request #12 (merged) is done",
      "kept worktree /home/worktrees/demo/auto-issue-8: pull request #13 is still open",
      "failed in other: bob no longer runs other",
      "removed snapshot 4ce68714 (57 MB), which nothing runs from",
      "failed on snapshot f707cfdd: EACCES: permission denied",
      "freed 1.56 GB",
    ]);
  });

  test("a dry run says what it would remove and free", () => {
    const lines = describeGc({ worktrees: swept(true), snapshots: snapshots(true) });

    expect(lines[0]).toStartWith("would remove worktree /home/worktrees/demo/auto-issue-7");
    expect(lines).toContain("would remove snapshot 4ce68714 (57 MB), which nothing runs from");
    expect(lines.at(-1)).toBe("would free 1.56 GB");
  });
});
