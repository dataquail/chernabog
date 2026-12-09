---
title: epic
description: The epic recipe, which works through an epic's tasks as pull requests, each stacked on the branch of the task it builds on, and parks between changes to its layers.
---

```bash
chernabog recipes add epic
```

An [organism](/chernabog/flows/documents/): copying it writes `.chernabog/documents/epic.yaml`, which `chernabog recipes compile` turns into `.chernabog/flows/epic.ts` and the modules of the [molecules](/chernabog/flows/documents/#molecules) it uses. It also copies the prompt its tasks are implemented from, `.chernabog/prompts/implement.md`.

The [`plan`](/chernabog/recipes/plan/) recipe leaves an epic in GitHub: sub-issues, and what blocks what. This recipe works through it. One run claims the epic and implements each of its `auto` tasks as [`implement`](/chernabog/recipes/implement/) does, but on the branch of the task it builds on, so a chain of tasks becomes a stack of pull requests before the bottom one merges.

**A stack is only pull requests whose base is the branch of the one below.** The run never rebases or force-pushes, and needs no `gh stack`.

**Picks up** each open issue labelled `auto:epic` with an open sub-issue. An epic a run parked on is offered again, by its `waiting` [record](/chernabog/operate/progress/), only once one of its layers changed since the run parked (a pull request pushed, reviewed, merged or closed, or a task closed or relabelled), with a `layer-changed` signal, or once a day passed with none.

**Ends with** every sub-issue of the epic closed. A task that needs a person is handed to one, and the run carries on with the rest.

## Its steps

1. `claim-epic` — takes the epic's [claim ref](/chernabog/flows/sdk/#claims), `epic-<n>`, or skips the run when another run holds it. `Claims.releasing` lets it go however the run ends, at its park included. While it's held, [`implement`](/chernabog/recipes/implement/) leaves the epic's tasks to this run.
2. `epic-tasks-<round>` — reads where each sub-issue stands with `Epic.progress`: ready on the base branch, ready stacked on the one task that blocks it (an `auto` task, or one this run started, with an open pull request), held with its reason (`waits on #12, #13`, `waits for #12's stack to merge` past `stackDepth`), in review, a person's, merged or closed. Each held task and its reason go to the run log.
3. `epic-status-<round>` — writes that into one status comment on the epic, edited each round.
4. Carrying changes up each stack, bottom to top — for each layer in review on the branch of another in review, `stack-base-<round>#<pr>` records the head of its base branch. When that isn't the head the layer was last brought up to (or the run hasn't brought it up to one yet), [`Stack.refreshLayer`](/chernabog/flows/sdk/) runs on it in the run's worktree (`prepare-worktree#refresh-<pr>-<sha>`): it merges the base in (never a rebase), resumes the author's session only when the merge conflicts or the base changed files the layer changes too, runs the local gate, pushes and waits for CI, before the layer above reads its own base, which has now moved too. A head that only merged its base keeps its review; it posts no review marker, so `reviewRounds` isn't touched. Every step is keyed by the pull request and the base's sha, so a replay doesn't refresh twice. A refresh that needs a person hands only that layer to one (`needs-human#refresh-<pr>-<sha>`, labelled `auto:needs-human`), and the layers above it wait while it carries that label; the rest of the epic carries on. Removing the label hands the layer back: its next refresh is a new attempt, with steps of its own (`prepare-worktree#refresh-<pr>-<sha>-2`) on the layer's branch as the remote has it, and the layers above it follow. When anything was pushed, the run reads the epic again before going on.
5. Landing layers, unless `ship` is `false` — for each layer in review that isn't stacked on an open one, `land-read-<round>#<pr>` reads its base, whether it carries `auto:ship` and whether a person has it. A layer whose layer below has merged is moved onto the branch that one merged into (`retarget-<round>#<pr>`), unless GitHub already moved it when the merged branch was deleted, and brought up to date with it by `Stack.refreshLayer`, given the merged layer so its squash is reconciled rather than merged again; an approval survives that, since the head only merged its base. A layer on the base is offered to [`PullRequest.merge`](/chernabog/flows/sdk/) as `merge-pr-<pr>#land-<round>`, which merges it only when that's safe: checks green, its approval standing on the head, no `humanOnlyPaths`. A refused merge is left for a later round, or for `review` and `re-review`, which merge an approved layer once it's on the base. When anything moved or merged, the run reads the epic again before going on.
6. Each ready task, `atOnce` at a time (two by default) — the steps of [`implement`](/chernabog/recipes/implement/), each named for the task (`claim#task-12`, `implement#task-12`, `local-gate-1#task-12`, `task-base#task-12`, `push#task-12`, `open-pull-request#task-12`, `ci-1-1#task-12`, `hand-off#task-12`), on the task's base, in a session of its own. `task-base` checks the base again before the push: if the layer below merged while the task was implemented, and GitHub deleted its branch, the task goes onto the branch that layer merged into instead, with that branch merged into its work as a stack's layer is: the layer below's squash or rebase is recorded as already there, so the review shows only the task's change, even where the task edits what that layer added. A merge that conflicts is left to `resolve-conflicts`. If that layer merges in the seconds between `task-base` and the pull request, GitHub refuses the deleted branch as its base; when `task-base-gone#task-12` finds the branch gone, the run settles the base again (`task-base-2#task-12`), pushes (`push-2#task-12`) and opens the pull request there (`open-pull-request#task-12-base-2`), once. A second refusal hands the task to a person. The pull request says `Closes #<task>` and `Part of #<epic>`, and targets the task's base; it's labelled `auto:ship` unless the task's issue carries `hold` or `ship` is `false`. Then the next round.
7. With nothing left to start, `epic-waiting-<round>` records the epic as `waiting`, with what the run keeps between rounds: the epic's fingerprint as the round read it (each task's state and kind, and each layer's state, head and reviews), each task's attempts, the tasks handed back and those with a person, and the stack's upkeep (each layer's refresh attempt, the base head it was brought up to, the layer below it). If that won't fit in the record's 4 KB, the stack's upkeep is left out, then the tasks'. Each park writes its own round's record. The run then parks until the trigger signals a change (`layer-changed`), or for a day. A run that parks [ends there](/chernabog/operate/daemon/#runs-that-park), on a daemon as in a CI job. Once a layer changes or the day passes, the trigger offers the epic again, and the new run carries on from what the record kept: a task it attempted starts again only as its next attempt, once handed back, and a person's task stays a person's. Deleting or editing the status comment changes none of this. Once every task is closed, `epic-finished-<round>` records the epic `finished`, and the run ends.

