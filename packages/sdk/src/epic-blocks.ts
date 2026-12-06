// The epic's blocks: working through a stack of tasks round after round. What
// the recipe keeps in maps between rounds goes through its document as state,
// each block taking the state it reads and giving back the state it leaves.

import {
  activity,
  Claims,
  Git,
  GitHub,
  Lanes,
  NeedsHuman,
  PlanNodes,
  Repo,
  reportAs,
  Run,
  Skip,
  type WorkItem,
  Worktree,
} from "@chernabog/core";
import * as Brand from "effect/Brand";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  BaseBranch,
  type BranchName,
  type Committed,
  defineAtom,
  defineSource,
  type FailureContext,
  type IssueNumber,
  IssueNumber as IssueNumberOf,
  LaneId,
  pullRequestRef,
  ToPerson,
  type WorktreePath,
} from "./block.ts";
import * as Epic from "./epic.ts";
import * as Events from "./events.ts";
import * as Implement from "./implement.ts";
import { NO_RECORD, PHASES, pullRequestItem, withPerson as isWithPerson } from "./phases.ts";
import * as Plan from "./plan.ts";
import * as PullRequest from "./pull-request.ts";
import * as Resume from "./resume.ts";
import * as Routing from "./routing.ts";
import * as Settings from "./settings.ts";
import * as Stack from "./stack.ts";
import * as StatusLabels from "./status-labels.ts";

export type EpicNumber = number & Brand.Brand<"EpicNumber">;

const EpicNumber = Brand.nominal<EpicNumber>();

// Tasks implemented at once, unless the flow's atOnce setting says otherwise.
const AT_ONCE = 2;

// What config.yaml may set for this flow alone, under flows.<name>.settings.
const Own = Schema.Struct({
  atOnce: Schema.optionalKey(
    Schema.Int.annotate({
      description: `How many of the epic's ready tasks the run implements at once. Default: ${AT_ONCE}.`,
    }),
  ),
  ship: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Whether the epic's layers are on the automated path: each pull request the run opens is labelled auto:ship, and the run merges each approved layer once the layers below it have merged.",
    }),
  ),
});

// The id a task's steps carry on an attempt: `task-12` the first time,
// `task-12-2` once a person has handed it back.
const attemptId = (issue: number, attempt: number) => {
  if (attempt === 1) {
    return `task-${issue}`;
  }

  return `task-${issue}-${attempt}`;
};

// How the run's pull requests are queued: by auto:ship when its layers ship,
// which labels each pull request auto:ship too, the automated path.
const queuedAs = (ships: boolean) =>
  Effect.gen(function* () {
    if (!ships) {
      return {};
    }

    return { label: (yield* Settings.labels).ship };
  });

// Lets the task's claim go once its attempt ends with a person, as a step of
// the attempt's own, so a later attempt lets it go again.
const releaseTask = (issue: number, id: string) =>
  activity(`release-claim#${id}`, StatusLabels.release(Claims.issue(issue)));

// Where a stacked task's pull request goes once its work is done, as the step
// `task-base#<id>`: its base, or, when the layer below merged while the task
// was implemented (and its branch was deleted with it), the branch that one
// merged into, and as far down as the layers below it merged too (#249). The
// work is brought up to date with the new base as a stack's layer is
// (Stack.updateFromBase): a squash or rebase of the layer below is recorded as
// already here, so its review shows only the task's change, and its edits of
// lines that layer added are no conflict. A merge that conflicts is undone and
// left to resolve-conflicts, as any conflict with its base is. `step` is
// `task-base#<id>`, or `task-base-2#<id>` when GitHub refused that base.
const TaskBase = Schema.Struct({ base: Schema.String });

const settleBase = (step: string, claimed: Option.Option<string>, worktree: string) =>
  activity(
    step,
    Effect.gen(function* () {
      const github = yield* GitHub;
      const integration = yield* Settings.base;
      const base = Option.getOrElse(claimed, () => integration);
      let target = base;
      // The merged pull request whose base is `target`.
      let lower = Option.none<number>();

      while (target !== integration) {
        const below = Option.filter(
          yield* github.pullRequestForBranch(target),
          (pull) => pull.state === "merged",
        );

        if (Option.isNone(below)) {
          break;
        }

        target = below.value.baseRef;
        lower = Option.some(below.value.number);
      }

      if (Option.isNone(lower)) {
        return { base };
      }

      const updated = yield* Stack.updateFromBase(worktree, { lower: lower.value });

      if (!updated.clean) {
        const git = yield* Git;
        yield* git.run(["merge", "--abort"], worktree).pipe(Effect.ignore);
      }

      return { base: updated.base };
    }),
    TaskBase,
  );

// Whether the branch a task's pull request was refused on is gone, as the
// step `task-base-gone#<id>`: the layer below merged, and GitHub deleted its
// branch, between settleBase and the pull request (#320).
const baseGone = (id: string, base: string) =>
  activity(
    `task-base-gone#${id}`,
    Effect.gen(function* () {
      const github = yield* GitHub;

      return Option.isNone(yield* github.branchSha(base));
    }),
    Schema.Boolean,
  );

// What the run reads of a stacked layer before it carries the layers below up
// to it, as the step `stack-base-<round>#<pull request>`: the branch it is
// built on and that branch's head, none once it is gone, and whether a person
// has the layer, by its pull request's record. The saved head is the layer's
// recorded base, so a replay compares as the run first did.
const StackBase = Schema.Struct({
  base: Schema.String,
  baseSha: Schema.Option(Schema.String),
  withPerson: Schema.Boolean,
});

const readBase = (round: number, pullRequest: number) =>
  activity(
    `stack-base-${round}#${pullRequest}`,
    Effect.gen(function* () {
      const github = yield* GitHub;
      const pull = yield* github.pullRequest(pullRequest);

      return {
        base: pull.baseRef,
        baseSha: yield* github.branchSha(pull.baseRef),
        withPerson: yield* isWithPerson(pullRequestItem(pullRequest)),
      };
    }).pipe(
      // A pull request gone under the run leaves nothing to bring up to date.
      Effect.catchTag("NotFound", () =>
        Effect.succeed({ base: "", baseSha: Option.none<string>(), withPerson: false }),
      ),
    ),
    StackBase,
  );

// The run's worktree on the layer's branch, brought up to its remote, as the
// step `prepare-worktree#refresh-<key>`. After a hand-back it is reset to the
// remote: the refresh that went to a person may have left a merge unfinished
// there, and the person may have pushed the layer on.
const refreshWorktree = (branch: string, key: string, attempt: number) =>
  activity(
    `prepare-worktree#refresh-${key}`,
    Effect.gen(function* () {
      const run = yield* Run;
      const git = yield* Git;
      const path = yield* (yield* Worktree).ensure(branch, { runId: run.runId });

      if (attempt > 1) {
        yield* git.run(["fetch", "--quiet", "origin", branch], path);
        yield* git.run(["reset", "--quiet", "--hard", `origin/${branch}`], path);
        yield* git.run(["clean", "-fdq"], path);
      } else {
        yield* git.pull(path, branch);
      }

      return path;
    }),
    Schema.String,
  );

