// Works through an epic: claim an open issue labelled auto:epic, and for each
// of its tasks an agent may take that nothing holds back, implement it as
// implement does, as a pull request on the base branch or stacked on the
// branch of the one task it builds on. Tasks that don't build on each other
// run at once. A stack is only pull requests whose base is the branch of the
// one below: no rebase, no force-push. Between rounds the run keeps one
// status comment on the epic, and parks until a layer's pull request changes,
// recording that it waits, with what it knows, on the epic's record, so the
// run that takes the epic up then carries on from there;
// each layer's review, changes and conflicts are the review, address-review,
// re-review and resolve-conflicts flows' to do. When a layer's head moves, as
// a fix pushed on it does, the run carries the change up its stack: it merges
// each layer's moved base into the layer above, bottom to top. With `ship`
// set, its layers are on the automated path: each pull request it opens is
// labelled auto:ship, and once a layer's layer below has merged, the run
// moves it onto the branch that one merged into, brings it up to date, and
// merges it when its approval stands. It ends once every sub-issue is closed.
//
// Each block is a durable activity from @chernabog/sdk, and a task's carry
// its number (`implement#task-12`), so tasks in one run never share a step.
// Each task's id is its lane on the run's page, and the run declares the
// lanes each waited on (Lanes.declare), which the page draws as arrows.
// Side effects belong inside activities or steps, never in the workflow body,
// which runs again whenever the run resumes.
//
// This file is chernabog's epic recipe, and this repo's to change:
// `chernabog recipes diff` shows how it differs from the recipe's current
// version. The names of its steps ("claim-epic", "epic-tasks-1") are the keys
// a run in flight resumes by, so renaming one restarts that step.

import {
  activity,
  Blocks,
  Claims,
  defineFlow,
  Epic,
  Events,
  Git,
  GitHub,
  Implement,
  Lanes,
  Phases,
  Plan,
  PullRequest,
  Repo,
  reportAs,
  Review,
  Routing,
  Run,
  Settings,
  Stack,
  StatusLabels,
  Worktree,
} from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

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

// Whether this run's layers ship, read once, so a replay decides the same.
const shipsLayers = activity(
  "ships",
  Effect.map(Settings.read(Own), (own) => own.ship === true),
  Schema.Boolean,
);

// How many tasks the run implements at once, at least one, read once.
const atOnce = activity(
  "at-once",
  Effect.map(Settings.read(Own), (own) => Math.max(1, own.atOnce ?? AT_ONCE)),
  Schema.Int,
);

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