Each task's id (`task-12`, `task-12-2`) is its [lane](/chernabog/flows/sdk/#lanes) on the run's page in the dashboard. As it starts a task, the run declares the lanes it waited on: those of the tasks it was held on or stacked on, and for a later attempt, the one before it.

A task whose agent asks questions gets them on the task, labelled `auto:needs-clarification`. Anything else that stops a task hands that task to a person (`needs-human#task-12`). Either way the run lets the task's claim go (`release-claim#task-12`) and carries on. Labelling the task `auto:eligible` again hands it back to the epic run, which starts it again in its next round as a new attempt, with steps and a session of its own (`implement#task-12-2`). A task the run attempted starts again only after it has read as something other than ready, so one another run holds isn't retried round after round. An attempt that ended with a person counts as read that way, so a task handed back before the run's next round starts in that round.

Review, changes and conflicts on each layer are otherwise the other flows' to do. An approved layer still stacked on an open one waits, approved, rather than going to a person: [`review`](/chernabog/recipes/review/), [`address-review`](/chernabog/recipes/address-review/) (which resumes the task's own session), [`re-review`](/chernabog/recipes/re-review/) and [`resolve-conflicts`](/chernabog/recipes/resolve-conflicts/).

## Settings

```yaml
limits:
  stackDepth: 4   # layers one stack may hold before the next waits for its bottom to merge
flows:
  epic:
    settings:
      atOnce: 5   # ready tasks implemented at once; default 2
      ship: false  # on by default; false leaves every layer to a person to merge
```

With `ship` set to `false`, or a task's issue labelled `hold`, a person merges that layer.

How long the run parks without a signal (a day) is `Epic.LOOK_AGAIN_AFTER` in the SDK; a flow of your own can give `Epic.park` and `Epic.queuedAfter` another. Each review flow's own `concurrency`, and the machine's, cap how many layers are reviewed at once: raise them alongside `atOnce`.

## Known limits

- Only `auto` tasks are implemented; `hybrid` and `human` tasks are a person's, and the status comment says so.
- The verify task is a person's.
- A layer is landed only once the run has seen it stacked on the layer below: a run that starts after that layer merged leaves a layer GitHub already moved onto the base to `review`, `re-review` and `resolve-conflicts`.
