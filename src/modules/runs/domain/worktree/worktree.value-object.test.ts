import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";

import {
  reapVerdict,
  WorkFound,
  type WorktreeFacts,
  WorkUnknown,
} from "./worktree.value-object.ts";

const worktree = (fields: Partial<WorktreeFacts> = {}): WorktreeFacts => ({
  repo: "demo",
  path: "/home/worktrees/demo/auto-issue-7",
  branch: Option.some("auto/issue-7"),
  work: WorkFound.make({
    items: ["pr-12", "issue-7"],
    finished: true,
    describe: "pull request #12 (merged)",
  }),
  unsaved: Option.none(),
  ...fields,
});

const nothingInFlight = new Set<string>();

describe("reapVerdict", () => {
  test("removes a worktree whose pull request is done, with nothing in flight or unsaved", () => {
    expect(reapVerdict(worktree(), nothingInFlight)).toEqual({
      remove: true,
      describe: "pull request #12 (merged)",
    });
  });

  test("keeps one whose work is still open, for the runs that go back to it", () => {
    const open = worktree({
      work: WorkFound.make({ items: ["pr-12"], finished: false, describe: "pull request #12" }),
    });

    expect(reapVerdict(open, nothingInFlight)).toEqual({
      remove: false,
      reason: "pull request #12 is still open",
    });
  });

  test("keeps one whose work it can't tell, saying why", () => {
    const unknown = worktree({
      work: WorkUnknown.make({ reason: "no pull request was opened from zed/spike" }),
    });

    expect(reapVerdict(unknown, nothingInFlight)).toEqual({
      remove: false,
      reason: "no pull request was opened from zed/spike",
    });
  });

  test("keeps one a run in flight is on, by its pull request or its issue", () => {
    expect(reapVerdict(worktree(), new Set(["issue-7"]))).toEqual({
      remove: false,
      reason: "a run is in flight on issue-7",
    });

    expect(reapVerdict(worktree(), new Set(["pr-12", "pr-99"]))).toEqual({
      remove: false,
      reason: "a run is in flight on pr-12",
    });
  });

  test("keeps finished work that holds something a person may want", () => {
    const dirty = worktree({ unsaved: Option.some("it has uncommitted changes") });

    expect(reapVerdict(dirty, nothingInFlight)).toEqual({
      remove: false,
      reason: "it has uncommitted changes",
    });
  });
});