// What one refresh did: whether the layer was carried, whether it pushed,
// whether it went to a person, and the CI it left pending, whose review waits
// for it to settle.
type Carried = {
  readonly carried: boolean;
  readonly pushed: boolean;
  readonly toPerson: boolean;
  readonly left: Option.Option<Epic.PendingRefresh>;
};

// Brings one layer up to date with its base at `baseSha` (Stack.refreshLayer):
// merges it in, adjusts the layer when the base changed what it builds on,
// pushes and waits for CI. `lower`, once the layer below has merged, is its
// pull request, so a squash of it is reconciled rather than merged again. One that needs a person is handed to one, and
// reads as not carried, so the layers above it wait. CI still pending ends
// the refresh (audit W7), which records what it left on the layer's pull
// request (Epic.leaveRefresh) and carries it. Every step is keyed by
// the pull request, the base's sha and, after a hand-back, the attempt, so the
// refresh after one runs again rather than replaying the outcome it saved.
const notCarried: Carried = {
  carried: false,
  pushed: false,
  toPerson: false,
  left: Option.none(),
};

const refresh = (
  layer: Epic.Layer,
  pullRequest: number,
  base: string,
  baseSha: string,
  attempt: number,
  lower: Option.Option<number> = Option.none(),
) => {
  const again = Option.match(
    Option.filter(Option.some(attempt), (count) => count > 1),
    { onNone: () => "", onSome: (count) => `-${count}` },
  );

  const key = `${pullRequest}-${baseSha.slice(0, 12)}${again}`;

  const toPerson = (reason: string) =>
    Stack.refreshToPerson(pullRequest, key, reason).pipe(
      Effect.as<Carried>({ carried: false, pushed: false, toPerson: true, left: Option.none() }),
    );

  return Effect.gen(function* () {
    const branch = Claims.branchFor(layer.number);
    const worktree = yield* refreshWorktree(branch, key, attempt);

    const below = Option.match(lower, {
      onNone: () => ({}),
      onSome: (on) => ({ lower: on }),
    });

    const which = { layer: layer.number, pullRequest, baseSha, ...below };

    const refreshed = yield* Stack.refreshLayer(worktree, {
      pullRequest,
      branch,
      base,
      baseSha,
      attempt,
      ...below,
      leave: true,
    });

    const left = yield* Option.match(refreshed.left, {
      onNone: () => Effect.succeedNone,
      onSome: (found) => Effect.asSome(Epic.leaveRefresh(`refresh-ci-record-${key}`, which, found)),
    });

    return {
      carried: true,
      pushed: !refreshed.upToDate,
      toPerson: false,
      left,
    } satisfies Carried;
  }).pipe(
    Effect.catchTags({
      NeedsHuman: (needsHuman) => toPerson(needsHuman.reason),
      StepFailed: (failed) => toPerson(`${failed.step}: ${failed.message}`),
      NothingCommitted: (nothing) => toPerson(`nothing to push on ${nothing.branch}`),
      PushRejected: (rejected) => toPerson(rejected.message),
      CiTimedOut: (timedOut) => toPerson(timedOut.message),
      // A layer closed or gone under the run has nothing above it to carry.
      PullRequestClosed: () => Effect.succeed<Carried>(notCarried),
      NotFound: () => Effect.succeed<Carried>(notCarried),
    }),
  );
};

// The epic's layers in review on the branch of another in review, bottom to
// top: each after the one it is stacked on.
const stackedLayers = (progress: Epic.Progress) => {
  const inReview = new Map(
    progress.layers
      .filter(
        (layer) =>
          layer.state === "in-review" && Option.isSome(Option.fromUndefinedOr(layer.pullRequest)),
      )
      .map((layer) => [layer.number, layer]),
  );

  const depthOf = (layer: Epic.Layer) => {
    let depth = 0;
    let below = Option.fromUndefinedOr(layer.stackedOn);

    while (Option.isSome(below) && inReview.has(below.value) && depth < inReview.size) {
      depth += 1;
      below = Option.fromUndefinedOr(inReview.get(below.value)?.stackedOn);
    }

    return depth;
  };

  return [...inReview.values()]
    .filter((layer) => depthOf(layer) > 0)
    .toSorted((left, right) => depthOf(left) - depthOf(right));
};

// What the run keeps between rounds about carrying layers up and landing
// them, by pull request: the base head it last brought each layer up to, its
// refresh attempt, the layers whose refresh it handed to a person, the layer
// below each was last seen stacked on, and the layers it has brought up to
// date with that one's merge, and the refreshes left on pending CI, as this
// round reads their records. Rebuilt from the rounds' saved results whenever
// the run resumes.
export type Upkeep = {
  readonly attempts: Map<number, number>;
  readonly recorded: Map<number, string>;
  readonly withPerson: Set<number>;
  readonly below: Map<number, number>;
  readonly caughtUp: Set<number>;
  // Refreshes left on their pull request's pending CI, by their records:
  // never kept in the epic's own.
  readonly ci: Array<Epic.PendingRefresh>;
};

const copyOf = (upkeep: Upkeep): Upkeep => ({
  attempts: new Map(upkeep.attempts),
  recorded: new Map(upkeep.recorded),
  withPerson: new Set(upkeep.withPerson),
  below: new Map(upkeep.below),
  caughtUp: new Set(upkeep.caughtUp),
  ci: [...upkeep.ci],
});

// Takes up the refreshes left on pending CI whose CI has settled, or run
// past ciTimeout (Epic.takeUpRefreshes), into `upkeep`: one green and
// reviewed is carried, as a refresh that waited would have been, and one
// that went to a person waits for them. Whether it took any up.
const settleRefreshes = (round: number, epic: number, upkeep: Upkeep) =>
  Effect.gen(function* () {
    const settled = yield* Epic.takeUpRefreshes(round, epic);
    upkeep.ci.splice(0, upkeep.ci.length, ...settled.pending);

    // One that caught up with the merge of the layer below, or with its base.
    for (const carried of settled.carried) {
      Option.match(Option.fromUndefinedOr(carried.lower), {
        onNone: () => upkeep.recorded.set(carried.pullRequest, carried.baseSha),
        onSome: () => upkeep.caughtUp.add(carried.pullRequest),
      });
    }

    for (const pullRequest of settled.withPerson) {
      upkeep.withPerson.add(pullRequest);
    }

    return settled.taken;
  });