// Implements one ready task as implement does, on its base, with its own
// steps and session. A task that needs a person is handed to one, and lets
// its claim go; the run carries on with the rest either way.
const implementTask = (
  epic: number,
  task: Epic.Layer,
  attempt: number,
  ships: boolean,
  withPerson: Set<number>,
) =>
  Effect.gen(function* () {
    const issue = task.number;
    const id = attemptId(issue, attempt);
    let pullRequest = Option.none<number>();

    const toPerson = (reason: string) =>
      Implement.handToHuman(issue, reason, pullRequest, { id }).pipe(
        Effect.tap(() => releaseTask(issue, id)),
        Effect.tap(() => Effect.sync(() => withPerson.add(issue))),
      );

    return yield* Effect.gen(function* () {
      const { base, branch } = yield* Implement.claim(issue, { base: task.base, id });

      const session = yield* Implement.sessionFor({ id });
      const worktree = yield* Implement.prepareWorktree(branch, { base, id });
      const outcome = yield* Implement.implementWithAgent(issue, worktree, { base, id });

      if (outcome.status === "needs-clarification") {
        return yield* Implement.askForClarification(issue, outcome, { id }).pipe(
          Effect.tap(() => releaseTask(issue, id)),
        );
      }

      return yield* Effect.gen(function* () {
        yield* Implement.localGate(worktree, { id, session });
        const queued = yield* queuedAs(ships);

        const pushAndOpen = (step: string, onBase: string, openId: string) =>
          Effect.gen(function* () {
            yield* Implement.push(`${step}#${id}`, worktree, branch, { base: onBase });

            const opened = yield* Implement.openPullRequest(issue, outcome, {
              base: onBase,
              id: openId,
              partOf: epic,
              ...queued,
            });

            return { opened, base: onBase };
          });

        const settled = yield* settleBase(
          `task-base#${id}`,
          Option.fromUndefinedOr(base),
          worktree,
        );

        // The layer below can merge, and its branch go, after its base is
        // settled and before the pull request opens: GitHub then refuses the
        // base. The base is settled again, on what that layer merged into,
        // and the pull request opened there, once (#320).
        const { base: openedOn, opened } = yield* pushAndOpen("push", settled.base, id).pipe(
          Effect.catchTag("StepFailed", (refused) =>
            Effect.gen(function* () {
              if (
                refused.step !== `open-pull-request#${id}` ||
                !(yield* baseGone(id, settled.base))
              ) {
                return yield* refused;
              }

              const again = yield* settleBase(
                `task-base-2#${id}`,
                Option.some(settled.base),
                worktree,
              );

              if (again.base === settled.base) {
                return yield* refused;
              }

              // openPullRequest names its step `open-pull-request#<id>`
              // alone, so the retry's id carries the round.
              return yield* pushAndOpen("push-2", again.base, `${id}-base-2`);
            }),
          ),
        );

        pullRequest = Option.some(opened.number);

        // A lane can't park on its own: CI still pending ends it, recorded on
        // the task's own record, and a later round, or the run that takes the
        // parked epic up, takes the task up once CI settles (Epic.takeUpCi).
        const left = yield* Implement.waitForCiLeaving(
          opened.number,
          worktree,
          { ...session, branch, base: openedOn },
          { id },
        );

        if (Option.isSome(left)) {
          yield* Epic.leftOnCi(
            {
              issue,
              pullRequest: opened.number,
              lane: id,
              branch,
              base: openedOn,
            },
            left.value,
          );

          return `#${issue}: waits on CI for #${opened.number}`;
        }

        return yield* Implement.handOff(issue, opened, outcome, { needsReview: true, id });
      }).pipe(
        Effect.catchTags({
          NeedsHuman: (needsHuman) => toPerson(needsHuman.reason),
          NothingCommitted: (nothing) =>
            toPerson(`the agent finished without committing anything on ${nothing.branch}`),
          PushRejected: (rejected) => toPerson(rejected.message),
          CiTimedOut: (timedOut) => toPerson(timedOut.message),
          PullRequestClosed: (closed) => toPerson(closed.message),
        }),
      );
    }).pipe(
      Effect.catchTags({
        // Another run holds the task: it is that run's.
        Skip: (skipped) => Effect.succeed(skipped.reason),
        // A task deleted or transferred under the run leaves nothing to do.
        NotFound: (gone) => Effect.succeed(gone.message),
        StepFailed: (failed) => toPerson(`${failed.step}: ${failed.message}`),
      }),
    );
  });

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
        withPerson: yield* Phases.withPerson(Phases.pullRequestItem(pullRequest)),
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
type Upkeep = {
  readonly attempts: Map<number, number>;
  readonly recorded: Map<number, string>;
  readonly withPerson: Set<number>;
  readonly below: Map<number, number>;
  readonly caughtUp: Set<number>;
  // Refreshes left on their pull request's pending CI, by their records:
  // never kept in the epic's own.
  readonly ci: Array<Epic.PendingRefresh>;
};

