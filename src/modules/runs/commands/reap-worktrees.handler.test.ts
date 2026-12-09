import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effect } from "../../../../test/effect-test.ts";
import { RecordedEvents } from "../../../../test/events.ts";
import { RunId } from "../../../kernel/run-id.id.ts";
import { RunRoot } from "../domain/run/run.root.ts";
import { WorkFound, type WorktreeFacts } from "../domain/worktree/worktree.value-object.ts";
import {
  type FakeWorktrees,
  fakeWorktrees,
  WorktreesClientFake,
} from "../infrastructure/clients/worktrees.client-fake.ts";
import { RunsRepositoryFake } from "../infrastructure/repositories/runs.repository-fake.ts";
import { reapWorktreesHandler } from "./reap-worktrees.handler.ts";

const run = (id: string, itemKey: string, subjects: ReadonlyArray<string> = []) =>
  RunRoot.make({
    id: RunId.make(id),
    coreVersion: "0.6.0",
    repo: "demo",
    persona: Option.none(),
    flow: "implement",
    itemKey,
    itemTitle: Option.none(),
    itemUrl: Option.none(),
    item: Option.none(),
    executionId: Option.none(),
    status: "running",
    subjects,
    currentStep: Option.none(),
    summary: Option.none(),
    startedAt: "2026-12-09T00:00:00.000Z",
    finishedAt: Option.none(),
  });

const finished = (
  name: string,
  items: ReadonlyArray<string>,
  fields: Partial<WorktreeFacts> = {},
) =>
  ({
    repo: "demo",
    path: `/home/worktrees/demo/${name}`,
    branch: Option.some(name),
    work: WorkFound.make({ items, finished: true, describe: `${items.join(", ")} (merged)` }),
    unsaved: Option.none(),
    ...fields,
  }) satisfies WorktreeFacts;

const runtime = (state: FakeWorktrees) =>
  Layer.mergeAll(
    RecordedEvents,
    // An address-review on pr-21, and an implement run on issue-30 that opened pr-31.
    RunsRepositoryFake([
      run("review", "pr-21-changes-asked-1"),
      run("impl", "issue-30", ["pr-31"]),
    ]),
    WorktreesClientFake(state),
  );

// #926: the sweep removes the worktrees of finished work, and keeps the rest.
describe("reapWorktreesHandler", () => {
  const tree = () =>
    fakeWorktrees({
      worktrees: [
        finished("done", ["pr-10", "issue-9"]),
        // A run in flight on its item, and one on it as a subject.
        finished("as-item", ["pr-21-changes-asked-1"]),
        finished("as-subject", ["pr-31", "issue-30"]),
        finished("dirty", ["pr-40"], { unsaved: Option.some("it has uncommitted changes") }),
        finished("open", ["pr-50"], {
          work: WorkFound.make({ items: ["pr-50"], finished: false, describe: "pull request #50" }),
        }),
      ],
      failing: [{ repo: "other", message: "bob no longer runs other" }],
      sizes: { "/home/worktrees/demo/done": 2048 },
    });

  effect("removes finished work no run is on, and says why it kept each of the rest", () => {
    const state = tree();

    return Effect.gen(function* () {
      const reaped = yield* reapWorktreesHandler({ dryRun: false });

      expect(reaped.removed).toEqual([
        {
          repo: "demo",
          path: "/home/worktrees/demo/done",
          branch: Option.some("done"),
          describe: "pr-10, issue-9 (merged)",
          bytes: 2048,
        },
      ]);
      expect(reaped.kept.map((kept) => [kept.path.split("/").at(-1), kept.reason])).toEqual([
        ["as-item", "a run is in flight on pr-21-changes-asked-1"],
        ["as-subject", "a run is in flight on pr-31"],
        ["dirty", "it has uncommitted changes"],
        ["open", "pull request #50 is still open"],
      ]);
      expect(reaped.failed).toEqual([{ repo: "other", message: "bob no longer runs other" }]);
      expect(state.removed).toEqual(["/home/worktrees/demo/done"]);
    }).pipe(Effect.provide(runtime(state)));
  });

  effect("a dry run removes nothing, and says what would go", () => {
    const state = tree();

    return Effect.gen(function* () {
      const reaped = yield* reapWorktreesHandler({ dryRun: true });

      expect(reaped.dryRun).toBe(true);
      expect(reaped.removed.map((each) => each.path)).toEqual(["/home/worktrees/demo/done"]);
      expect(state.removed).toEqual([]);
    }).pipe(Effect.provide(runtime(state)));
  });

  effect("a removal that fails is reported, and the next sweep tries again", () => {
    const state = fakeWorktrees({
      worktrees: [finished("done", ["pr-10"])],
      refusing: { "/home/worktrees/demo/done": "fatal: cannot remove a locked working tree" },
    });

    return Effect.gen(function* () {
      const reaped = yield* reapWorktreesHandler({ dryRun: false });

      expect(reaped.removed).toEqual([]);
      expect(reaped.failed).toEqual([
        {
          repo: "demo",
          message: "/home/worktrees/demo/done: fatal: cannot remove a locked working tree",
        },
      ]);
      expect(state.worktrees.map((each) => each.path)).toEqual(["/home/worktrees/demo/done"]);
    }).pipe(Effect.provide(runtime(state)));
  });

  effect("a repeat removes nothing twice", () => {
    const state = tree();

    return Effect.gen(function* () {
      yield* reapWorktreesHandler({ dryRun: false });
      const again = yield* reapWorktreesHandler({ dryRun: false });

      expect(again.removed).toEqual([]);
      expect(state.removed).toEqual(["/home/worktrees/demo/done"]);
    }).pipe(Effect.provide(runtime(state)));
  });
});