// Whether a layer waits this round: the one below it waits, or its own
// refresh waits on CI.
const heldBack = (layer: Epic.Layer, waiting: ReadonlySet<number>, upkeep: Upkeep) =>
  Option.exists(Option.fromUndefinedOr(layer.stackedOn), (below) => waiting.has(below)) ||
  upkeep.ci.some((left) => left.pullRequest === layer.pullRequest);

// Carries each layer's change up its stack, bottom to top: a layer whose base
// branch's head is not the one it was last brought up to is refreshed, then
// the one above it reads its own base, now moved too. A layer a person has,
// or whose refresh went to one, waits, and so do the layers above it; the
// rest of the epic carries on. A layer the run handed to a person and that
// no longer carries auto:needs-human is handed back: its next refresh is a
// new attempt. A refresh whose CI is still pending ends there (audit W7): the
// layer and those above it wait, and its review waits too, until a round
// takes it up once CI settles, first thing (settleRefreshes). Whether
// anything was pushed, or taken up.
const carryUp = (round: number, epic: number, progress: Epic.Progress, kept: Upkeep) =>
  Effect.gen(function* () {
    const upkeep = copyOf(kept);
    const { attempts, recorded, withPerson } = upkeep;
    const waiting = new Set<number>();
    // A refresh left on pending CI that has settled is taken up first.
    let pushed = yield* settleRefreshes(round, epic, upkeep);

    for (const layer of stackedLayers(progress)) {
      const pullRequest = layer.pullRequest ?? 0;

      if (heldBack(layer, waiting, upkeep)) {
        waiting.add(layer.number);
        continue;
      }

      const read = yield* readBase(round, pullRequest);

      if (read.withPerson || Option.isNone(read.baseSha)) {
        waiting.add(layer.number);
        continue;
      }

      if (withPerson.delete(pullRequest)) {
        attempts.set(pullRequest, (attempts.get(pullRequest) ?? 1) + 1);
      }

      const baseSha = read.baseSha.value;

      if (recorded.get(pullRequest) === baseSha) {
        continue;
      }

      const attempt = attempts.get(pullRequest) ?? 1;
      const refreshed = yield* refresh(layer, pullRequest, read.base, baseSha, attempt);

      if (refreshed.toPerson) {
        withPerson.add(pullRequest);
      }

      if (!refreshed.carried) {
        waiting.add(layer.number);
        continue;
      }

      // Its CI still pending: the layers above wait, and a later round takes it up.
      if (Option.isSome(refreshed.left)) {
        upkeep.ci.push(refreshed.left.value);
        waiting.add(layer.number);
        pushed = true;
        continue;
      }

      recorded.set(pullRequest, baseSha);
      pushed = pushed || refreshed.pushed;
    }

    return { moved: pushed, stack: upkeep };
  });

// What the run reads of a layer before it lands it, as the step
// `land-read-<round>#<pull request>`: the branch it is on, whether it ships,
// whether a person has it, by its record, and where it lands: the branch the layer below
// merged into once that one has, the flow's integration base otherwise, and
// that branch's head.
const Landing = Schema.Struct({
  base: Schema.String,
  ships: Schema.Boolean,
  withPerson: Schema.Boolean,
  target: Schema.String,
  targetSha: Schema.Option(Schema.String),
});

const readLanding = (round: number, pullRequest: number, lower: Option.Option<number>) =>
  activity(
    `land-read-${round}#${pullRequest}`,
    Effect.gen(function* () {
      const github = yield* GitHub;
      const labelNames = yield* Settings.labels;
      const pull = yield* github.pullRequest(pullRequest);

      const target = yield* Option.match(lower, {
        onNone: () => Settings.base,
        onSome: (below) => Effect.map(github.pullRequest(below), (merged) => merged.baseRef),
      });

      return {
        base: pull.baseRef,
        ships: PullRequest.ships(pull, labelNames),
        withPerson: yield* isWithPerson(pullRequestItem(pullRequest)),
        target,
        targetSha: yield* github.branchSha(target),
      };
    }).pipe(
      // A pull request gone under the run leaves nothing to land.
      Effect.catchTag("NotFound", () =>
        Effect.succeed({
          base: "",
          ships: false,
          withPerson: false,
          target: "",
          targetSha: Option.none<string>(),
        }),
      ),
    ),
    Landing,
  );

// Moves the layer onto `target`, the branch the layer below merged into, as
// GitHub does by itself when the merged branch is deleted.
const retarget = (round: number, pullRequest: number, target: string) =>
  activity(
    `retarget-${round}#${pullRequest}`,
    Effect.gen(function* () {
      const repo = yield* Repo;

      yield* (yield* GitHub).request(
        "PATCH",
        `/repos/${repo.slug}/pulls/${pullRequest}`,
        Option.some({ base: target }),
      );
    }),
  );

// The pull request of the layer below a layer that has merged, if the layer
// was stacked on one: the one it is stacked on now, or, once GitHub moved it
// onto the base, the one the run last saw it stacked on.
const mergedBelow = (layer: Epic.Layer, progress: Epic.Progress, upkeep: Upkeep) => {
  const pullRequest = layer.pullRequest ?? 0;

  const lower = Option.orElse(
    Option.flatMap(Option.fromUndefinedOr(layer.stackedOn), (below) =>
      Option.fromUndefinedOr(progress.layers.find((other) => other.number === below)?.pullRequest),
    ),
    () => Option.fromUndefinedOr(upkeep.below.get(pullRequest)),
  );

  return Option.filter(lower, (below) =>
    progress.layers.some((other) => other.pullRequest === below && other.state === "merged"),
  );
};

// Whether the layer is still stacked on a layer that has not merged, and so
// waits; the run remembers which one, for after GitHub moves it onto the base.
const stillStacked = (layer: Epic.Layer, progress: Epic.Progress, upkeep: Upkeep) => {
  const on = Option.flatMap(Option.fromUndefinedOr(layer.stackedOn), (number) =>
    Option.fromUndefinedOr(progress.layers.find((other) => other.number === number)),
  );

  if (!Option.exists(on, (lower) => lower.state !== "merged")) {
    return false;
  }

  const lower = Option.flatMap(on, (found) => Option.fromUndefinedOr(found.pullRequest));

  for (const [pullRequest, below] of Option.toArray(
    Option.all([Option.fromUndefinedOr(layer.pullRequest), lower]),
  )) {
    upkeep.below.set(pullRequest, below);
  }

  return true;
};