// The upkeep a run parked with kept, or a fresh one.
const upkeepFrom = (kept: Option.Option<Epic.LayerKeep>): Upkeep =>
  Option.match(kept, {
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

// The upkeep as the epic's waiting record keeps it: the refreshes left on
// pending CI, and who has a layer, are on their pull requests' records.
const keptOf = (upkeep: Upkeep): Epic.LayerKeep => ({
  attempts: [...upkeep.attempts],
  recorded: [...upkeep.recorded],
  below: [...upkeep.below],
  caughtUp: [...upkeep.caughtUp],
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
const carryUp = (round: number, epic: number, progress: Epic.Progress, upkeep: Upkeep) =>
  Effect.gen(function* () {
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

    return pushed;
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
        withPerson: yield* Phases.withPerson(Phases.pullRequestItem(pullRequest)),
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
const land = (round: number, progress: Epic.Progress, upkeep: Upkeep) =>
  Effect.gen(function* () {
    let moved = false;

    for (const layer of progress.layers.filter((one) => one.state === "in-review")) {
      for (const pullRequest of Option.toArray(Option.fromUndefinedOr(layer.pullRequest))) {
        const landed = yield* landLayer(round, layer, pullRequest, progress, upkeep);
        moved = moved || landed;
      }
    }

    return moved;
  });

// Adds to `waitedOn` what each layer waits on as `progress` reads it: the
// sub-issues a held one waits on, and the one a stacked one is stacked on.
const noteWaits = (progress: Epic.Progress, waitedOn: Map<number, Set<number>>) => {
  for (const layer of progress.layers) {
    const on = [
      ...(layer.waitsOn ?? []),
      ...Option.toArray(Option.fromUndefinedOr(layer.stackedOn)),
    ];

    if (on.length > 0) {
      waitedOn.set(layer.number, new Set([...(waitedOn.get(layer.number) ?? []), ...on]));
    }
  }
};

// The lanes of a task's attempts in this run so far, by the ids its steps
// carry (`task-12`, `task-12-2`): none for one it never started, as a person's.
const lanesOf = (task: number, attempts: ReadonlyMap<number, number>) =>
  Array.from({ length: attempts.get(task) ?? 0 }, (_, index) => attemptId(task, index + 1));

// Declares the lane of a task's attempt for the run's page (Lanes.declare): it
// waited on the lanes of the tasks it waited on, and a later attempt on the
// one before it. Declaring it again, as a resumed run does, changes nothing.
const declareLane = (
  task: number,
  attempt: number,
  waitedOn: ReadonlyMap<number, ReadonlySet<number>>,
  attempts: ReadonlyMap<number, number>,
) =>
  Lanes.declare(attemptId(task, attempt), [
    ...[...(waitedOn.get(task) ?? [])].flatMap((below) => lanesOf(below, attempts)),
    ...Option.toArray(
      Option.map(
        Option.filter(Option.some(attempt), (count) => count > 1),
        (count) => attemptId(task, count - 1),
      ),
    ),
  ]);

// A task the run attempted that reads as something other than ready since,
// or whose attempt ended with a person, is handed back: it may start again.
const noteHandedBack = (
  progress: Epic.Progress,
  attempts: ReadonlyMap<number, number>,
  handedBack: Set<number>,
  withPerson: Set<number>,
) => {
  for (const layer of progress.layers) {
    if (attempts.has(layer.number) && (layer.state !== "ready" || withPerson.has(layer.number))) {
      handedBack.add(layer.number);
      withPerson.delete(layer.number);
    }
  }
};

// Takes up the tasks whose lanes left on pending CI once it has settled, by
// the tasks' own records (Epic.takeUpCi); those that went to a person count
// as ended with one.
const takeUpTasks = (round: number, epic: number, concurrency: number, withPerson: Set<number>) =>
  Effect.tap(Epic.takeUpCi(round, epic, concurrency), (tasksCi) =>
    Effect.sync(() => {
      for (const issue of tasksCi.withPerson) {
        withPerson.add(issue);
      }
    }),
  );

// Round after round: read where the epic stands, write its status comment,
// carry each moved layer's change up its stack, land the layers that ship
// and may, start every ready task, and
// with none left to start, park until a layer changes. A task the run
// attempted starts again only once it has read as something other than ready
// since, as one a person handed back with auto:eligible after its questions
// or a hand-off has; one still ready after its attempt, as one another run
// holds, waits. An attempt that ended with a person counts as read so: a
// round runs only once every task started with it ends, so a person may hand
// the task back before any round reads it with them (#249). A run ends at its
// park (ADR 0021, decision 4); the next takes the epic up with what the
// parked one kept in its waiting record (`resumed`).
const workThrough = (
  epic: number,
  ships: boolean,
  concurrency: number,
  resumed: Option.Option<Epic.Waiting>,
) =>
  Effect.gen(function* () {
    const kept = Option.match(resumed, {
      onNone: (): Epic.TaskKeep => ({ attempts: [], handedBack: [] }),
      onSome: (parked) => parked.tasks,
    });

    const attempts = new Map(kept.attempts);
    const handedBack = new Set(kept.handedBack);
    // Tasks whose attempt in this run ended with a person: a round reads each
    // as handed back before the run parks, so the waiting record never keeps
    // it; who has a task is its own record (with-person).
    const withPerson = new Set<number>();
    // The sub-issues each task waited on, as the rounds read them.
    const waitedOn = new Map<number, Set<number>>();

    const upkeep = upkeepFrom(
      Option.flatMap(resumed, (parked) => Option.fromUndefinedOr(parked.layers)),
    );

    for (let round = 1; ; round++) {
      const progress = yield* Epic.progress(epic, round);
      yield* Epic.postStatus(epic, round, progress);
      noteWaits(progress, waitedOn);

      if (Epic.finished(progress)) {
        yield* Epic.recordFinished(epic, round);

        return `#${epic}: every task is closed`;
      }

      // A refresh moved layers' heads: read the epic again before going on.
      if (yield* carryUp(round, epic, progress, upkeep)) {
        continue;
      }

      // A layer merged, moved or was brought up to date: read the epic again.
      if (ships && (yield* land(round, progress, upkeep))) {
        continue;
      }

      // A task left on pending CI whose CI has settled, or run out of time,
      // is taken up: then read the epic again.
      const tasksCi = yield* takeUpTasks(round, epic, concurrency, withPerson);

      if (tasksCi.taken) {
        continue;
      }

      noteHandedBack(progress, attempts, handedBack, withPerson);

      const ready = Epic.startable(progress).filter(
        (task) => !attempts.has(task.number) || handedBack.has(task.number),
      );

      if (ready.length > 0) {
        const starts = ready.map((task) => {
          const attempt = (attempts.get(task.number) ?? 0) + 1;
          attempts.set(task.number, attempt);
          handedBack.delete(task.number);

          return { task, attempt };
        });

        for (const start of starts) {
          yield* declareLane(start.task.number, start.attempt, waitedOn, attempts);
        }

        yield* Effect.forEach(
          starts,
          (start) => implementTask(epic, start.task, start.attempt, ships, withPerson),
          {
            concurrency,
            discard: true,
          },
        );
        continue;
      }

      // The epic's waiting record keeps what the run knows, so the run that
      // takes the epic up once a layer changes, as one always does once this
      // one ends at its park, carries on from here.
      yield* Epic.park(epic, round, {
        fingerprint: progress.fingerprint,
        tasks: {
          attempts: [...attempts],
          handedBack: [...handedBack],
        },
        layers: keptOf(upkeep),
      });
    }
  });

// What config.yaml may set for this flow, under settings: or flows.<name>.settings.
const settings = Schema.Struct({
  ...Routing.Settings.fields,
  ...Settings.Labels.fields,
  ...Settings.Base.fields,
  ...Settings.Board.fields,
  ...Settings.LocalGate.fields,
  ...Settings.Rules.fields,
  ...Settings.Ci.fields,
  ...Settings.Reviewers.fields,
  ...Settings.Stacks.fields,
  ...Settings.MergeHold.fields,
  ...Own.fields,
});

const flow = defineFlow({
  trigger: Epic.queued.pipe(Blocks.checked("epic.queued"), reportAs("trigger")),
  gate: Implement.gate,
  concurrency: 1,
  labels: Effect.map(Settings.declaredLabels, (set) => [
    ...set,
    ...Plan.flowLabels.filter((label) => label.name === Plan.LABELS.epic),
  ]),
  settings,
  // Doctor warns when no reviewer its pull requests may ask is a persona here.
  doctor: [Review.poolCheck],
  // An epic closed, or claimed by another run, ends the run as superseded.
  stillValid: Epic.stillValid,
  // Its markers are the SDK's own: claim refs, labels, assignments, branches.
  markers: [],
  workflow: (item) =>
    Effect.gen(function* () {
      const epic = yield* Implement.issueOf(item);
      yield* Epic.claim(epic);
      const ships = yield* shipsLayers;
      const concurrency = yield* atOnce;

      // However the run ends, its claim on the epic goes, and the engine lets
      // its tasks' claims go too; a run parked between rounds keeps them.
      return yield* workThrough(epic, ships, concurrency, Epic.resuming(item)).pipe(
        StatusLabels.releasing(Claims.epic(epic)),
      );
    }),
});

// The GitHub events that can change what its trigger finds, so it wakes in CI
// rather than only on the schedule: an issue labelled auto:epic, what moves
// an epic's layers (a task closed or relabelled, a push to, review of or merge
// of a layer's pull request), and a finished CI run, which settles a task's
// or a layer's CI the run left pending, which the task's or the layer's pull
// request's own record names. Its trigger reads the epic's phase, and its
// tasks' and layers' waits on CI, so a phase event wakes it too.
export default Events.declare(flow, {
  events: [Events.issueLabelled, ...Events.layerChanged, Events.ciRunCompleted],
  readsPhases: true,
});