// Brings a layer whose layer below merged up to date with the branch that one
// merged into, first moving it there unless GitHub already has. Whether the
// layer may merge in this round: it was already up to date, and not moved.
const catchUp = (
  round: number,
  layer: Epic.Layer,
  pullRequest: number,
  read: typeof Landing.Type,
  lower: number,
  upkeep: Upkeep,
) =>
  Effect.gen(function* () {
    const moved = read.base !== read.target;

    if (moved) {
      yield* retarget(round, pullRequest, read.target);
    }

    const refreshed = yield* refresh(
      layer,
      pullRequest,
      read.target,
      Option.getOrElse(read.targetSha, () => ""),
      upkeep.attempts.get(pullRequest) ?? 1,
      Option.some(lower),
    );

    if (refreshed.toPerson) {
      upkeep.withPerson.add(pullRequest);
    }

    // Its CI still pending: it may merge once a later round takes it up.
    for (const left of Option.toArray(refreshed.left)) {
      upkeep.ci.push(left);

      return { moved: true, mayMerge: false };
    }

    if (refreshed.carried) {
      upkeep.caughtUp.add(pullRequest);
    }

    return {
      moved: moved || refreshed.pushed,
      mayMerge: refreshed.carried && !moved && !refreshed.pushed,
    };
  });

// Merges the layer when PullRequest.merge finds that safe, as a step of this
// round; a refusal leaves it for a later round. Whether the layer left review:
// it merged, or was closed or merged under the run (the review flow's merge),
// which changes the epic as much as its own merge does.
const tryMerge = (round: number, pullRequest: number) =>
  PullRequest.merge(pullRequest, { method: "squash", id: `land-${round}` }).pipe(
    Effect.as(true),
    Effect.catchTags({
      MergeRefused: () => Effect.succeed(false),
      PullRequestClosed: () => Effect.succeed(true),
      NotFound: () => Effect.succeed(false),
    }),
  );

// Lands one layer in review, if it ships and may: brought up to date once its
// layer below merged, and merged once it is on the base. Whether it moved.
const landLayer = (
  round: number,
  layer: Epic.Layer,
  pullRequest: number,
  progress: Epic.Progress,
  upkeep: Upkeep,
) =>
  Effect.gen(function* () {
    // Still stacked, or its refresh waits on CI.
    if (
      stillStacked(layer, progress, upkeep) ||
      upkeep.ci.some((left) => left.pullRequest === pullRequest)
    ) {
      return false;
    }

    const pending = Option.filter(
      mergedBelow(layer, progress, upkeep),
      () => !upkeep.caughtUp.has(pullRequest),
    );

    const read = yield* readLanding(round, pullRequest, pending);

    if (!read.ships || read.withPerson || Option.isNone(read.targetSha)) {
      return false;
    }

    // A layer whose refresh went to a person, and that a person handed back.
    if (upkeep.withPerson.delete(pullRequest)) {
      upkeep.attempts.set(pullRequest, (upkeep.attempts.get(pullRequest) ?? 1) + 1);
    }

    if (Option.isSome(pending)) {
      const caught = yield* catchUp(round, layer, pullRequest, read, pending.value, upkeep);

      if (!caught.mayMerge) {
        return caught.moved;
      }
    } else if (read.base !== read.target) {
      return false;
    }

    return yield* tryMerge(round, pullRequest);
  });

// Lands the epic's layers on the automated path, each once the layers below
// it have merged. A layer whose layer below merged is moved onto the branch
// that one merged into, unless GitHub already moved it, and brought up to
// date with it, the squash reconciled; a layer on the base is merged when
// PullRequest.merge finds that safe, as it does once its approval stands and
// its checks are green. A layer still stacked on an open one waits, and so
// does one a person has. A refused merge is tried again in a later round, or
// merged by the review flows on their approval. Whether anything moved.
const land = (round: number, progress: Epic.Progress, kept: Upkeep) =>
  Effect.gen(function* () {
    const upkeep = copyOf(kept);
    let moved = false;

    for (const layer of progress.layers.filter((one) => one.state === "in-review")) {
      for (const pullRequest of Option.toArray(Option.fromUndefinedOr(layer.pullRequest))) {
        const landed = yield* landLayer(round, layer, pullRequest, progress, upkeep);
        moved = moved || landed;
      }
    }

    return { moved, stack: upkeep };
  });

// What the run keeps between rounds about its tasks: each one's attempts,
// those a person handed back, those whose attempt ended with a person, and the
// sub-issues each waited on, as the rounds read them.
export type TaskState = {
  readonly attempts: ReadonlyMap<number, number>;
  readonly handedBack: ReadonlySet<number>;
  readonly withPerson: ReadonlySet<number>;
  readonly waitedOn: ReadonlyMap<number, ReadonlySet<number>>;
};

// How a task's attempt ended, for the next round to read: with a person or
// not. One that ended on its pull request's pending CI is on the task's own
// record (Epic.leftOnCi), which epic.settleCi reads.
export type LaneEnding = {
  readonly issue: number;
  readonly withPerson: boolean;
};

// A task to start: its lane carries its attempt.
export type TaskStart = {
  readonly issue: IssueNumber;
  readonly base: Option.Option<BaseBranch>;
  readonly lane: LaneId;
};

// The tasks' state as a round leaves it once it has started some, which can't
// go on to the next round: epic.recordEndings says how each lane ended first.
export type TasksStarted = { readonly started: TaskState };

// What the epic's waiting record keeps of a round that parks.
const waitingOf = (
  progress: Epic.Progress,
  tasks: Option.Option<TaskState>,
  stack: Option.Option<Upkeep>,
): Epic.Waiting => {
  const kept: Epic.Waiting = {
    fingerprint: progress.fingerprint,
    tasks: Option.match(tasks, {
      onNone: () => ({ attempts: [], handedBack: [] }),
      onSome: (state) => ({
        attempts: [...state.attempts],
        handedBack: [...state.handedBack],
      }),
    }),
  };

  return Option.match(stack, {
    onNone: () => kept,
    onSome: (upkeep) => ({
      ...kept,
      layers: {
        attempts: [...upkeep.attempts],
        recorded: [...upkeep.recorded],
        below: [...upkeep.below],
        caughtUp: [...upkeep.caughtUp],
      },
    }),
  });
};

// What a loop starts with, by the name a document uses it by.
// Given the run's work item: one from Epic.queued that carries what a run
// that parked on the epic kept (Epic.resuming) starts from that, so the
// document carries on as the recipe does, rather than starting afresh.
export const loopStates = {
  "epic.tasks": (item: WorkItem): TaskState => {
    const kept = Option.match(Epic.resuming(item), {
      onNone: (): Epic.TaskKeep => ({ attempts: [], handedBack: [] }),
      onSome: (parked) => parked.tasks,
    });

    return {
      attempts: new Map(kept.attempts),
      handedBack: new Set(kept.handedBack),
      // This run's own: a round reads it as handed back before the run parks.
      withPerson: new Set(),
      waitedOn: new Map(),
    };
  },
  "stack.upkeep": (item: WorkItem): Upkeep => {
    const kept = Option.flatMap(Epic.resuming(item), (parked) =>
      Option.fromUndefinedOr(parked.layers),
    );

    return Option.match(kept, {
      onNone: () => ({
        attempts: new Map(),
        recorded: new Map(),
        withPerson: new Set(),
        below: new Map(),
        caughtUp: new Set(),
        ci: [],
      }),
      onSome: (found) => ({
        attempts: new Map(found.attempts),
        recorded: new Map(found.recorded),
        // This run's own: the pull request's record says who has it.
        withPerson: new Set(),
        below: new Map(found.below),
        caughtUp: new Set(found.caughtUp),
        ci: [],
      }),
    });
  },
};

// The lanes of a task's attempts in this run so far, by the ids its steps
// carry (`task-12`, `task-12-2`): none for one it never started, as a person's.
const lanesOf = (task: number, attempts: ReadonlyMap<number, number>) =>
  Array.from({ length: attempts.get(task) ?? 0 }, (_, index) => attemptId(task, index + 1));

// The ones to start now, by what the round read. A task the run attempted
// starts again only once it has read as something other than ready since, as
// one a person handed back with auto:eligible after its questions or a
// hand-off has; one still ready after its attempt, as one another run holds,
// waits. An attempt that ended with a person counts as read so: a round runs
// only once every task started with it ends, so a person may hand the task
// back before any round reads it with them (#249).
const planStarts = (progress: Epic.Progress, tasks: TaskState) => {
  const attempts = new Map(tasks.attempts);
  const handedBack = new Set(tasks.handedBack);
  const withPerson = new Set(tasks.withPerson);

  for (const layer of progress.layers) {
    if (attempts.has(layer.number) && (layer.state !== "ready" || withPerson.has(layer.number))) {
      handedBack.add(layer.number);
      withPerson.delete(layer.number);
    }
  }

  const ready = Epic.startable(progress).filter(
    (task) => !attempts.has(task.number) || handedBack.has(task.number),
  );

  const starts = ready.map((task) => {
    const attempt = (attempts.get(task.number) ?? 0) + 1;
    attempts.set(task.number, attempt);
    handedBack.delete(task.number);

    return {
      issue: IssueNumberOf(task.number),
      base: Option.map(Option.fromUndefinedOr(task.base), BaseBranch),
      lane: LaneId(attemptId(task.number, attempt)),
      attempt,
    };
  });

  return { attempts, handedBack, withPerson, waitedOn: tasks.waitedOn, starts };
};

// Publishes a task's work: its branch pushed, its pull request opened on the
// base it settled. The layer below can merge, and its branch go, after its
// base is settled and before the pull request opens: GitHub then refuses the
// base. The base is settled again, on what that layer merged into, and the
// pull request opened there, once (#320).
const publish = (input: {
  readonly issue: IssueNumber;
  readonly epic: EpicNumber;
  readonly worktree: WorktreePath;
  readonly branch: BranchName;
  readonly base: Option.Option<BaseBranch>;
  readonly outcome: Implement.ImplementOutcome;
  readonly ship: boolean;
  readonly lane: LaneId;
}) =>
  Effect.gen(function* () {
    const { branch, epic, issue, lane: id, outcome, worktree } = input;
    const queued = yield* queuedAs(input.ship);

    const pushAndOpen = (step: string, onBase: string, openId: string) =>
      Effect.gen(function* () {
        yield* Implement.push(`${step}#${id}`, worktree, branch, { base: onBase });

        const opened = yield* Implement.openPullRequest(issue, outcome, {
          base: onBase,
          id: openId,
          partOf: epic,
          ...queued,
        });

        return { pr: pullRequestRef(opened), base: Option.some(BaseBranch(onBase)) };
      });

    const settled = yield* settleBase(`task-base#${id}`, input.base, worktree);

    return yield* pushAndOpen("push", settled.base, id).pipe(
      Effect.catchTag("StepFailed", (refused) =>
        Effect.gen(function* () {
          if (refused.step !== `open-pull-request#${id}` || !(yield* baseGone(id, settled.base))) {
            return yield* refused;
          }

          const again = yield* settleBase(`task-base-2#${id}`, Option.some(settled.base), worktree);

          if (again.base === settled.base) {
            return yield* refused;
          }

          // openPullRequest names its step `open-pull-request#<id>`
          // alone, so the retry's id carries the round.
          return yield* pushAndOpen("push-2", again.base, `${id}-base-2`);
        }),
      ),
    );
  });

export const epicBlocks = {
  "epic.claim": defineAtom({
    name: "epic.claim",
    about: "Claims the epic, so only this run works through it.",
    claims: { item: "epic", keepOn: [] },
    inputKinds: { epic: "EpicNumber" },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: { epic: "required" },
    run: (input: { readonly epic: EpicNumber }) => Epic.claim(input.epic),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: { settings: Settings.Base.fields },
  }),

  // Whether this run's layers ship, read once, so a replay decides the same.
  "epic.ships": defineAtom({
    name: "epic.ships",
    // It reads the epic's settings, which no input shows.
    suits: ["epic"],
    about: "Reads the ship setting once: whether the epic's layers are on the automated path.",
    inputKinds: {},
    outputKinds: { value: "boolean, for `if` or stack.publish" },
    outcomeKinds: {},
    inputs: {},
    run: (_: Record<never, never>) =>
      activity(
        "ships",
        Effect.map(Settings.read(Own), (own) => own.ship === true),
        Schema.Boolean,
      ).pipe(Effect.map((value) => ({ value }))),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: { settings: Own.fields },
  }),

  // How many tasks the run implements at once, at least one, read once.
  "epic.atOnce": defineAtom({
    name: "epic.atOnce",
    // It reads the epic's settings, which no input shows.
    suits: ["epic"],
    about: "Reads the atOnce setting once: how many tasks run at once, at least one.",
    inputKinds: {},
    outputKinds: { value: "number, for forEach atOnce" },
    outcomeKinds: {},
    inputs: {},
    run: (_: Record<never, never>) =>
      activity(
        "at-once",
        Effect.map(Settings.read(Own), (own) => Math.max(1, own.atOnce ?? AT_ONCE)),
        Schema.Int,
      ).pipe(Effect.map((value) => ({ value }))),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: { settings: Own.fields },
  }),

  "epic.progress": defineAtom({
    name: "epic.progress",
    about: "Reads where the epic stands this round.",
    inputKinds: { epic: "EpicNumber", round: "the round" },
    outputKinds: {
      layers: "every sub-issue, with its state",
      fingerprint: "what the status comment compares",
    },
    outcomeKinds: {},
    needs: ["epic.claim"],
    inputs: { epic: "required", round: "required" },
    run: (input: { readonly epic: EpicNumber; readonly round: number }) =>
      Epic.progress(input.epic, input.round),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "epic.postStatus": defineAtom({
    name: "epic.postStatus",
    about: "Keeps one status comment on the epic up to date.",
    inputKinds: { epic: "EpicNumber", round: "the round", progress: "from epic.progress" },
    outputKinds: "nothing",
    outcomeKinds: {},
    before: ["epic.finished"],
    inputs: { epic: "required", round: "required", progress: "required" },
    run: (input: {
      readonly epic: EpicNumber;
      readonly round: number;
      readonly progress: Epic.Progress;
    }) => Epic.postStatus(input.epic, input.round, input.progress),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // What each layer waits on as this round reads it: the sub-issues a held one
  // waits on, and the one a stacked one is stacked on.
  "epic.noteWaits": defineAtom({
    name: "epic.noteWaits",
    about: "Notes what each task waits on this round, for the run's lanes.",
    inputKinds: { progress: "from epic.progress", tasks: "the epic.tasks state" },
    outputKinds: { tasks: "the epic.tasks state, updated" },
    outcomeKinds: {},
    stepNames: [],
    inputs: { progress: "required", tasks: "required" },
    run: (input: { readonly progress: Epic.Progress; readonly tasks: TaskState }) =>
      Effect.sync(() => {
        const waitedOn = new Map(input.tasks.waitedOn);

        for (const layer of input.progress.layers) {
          const on = [
            ...(layer.waitsOn ?? []),
            ...Option.toArray(Option.fromUndefinedOr(layer.stackedOn)),
          ];

          if (on.length > 0) {
            waitedOn.set(layer.number, new Set([...(waitedOn.get(layer.number) ?? []), ...on]));
          }
        }

        return { tasks: { ...input.tasks, waitedOn } };
      }),
    raises: [],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // Whether every task is closed, which ends the run.
  "epic.finished": defineAtom({
    name: "epic.finished",
    about: "Whether every task is closed.",
    inputKinds: { epic: "EpicNumber", round: "the round", progress: "from epic.progress" },
    outputKinds: { finished: "boolean", summary: "a summary, for `end`'s summary" },
    outcomeKinds: { finished: "a summary, for `end`'s summary" },
    inputs: { epic: "required", round: "required", progress: "required" },
    run: (input: {
      readonly epic: EpicNumber;
      readonly round: number;
      readonly progress: Epic.Progress;
    }) =>
      Effect.gen(function* () {
        const finished = Epic.finished(input.progress);

        // The epic's record says so, as the recipe's does.
        if (finished) {
          yield* Epic.recordFinished(input.epic, input.round);
        }

        return { finished, summary: `#${input.epic}: every task is closed` };
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      finished: (read: { readonly finished: boolean; readonly summary: string }) =>
        Option.liftPredicate(read.summary, () => read.finished),
    },
    mustRoute: ["finished"],
    records: [{ item: "epic", phase: PHASES.epic.finished }],
    contributes: {},
  }),

  "stack.carryUp": defineAtom({
    name: "stack.carryUp",
    about:
      "Carries a moved layer's change up its stack, bottom to top. A layer that needs a person holds the ones above it. A refresh whose CI is still pending ends there, recording the layer's pull request awaiting-refresh-ci, and holds the layer and those above it, its review waiting too; a later round takes it up first, from that record,, once CI is green or red, or past ciTimeout (refresh-ci-<round>#<pull request>): it fixes red, asks the reviewer again unless the head only merged the base, and gives the layer to a person past the timeout.",
    inputKinds: {
      epic: "EpicNumber",
      round: "the round",
      progress: "from epic.progress",
      stack: "the stack.upkeep state",
    },
    outputKinds: {
      moved: "boolean: whether it pushed anything",
      stack: "the stack.upkeep state, updated",
    },
    outcomeKinds: { moved: "the stack.upkeep state, updated" },
    before: ["stack.land", "epic.startable"],
    inputs: { epic: "required", round: "required", progress: "required", stack: "required" },
    run: (input: {
      readonly epic: EpicNumber;
      readonly round: number;
      readonly progress: Epic.Progress;
      readonly stack: Upkeep;
    }) => carryUp(input.round, input.epic, input.progress, input.stack),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      moved: (carried: { readonly moved: boolean; readonly stack: Upkeep }) =>
        Option.liftPredicate(carried.stack, () => carried.moved),
    },
    mustRoute: ["moved"],
    progressOn: ["moved"],
    records: [{ item: "pull-request", phase: PHASES.pullRequest.awaitingRefreshCi }],
    contributes: {
      settings: { ...Settings.Stacks.fields, ...Settings.Ci.fields },
      // A finished CI run settles a refresh's CI: its pull request is the
      // layer's, whose record names it (awaiting-refresh-ci).
      wakeEvents: [Events.ciRunCompleted],
    },
  }),

  "stack.land": defineAtom({
    name: "stack.land",
    about: "Lands the layers that may, each once those below it have merged.",
    inputKinds: {
      round: "the round",
      progress: "from epic.progress",
      stack: "the stack.upkeep state",
    },
    outputKinds: {
      moved: "boolean: whether anything moved",
      stack: "the stack.upkeep state, updated",
    },
    outcomeKinds: { moved: "the stack.upkeep state, updated" },
    before: ["epic.startable"],
    inputs: { round: "required", progress: "required", stack: "required" },
    run: (input: {
      readonly round: number;
      readonly progress: Epic.Progress;
      readonly stack: Upkeep;
    }) => land(input.round, input.progress, input.stack),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      moved: (landed: { readonly moved: boolean; readonly stack: Upkeep }) =>
        Option.liftPredicate(landed.stack, () => landed.moved),
    },
    mustRoute: ["moved"],
    progressOn: ["moved"],
    records: [{ item: "pull-request", phase: PHASES.pullRequest.awaitingRefreshCi }],
    contributes: { settings: Settings.MergeHold.fields },
  }),

  // A task's lane that ended on its pull request's pending CI (Epic.leaveLane)
  // is taken up here once CI settles, as the recipe does (Epic.takeUpCi).
  "epic.settleCi": defineAtom({
    name: "epic.settleCi",
    about:
      "Takes up the tasks whose lanes ended on their pull request's pending CI, by each task's own record (awaiting-task-ci), once CI is green or red, or past ciTimeout from when that round's wait began (task-ci-<round>#<lane>): in a worktree on the task's branch it waits on from that round, fixing red, and hands the pull request off once CI is green. One still pending after a fix is left again; one past ciTimeout goes to a person. Comes to moved when it took any up, for the round to read the epic again.",
    inputKinds: {
      epic: "EpicNumber",
      round: "the round",
      tasks: "the epic.tasks state",
      atOnce: "number: how many at once, from epic.atOnce",
    },
    outputKinds: {
      taken: "boolean: whether it took any up",
      tasks: "the epic.tasks state, updated",
    },
    outcomeKinds: { moved: "the epic.tasks state, updated" },
    before: ["epic.startable"],
    inputs: { epic: "required", round: "required", tasks: "required", atOnce: "required" },
    run: (input: {
      readonly epic: EpicNumber;
      readonly round: number;
      readonly tasks: TaskState;
      readonly atOnce: number;
    }) =>
      Effect.map(Epic.takeUpCi(input.round, input.epic, input.atOnce), (tasksCi) => ({
        taken: tasksCi.taken,
        tasks: {
          ...input.tasks,
          withPerson: new Set([...input.tasks.withPerson, ...tasksCi.withPerson]),
        },
      })),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      moved: (settled: { readonly taken: boolean; readonly tasks: TaskState }) =>
        Option.liftPredicate(settled.tasks, () => settled.taken),
    },
    mustRoute: ["moved"],
    progressOn: ["moved"],
    records: [{ item: "issue", phase: PHASES.issue.awaitingTaskCi }],
    contributes: {
      settings: Settings.Ci.fields,
      // A finished CI run settles a task's CI: its pull request is the
      // task's, which the task's record names (awaiting-task-ci).
      wakeEvents: [Events.ciRunCompleted],
    },
  }),

  "epic.startable": defineAtom({
    name: "epic.startable",
    about:
      "Decides which tasks to start this round: those ready that haven't been attempted, or that a person handed back.",
    inputKinds: { progress: "from epic.progress", tasks: "the epic.tasks state" },
    outputKinds: {
      tasks: "the epic.tasks state, updated, for a round that starts nothing",
      started: "the tasks as they were started, for epic.recordEndings",
      starts:
        "the tasks to start, for forEach: issue (IssueNumber), base (Option<BaseBranch>), lane (LaneId)",
    },
    outcomeKinds: { none: "the epic.tasks state, updated" },
    stepNames: [],
    inputs: { progress: "required", tasks: "required" },
    run: (input: { readonly progress: Epic.Progress; readonly tasks: TaskState }) =>
      Effect.gen(function* () {
        const { starts, ...tasks } = planStarts(input.progress, input.tasks);

        // Each lane waited on the lanes of the tasks it waited on, and a later
        // attempt on the one before it. Declaring it again, as a resumed run
        // does, changes nothing.
        for (const start of starts) {
          yield* Lanes.declare(start.lane, [
            ...[...(tasks.waitedOn.get(start.issue) ?? [])].flatMap((below) =>
              lanesOf(below, tasks.attempts),
            ),
            ...Option.toArray(
              Option.map(
                Option.liftPredicate(start.attempt, (count) => count > 1),
                (count) => attemptId(start.issue, count - 1),
              ),
            ),
          ]);
        }

        return { tasks, started: { started: tasks }, starts };
      }),
    raises: [],
    outcomes: {
      none: (planned: { readonly tasks: TaskState; readonly starts: ReadonlyArray<TaskStart> }) =>
        Option.liftPredicate(planned.tasks, () => planned.starts.length === 0),
    },
    mustRoute: ["none"],
    // Any task it starts is a new attempt.
    progressUnless: "none",
    contributes: {},
  }),

  // Parks until a layer changes, or a day passes, for what changes no layer: a
  // person's task closed, say. It first records the epic's waiting record,
  // with the round's progress and the run's state, as the recipe does
  // (Epic.park), which Epic.queued offers the epic again by.
  "epic.park": defineAtom({
    name: "epic.park",
    fixed: ["lookAgainAfter"],
    about: "Parks the run until a layer changes, or `lookAgainAfter` passes.",
    inputKinds: {
      round: "the round",
      lookAgainAfter: 'how long: "1 day"',
      epic: "EpicNumber",
      progress: "from epic.progress",
      tasks: "the epic.tasks state",
      stack: "the stack.upkeep state",
    },
    outputKinds: "which came first",
    outcomeKinds: {},
    inputs: {
      round: "required",
      lookAgainAfter: "required",
      epic: "required",
      progress: "required",
      tasks: "optional",
      stack: "optional",
    },
    run: (input: {
      readonly round: number;
      readonly lookAgainAfter: "1 day";
      readonly epic: EpicNumber;
      readonly progress: Epic.Progress;
      readonly tasks?: TaskState;
      readonly stack?: Upkeep;
    }) =>
      Epic.park(
        input.epic,
        input.round,
        waitingOf(
          input.progress,
          Option.fromUndefinedOr(input.tasks),
          Option.fromUndefinedOr(input.stack),
        ),
        input.lookAgainAfter,
      ),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    waits: true,
    records: [{ item: "epic", phase: PHASES.epic.waiting }],
    contributes: {},
  }),

  "epic.recordWaiting": defineAtom({
    name: "epic.recordWaiting",
    about:
      "Records that the run waits for a layer to change, with what the round kept (epic-waiting-<round>), on the epic's waiting record, which projects nothing new. The epic organism's park on waiting then joins the record, and the run that takes the epic up carries on from what it kept.",
    inputKinds: {
      round: "the round",
      epic: "EpicNumber",
      progress: "from epic.progress",
      tasks: "the epic.tasks state",
      stack: "the stack.upkeep state",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: {
      round: "required",
      epic: "required",
      progress: "required",
      tasks: "optional",
      stack: "optional",
    },
    run: (input: {
      readonly round: number;
      readonly epic: EpicNumber;
      readonly progress: Epic.Progress;
      readonly tasks?: TaskState;
      readonly stack?: Upkeep;
    }) =>
      Epic.recordWaiting(
        input.epic,
        input.round,
        waitingOf(
          input.progress,
          Option.fromUndefinedOr(input.tasks),
          Option.fromUndefinedOr(input.stack),
        ),
      ),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    records: [{ item: "epic", phase: PHASES.epic.waiting }],
    contributes: {},
  }),

  "epic.waitSettled": defineAtom({
    name: "epic.waitSettled",
    about:
      "Says whether an epic parked on waiting may be taken up: once a layer changed since, a task's or a layer refresh's CI it left on pending CI settled, or a day passed since it parked. A park's until: the epic is held, with why, while none has.",
    inputKinds: { epic: "EpicNumber" },
    outputKinds: {
      settled: "whether the epic has something to take up",
      why: "why it waits, while it does; empty once settled",
    },
    outcomeKinds: {},
    stepNames: [],
    inputs: { epic: "required" },
    run: (input: { readonly epic: EpicNumber }) =>
      Epic.waitSettled(input.epic).pipe(reportAs("epic-wait-settled")),
    raises: ["StepFailed"],
    contributes: {
      settings: Settings.EpicWait.fields,
      wakeEvents: [...Events.layerChanged, Events.ciRunCompleted],
      wakeReads: [
        { item: "issue", phases: [PHASES.issue.awaitingTaskCi] },
        { item: "pull-request", phases: [PHASES.pullRequest.awaitingRefreshCi] },
      ],
    },
    outcomes: {},
    mustRoute: [],
  }),

  "epic.waitedTooLong": defineAtom({
    name: "epic.waitedTooLong",
    about:
      "Hands the epic to a person, since it waited the park's within with no layer changing and no task to start: records it with a person and says so on the epic (epic-waited-too-long). A park's expired: its output is the reason to end with, end: needs-human.",
    inputKinds: { epic: "EpicNumber" },
    outputKinds: "the reason, for end: needs-human",
    outcomeKinds: {},
    inputs: { epic: "required" },
    run: (input: { readonly epic: EpicNumber }) =>
      Effect.gen(function* () {
        const run = yield* Run;

        const within = Option.getOrElse(
          Option.flatMap(Resume.takenUp(run.item), (park) => Option.fromUndefinedOr(park.within)),
          () => "its time",
        );

        return yield* Epic.waitedTooLong(input.epic, within);
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "epic.recordEndings": defineAtom({
    name: "epic.recordEndings",
    about: "Records how each lane ended, for the next round to read.",
    inputKinds: {
      tasks: "the started output of epic.startable",
      endings: "the output of forEach",
    },
    outputKinds: { tasks: "the epic.tasks state, updated" },
    outcomeKinds: {},
    stepNames: [],
    inputs: { tasks: "required", endings: "required" },
    run: (input: { readonly tasks: TasksStarted; readonly endings: ReadonlyArray<LaneEnding> }) =>
      Effect.succeed({
        tasks: {
          ...input.tasks.started,
          withPerson: new Set([
            ...input.tasks.started.withPerson,
            ...input.endings.filter((ending) => ending.withPerson).map((ending) => ending.issue),
          ]),
        },
      }),
    raises: [],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "stack.publish": defineAtom({
    name: "stack.publish",
    about:
      "Pushes a task's branch and opens its pull request, on the base it settles: the branch of the layer below, or what that one merged into.",
    inputKinds: {
      issue: "IssueNumber",
      epic: "EpicNumber",
      worktree: "WorktreePath",
      branch: "BranchName",
      base: "Option<BaseBranch>",
      outcome: "what the agent said",
      ship: "boolean: from epic.ships",
      lane: "LaneId",
      committed: "Committed: from agent.implement",
    },
    outputKinds: {
      pr: "a pull request: number, url",
      base: "Option<BaseBranch>: the base it opened on",
    },
    outcomeKinds: {},
    opens: ["hand-off"],
    inputs: {
      issue: "required",
      epic: "required",
      worktree: "required",
      branch: "required",
      base: "required",
      outcome: "required",
      ship: "required",
      lane: "required",
      committed: "required",
    },
    run: (input: {
      readonly issue: IssueNumber;
      readonly epic: EpicNumber;
      readonly worktree: WorktreePath;
      readonly branch: BranchName;
      readonly base: Option.Option<BaseBranch>;
      readonly outcome: Implement.ImplementOutcome;
      readonly ship: boolean;
      readonly lane: LaneId;
      readonly committed: Committed;
    }) => publish(input),
    raises: ["NeedsHuman", "NotFound", "NothingCommitted", "PushRejected", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  // Lets the task's claim go once its attempt ends with a person, as a step of
  // the attempt's own, so a later attempt lets it go again.
  "issue.releaseClaim": defineAtom({
    name: "issue.releaseClaim",
    about: "Lets a task's claim go, as a step of its lane.",
    inputKinds: { issue: "IssueNumber", lane: "LaneId" },
    outputKinds: "nothing",
    outcomeKinds: {},
    closes: ["release-claim"],
    inputs: { issue: "required", lane: "required" },
    run: (input: { readonly issue: IssueNumber; readonly lane: LaneId }) =>
      releaseTask(input.issue, input.lane),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),
};

type Scoped<A, E, R> = (context: FailureContext) => Effect.Effect<A, E, R>;

// How a line of work beside others ends: it can't end the run. A task that
// needs a person is handed to one, and lets its claim go; one another run
// holds, or that is gone, leaves nothing to do; the run carries on with the
// rest either way.
export const laneScopes = {
  "epic.task": <A, E, R>(task: TaskStart, body: Scoped<A, E | ToPerson | Skip, R>) =>
    Effect.gen(function* () {
      const context: FailureContext = { pr: Option.none() };

      const ended = (withPerson: boolean) =>
        Effect.succeed<LaneEnding>({ issue: task.issue, withPerson });

      // Each task's steps run in its lane of the forEach's node.
      return yield* Effect.suspend(() => body(context)).pipe(
        PlanNodes.inLane(task.lane),
        // A wait for CI in the lane ends it on pending CI (Epic.leaveLane).
        Effect.provideService(Epic.LaneCi, Option.some({ issue: task.issue })),
        Effect.andThen(ended(false)),
        Effect.catchIf(
          (failure): failure is Skip => failure instanceof Skip,
          () => ended(false),
        ),
        Effect.catchIf(
          (failure): failure is ToPerson => failure instanceof ToPerson,
          (failure) =>
            Implement.handToHuman(task.issue, failure.reason, context.pr, { id: task.lane }).pipe(
              Effect.tap(() => releaseTask(task.issue, task.lane)),
              Effect.andThen(ended(true)),
            ),
        ),
      );
    }),
};

export const epicSources = {
  "epic.queued": defineSource(
    "epic.queued",
    "epic",
    () => ({
      trigger: Epic.queued.pipe(reportAs("trigger")),
      contributes: {
        settings: { ...Routing.Settings.fields, ...Settings.Board.fields },
        labels: Plan.flowLabels.filter((label) => label.name === Plan.LABELS.epic),
      },
    }),
    {
      reads: [
        { item: "epic", phases: [PHASES.epic.waiting, NO_RECORD] },
        // What a parked epic left on pending CI, on its tasks' and layers' own records.
        { item: "issue", phases: [PHASES.issue.awaitingTaskCi] },
        { item: "pull-request", phases: [PHASES.pullRequest.awaitingRefreshCi] },
      ],
      events: [Events.issueLabelled, ...Events.layerChanged],
    },
  ),
};

// However the run ends, its claim on the epic goes, and the engine lets its
// tasks' claims go too; a run parked between rounds keeps them.
export const epicSubject = {
  fields: ["epic"],
  kinds: { epic: "EpicNumber" },
  failureContext: [],
  read: (item: WorkItem) =>
    Implement.issueOf(item).pipe(Effect.map((epic) => ({ epic: EpicNumber(epic) }))),
  scope: <A, E, R>(
    trigger: { readonly epic: EpicNumber },
    _options: { readonly claims: boolean },
    body: Scoped<A, E | ToPerson, R>,
  ) =>
    Effect.suspend(() => body({ pr: Option.none() })).pipe(
      Effect.catchIf(
        (failure): failure is ToPerson => failure instanceof ToPerson,
        (failure) => Effect.fail(new NeedsHuman({ reason: failure.reason })),
      ),
      StatusLabels.releasing(Claims.epic(trigger.epic)),
    ),
  stillValid: Option.some(Epic.stillValid),
};
