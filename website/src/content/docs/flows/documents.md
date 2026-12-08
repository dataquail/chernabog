---
title: Flow documents
description: Write a flow as YAML from the SDK's blocks, and compile it to an ordinary flow file. Experimental.
---

A flow document is a flow written as data. Each step names a block, every value it takes names the step that value came from, and it branches only on outcomes the block declares. There are no expressions. It compiles to an ordinary flow file, so the engine, `chernabog rehearse` and your editor treat the result like any other flow.

Flow documents are **experimental**. The format and its blocks may change. Every recipe `@chernabog/recipes` ships is a flow document, an organism over the SDK's atoms and the package's molecules: `implement`, `review`, `re-review`, `address-review`, `resolve-conflicts`, `land`, `post-merge`, `human-initiated`, `plan`, `epic` and `triage`. [Recipes](/chernabog/recipes/) says how a repo copies one in and compiles it.

## A document

A document lives at `.chernabog/documents/<flow>.yaml`:

```yaml
flow: review
subject: pull-request
concurrency: 1
trigger:
  - use: review.requested
  - use: review.waitingElsewhere
failure:
  NeedsHuman: told
  NotFound: skip
  PersonTold: told
  PullRequestClosed: skip
  Skip: skip
  StepFailed: fail
steps:
  - id: spec
    use: pr.specGuard
    in: { pr: trigger.pr }
  - id: review
    use: review.round
    in: { pr: trigger.pr }
    with: { round: 1, role: reviewer }
    on:
      approve:
        as: verdict
        steps:
          - id: land
            use: pr.land
            in: { pr: trigger.pr, approved: verdict.approved }
            with: { method: squash }
          - end: done
            summary: land
      changes:
        steps:
          - end: done
            summary: review.changesAsked
```

- `review.requested` finds the pull requests that ask this persona for their first review, by their [phase](#phases). `review.waitingElsewhere` starts no review: its pull requests wait on a reviewer no persona on this machine acts as, and it lists them in `chernabog status` as waiting there. A flow can leave it out.
- `pr.specGuard` hands a pull request that changes a behavior spec (a `.feature` file under `test/features/`) to a person, labelled `auto:needs-human`, and the run ends `needs-human`. Only a person's approving review of a head with the same feature files clears it: a trusted login that isn't one of the repo's `personas:`. Without one it hands the pull request over again on every run, so a label removed by anyone comes back. Put it first in a flow that reviews, addresses or merges pull requests; `pr.land`'s merge checks again.
- `pr.land` merges only a pull request labelled `auto:ship`, and merges nothing otherwise. A flow that must never merge leaves `pr.land` out rather than relying on the label.
- `in` wires an input to an earlier step's output. `with` gives it a fixed value. The listing says which each input takes; a few, such as `review.round`'s `round`, take either.
- `on` says what happens at an outcome the block declares. A block can require you to route an outcome.
- `end` finishes the run or lane, as `done` or `needs-human`. `end: needs-human` stops the run with its `reason`, but labels and comments on nothing, so put a block that tells a person in front of it. On a pull request, `pr.handToPerson` labels it `auto:needs-human`, comments why, and gives the reason to end with:

  ```yaml
  - id: handed
    use: pr.handToPerson
    in: { pr: trigger.pr, reason: open.reason }
  - end: needs-human
    reason: handed
  ```

  A way that ends `needs-human` owes nothing a block [leaves to do](#order). So a flow that gives every pull request to a person, rather than to a reviewer, follows `pr.open` with `pr.handToPerson` and `end: needs-human` in place of `issue.handOff`. Each of its runs then ends needing a person, by design.

- `pr.readyForPerson` gives a pull request to a person as the run's success, when what they're asked to do is the next ordinary thing, such as merge an approved pull request. It comments the `message` the document gives under `with` and labels the pull request `auto:ready-for-person`, not `auto:needs-human`, so the run can end `done`. Use `pr.handToPerson` instead when a person must take over because the run couldn't do its part. A review that never merges gives the approved pull request to a person:

  ```yaml
  - id: review
    use: review.round
    in: { pr: trigger.pr }
    with: { round: 1, role: reviewer }
    on:
      approve:
        steps:
          - id: ready
            use: pr.readyForPerson
            in: { pr: trigger.pr }
            with: { message: "Approved: this is ready for a person to merge." }
          - end: done
            summary: ready
      changes:
        steps:
          - end: done
            summary: review.changesAsked
  ```

  It hands off a pull request too, so it can follow `pr.open` in place of `issue.handOff`, and the run ends `done`. It merges nothing. To label it by a name of the flow's own, set `flows.<flow>.settings.labels.readyForPerson` in `.chernabog/config.yaml`; `chernabog labels` creates the label by that name:

  ```yaml
  flows:
    review:
      settings:
        labels: { readyForPerson: ready-to-merge }
  ```

- `pr.open` takes `with: { draft: true }` to open the pull request as a draft. It is still handed off, so `issue.handOff` follows it as for any pull request, and the run ends `done`. Handing off a draft asks nobody in the reviewer pool for a review. It tells the issue that a draft is open and that a person marks it ready for review. Once a person marks it ready, they request the review themselves, which starts the `review` flow as any request does. On the automated path it still gets `auto:ship`, and GitHub merges no draft, so it merges only once a person marks it ready and a review approves it. A pull request already open for the branch is kept as it is.

  ```yaml
  - id: opened
    use: pr.open
    in: { issue: trigger.issue, outcome: agent.outcome, queued: trigger.queued, base: claim.base, pushed: push.pushed }
    with: { draft: true }
  - id: done
    use: issue.handOff
    in: { issue: trigger.issue, pr: opened, summary: agent.outcome.summary }
  - end: done
    summary: done
  ```

- `schedule` says, as cron, when the daemon asks the trigger for work, over the repo's `schedule` in `.chernabog/config.yaml`; a persona's own schedule in machine config is over it. Leave it out to use the default. A flow a person starts has none.
- Using a block adds what it needs to the flow: its settings, labels, doctor checks, and the trigger entries that wake runs parked in it.
- `failure` says what each error the steps can raise means for the flow. See [What a failure means](#what-a-failure-means).
- `failureContext` says what a failure going to a person can point them at, when the subject keeps something for it: on `issue`, the pull request a run opened, as `pr: [opened.number]`, the outputs that set it. `chernabog recipes blocks` lists what each subject keeps, after `failureContext keeps`.

## What a failure means

A block fails with typed errors, and settles none of them: what an error means for the flow is the flow's to say, under `failure`, as one of four:

- `person` tells a person why, as the subject does (a comment, `auto:needs-human`), and stops.
- `told` stops without telling anyone, because a person already knows or the flow means to stop quietly.
- `skip` ends the run skipped: there was nothing to do.
- `fail` ends the run failed. A failure inside a molecule names the block it came from, such as `implement.attempt/change.publish/change.check/branch.push`.

`chernabog recipes blocks` lists what each block `raises`. `NeedsHuman` means nobody has been told yet. `PersonTold` means the block told a person itself before it stopped, as `issue.claim` does when it won't take an issue on, `pr.specGuard` when a behavior spec needs a person's approval, and `pr.land` when GitHub refuses the merge. So a flow usually says `NeedsHuman: person` and `PersonTold: told`.

Say what each error means on the step, or on a scope of steps around it: a branch under `on`, a `repeat`, a `forEach`, or the whole flow at its top. The innermost that names an error wins, so the top says what most steps mean and a step or a scope says where it means otherwise. A scope's `failure` sits beside what it scopes, as a step's does:

```yaml
failure:
  NeedsHuman: person
  NotFound: skip
  PersonTold: told
  Skip: skip
  StepFailed: person
steps:
  - id: claim
    use: issue.claim
    in: { issue: trigger.issue, queued: trigger.queued }
  # ...
  - id: ci
    # CI that never settles goes to a person; nowhere else waits on CI.
    failure: { CiTimedOut: person }
    repeat:
      state: {}
      steps:
        # ...
```

There is no default. An error a step can raise that nothing around it says is refused, naming the step, the error and every scope it looked in. So is an entry for an error nothing in its scope can raise, which catches a misspelling and an entry left behind when its step went. A molecule says nothing of failures: what its blocks raise passes through it, and the step that uses it says what each means, like any block's.

## Where the work comes from

`trigger` lists the sources a flow's work comes from, each with what it takes under `with`. `issues.queued` takes `labels`, which are what a label means, not a label's name: `eligible`, the normal queue, and `ship`, whose issues' pull requests merge once approved. They name the repo's labels, `auto:eligible` and `auto:ship` by default. To queue a flow's issues by a label of its own, such as `docs`, keep `labels: [eligible]` and set that flow's `eligible` label in `.chernabog/config.yaml`:

```yaml
flows:
  docs-only:
    settings:
      labels: { eligible: docs }
```

The flow's blocks use that name for it too, so `issue.claim` takes `docs` off the issue it claims, and `chernabog labels` creates it. Other flows keep `auto:eligible`.

## Subjects

A flow's `subject` is what each run works on. It decides what `trigger` gives the steps, and what happens around them however the run ends. `chernabog recipes blocks` lists each subject with the fields its trigger gives.

- `issue`: `trigger.issue` and `trigger.queued`. A failure going to a person comments on the issue, and a claim on it goes when the run ends. A person can [start](#a-flow-a-person-starts) a flow on it.
- `pull-request`: `trigger.pr`. A failure going to a person labels the pull request `auto:needs-human` and comments why.
- `changes-asked`: a review that asks for changes on a pull request this persona wrote, found by the `review.changesRequested` source. `trigger.pr`, `trigger.branch` and `trigger.base` are the pull request's, `trigger.reviewer` is who asked for the changes, and `trigger.reviewedSha` is the commit they reviewed. The run owns the pull request from its first step to its end, so `resolve-conflicts` doesn't merge into the branch under it, and a pull request another run owns is skipped. A failure going to a person labels it `auto:needs-human` and comments why, as on `pull-request`.
- `conflict`: a pull request this persona wrote that GitHub says conflicts with its base, found by the `pr.conflicting` source. `trigger.pr`, `trigger.branch` and `trigger.base` are the pull request's; on a layer of a stack, `trigger.base` is the layer below's branch. The run owns the pull request from its first step to its end, as on `changes-asked`, and a failure going to a person labels it `auto:needs-human` and comments why.
- `merged`: a pull request this persona wrote that merged into the flow's base branch in the last day, found by the `pr.mergedRecently` source. `trigger.pr`, `trigger.url` and `trigger.title` are the pull request's, `trigger.sha` is its merge commit, `trigger.base` the branch it merged into, and `trigger.issue` the issue it closes, if it names one. A run owns and claims nothing. A failure going to a person labels the merged pull request `auto:needs-human` and comments why, though the `merged.*` blocks send none there: a run ends needing a person, or failed, as the recipe's does.
- `epic`: `trigger.epic`, an issue labelled `auto:epic`.
- `spec`: an issue to plan, found by the `plan.queued` source: `trigger.issue` and `trigger.queued`, as on `issue`. A failure going to a person removes the plan's checkout, labels the spec `auto:needs-human` and comments why, and its claim goes when the run ends; a run parked waiting on its plan keeps it.

Each block suits only some subjects, and `chernabog recipes blocks` lists them after `suits:`. A flow may use only the blocks that suit its subject: compile refuses any other, naming the subjects it does suit, as in `epic.claim suits a flow on epic, and this is a flow on pull-request`. What a block suits comes from what it needs. A block that needs an epic's number suits only `epic`, whose trigger gives one, and one that needs `trigger.reviewer` suits only `changes-asked`. A block that needs a pull request's number suits `issue` too, since `pr.open` gives one there. A few blocks lean on what only one subject's scope does, such as the `plan.*` blocks on `spec`'s, and say so themselves.

On `changes-asked`, the `author.*` blocks answer the review in the session that wrote the code. `author.session` finds it from the session marker the run that opened the pull request left: on a layer of an epic's stack, that is the task's own session, and on one a person worked on with the agent, theirs, reopened in front of them. Once the fix is pushed, the organism reads CI once a round with `ci.read` and parks on `awaiting-fix-ci` while it pends, with `ci.settled` as its `until`; red goes back to the author's session through `ci.fix`. On clear, `review.askReviewerAgain` asks `trigger.reviewer` to review again, not a reviewer from the pool:

```yaml
- id: ci
  repeat:
    state: {}
    steps:
      - id: checks
        use: ci.read
        in: { pr: trigger.pr, round: round }
        on:
          clear:
            steps:
              - exit: clear
          pending:
            steps:
              - park: awaiting-fix-ci
                until: { use: ci.settled, in: { pr: trigger.pr } }
                within: 2 hours
                carry: [round, asked.round, scope, author]
                resume: checks
                expired:
                  - id: late
                    use: pr.handToPerson
                    in: { pr: trigger.pr }
                    with: { reason: "CI didn't settle within 2 hours." }
                  - end: needs-human
                    reason: late
          red:
            as: failing
            steps:
              - id: limit
                use: ci.withinRounds
                in: { round: round, failedChecks: failing }
                failure: { CiRoundsSpent: person }
              - id: tree
                use: worktree.prepare
                in: { branch: trigger.branch, base: trigger.base, round: round }
              - id: fixed
                use: ci.fix
                in:
                  pr: trigger.pr
                  round: round
                  failedChecks: failing
                  worktree: tree
                  branch: trigger.branch
                  base: trigger.base
                  session: author
                  scope: scope
              - next: {}
  on:
    clear:
      steps:
        - id: again
          use: review.askReviewerAgain
          in: { pr: trigger.pr, round: asked.round, reviewer: trigger.reviewer }
        - end: done
          summary: again
```

On `conflict`, `conflict.resolve` merges `trigger.base` into the branch, never by a rebase, and has an agent resolve the conflicts and commit the merge in a session of the run's own. A layer of a stack whose layer below squash- or rebase-merged has that layer recorded as already here first, inside the block, so the merge doesn't bring back what the base has since moved or deleted. Its `session` goes to the gate and push (`change.check`, or `gate.local` and `branch.push`) and to `ci.fix`, so failures go back to the session that resolved the conflict, and it can come to `needs-human` when only a person can settle the conflict:

```yaml
- id: resolved
  use: conflict.resolve
  in: { pr: trigger.pr, branch: trigger.branch, base: trigger.base, worktree: worktree }
  on:
    needs-human:
      as: stuck
      steps:
        - id: handed
          use: pr.handToPerson
          in: { pr: trigger.pr, reason: stuck.reason }
        - end: needs-human
          reason: handed
```

`conflict.askApproverAgain` asks the reviewer whose latest decisive review approved the pull request to review again, since they approved the code before the merge, and asks no one otherwise.

On `merged`, `merged.markWatched` records the pull request's `watched` phase, which `pr.mergedRecently` reads, so each merge is watched once. It also comments that the merge is being watched; a merge watched before runs recorded the phase is known by that comment's marker. `merged.watchSince` says when the watch began, and `merged.readCi` reads push CI on the merge commit once, coming to `pending`, `none`, `green` or `red`, each of which a document must route. While CI pends the organism parks on `awaiting-merge-ci`, with `merged.ciSettled` as its `until`; CI still pending after `ciTimeout` ends the run needing a person. `noCiGrace` and `ciTimeout` count from when the watch began. `merged.redBefore` comes to `already-red` when CI was red before the merge too. On red, `merged.fileFollowUp` files a follow-up for `implement`, or for a person when the merged pull request was a follow-up's own fix, as `merged.closesFollowUp` finds:

```yaml
- id: since
  use: merged.watchSince
- id: ci
  use: merged.readCi
  in: { pr: trigger.pr, sha: trigger.sha, base: trigger.base, since: since }
  on:
    pending:
      steps:
        - park: awaiting-merge-ci
          until: { use: merged.ciSettled, in: { sha: trigger.sha, since: since } }
          within: { setting: ciTimeout, default: 2 hours }
          carry: [since, trigger.sha]
          resume: ci
          expired:
            - id: late
              use: merged.stayedPending
              in: { pr: trigger.pr, sha: trigger.sha, base: trigger.base }
            - end: needs-human
              reason: late
    none:
      as: quiet
      steps:
        - end: done
          summary: quiet.summary
    green:
      as: passed
      steps:
        - end: done
          summary: passed.summary
    red:
      as: red
      steps:
        - id: before
          use: merged.redBefore
          in: { pr: trigger.pr, sha: trigger.sha }
          on:
            already-red:
              as: already
              steps:
                - end: done
                  summary: already.summary
        - id: closes
          use: merged.closesFollowUp
          in: { issue: trigger.issue }
        - id: failed
          use: merged.failureDetails
          in: { ci: red }
        - id: filed
          use: merged.fileFollowUp
          in:
            pr: trigger.pr
            url: trigger.url
            title: trigger.title
            sha: trigger.sha
            base: trigger.base
            ci: red
            details: failed.details
            fixed: closes.fixed
        - id: linked
          use: merged.linkFollowUp
          in:
            pr: trigger.pr
            sha: trigger.sha
            base: trigger.base
            followUp: filed
            fixed: closes.fixed
        - end: done
          summary: linked
```

On `spec`, the `plan.*` blocks plan the work: the `plan` recipe composes them. `plan.draft` has the agent propose the tasks the spec splits into, in a read-only checkout, and checks the plan in code. A plan that fails its checks goes back to the agent with what's wrong, in steps named `fix-plan-<round>-<attempt>`, up to `planRounds` times, and then to a person, all inside the block. It comes to `needs-clarification` when the agent answers with questions. `plan.propose` posts the plan and `plan.readAnswer` reads the answer once. It comes to `approved`, `changes` or `pending`, each of which a document must route: on `pending` the organism parks on `proposed`, with `plan.answerSettled` as its `until`, and nobody answering within the park's `within` goes to a person through `plan.unanswered`. Only `approved` gives the `PlanApproved` that `plan.create` takes. `plan.changesAsked` gives the next round what to change, through the `plan.changes` loop state:

```yaml
- id: rounds
  failure: { RoundsSpent: person }
  repeat:
    state: { changes: plan.changes }
    steps:
      - id: limit
        use: rounds.within
        in: { round: round }
        with: { most: 5 }
      - id: drafted
        use: plan.draft
        in: { issue: trigger.issue, round: round, changes: state.changes }
        on:
          needs-clarification:
            as: questions
            steps:
              - exit: questions
                with: { draft: questions }
      - id: proposed
        use: plan.propose
        in: { issue: trigger.issue, round: round, draft: drafted.draft }
      - id: answer
        use: plan.readAnswer
        in: { issue: trigger.issue, round: round }
        on:
          pending:
            steps:
              - park: proposed
                until: { use: plan.answerSettled, in: { issue: trigger.issue, round: round } }
                within: 14 days
                carry: [round, state.changes]
                resume: answer
                expired:
                  - id: unanswered
                    use: plan.unanswered
                    in: { issue: trigger.issue }
                  - end: needs-human
                    reason: unanswered
          approved:
            as: approval
            steps:
              - exit: approved
                with: { plan: approval.plan, approved: approval.approved }
          changes:
            steps:
              - id: asked
                use: plan.changesAsked
                in: { issue: trigger.issue, round: round }
              - next: { changes: asked.changes }
  on:
    questions:
      as: asked
      steps:
        - id: cleared
          use: plan.doneDrafting
          in: { issue: trigger.issue }
        - id: posted
          use: plan.askClarification
          in: { issue: trigger.issue, draft: asked.draft }
        - end: needs-human
          reason: posted
    approved:
      as: approval
      steps:
        - id: created
          use: plan.create
          in: { issue: trigger.issue, plan: approval.plan, approved: approval.approved }
        - id: epic
          use: plan.becomeEpic
          in: { issue: trigger.issue, plan: approval.plan, created: created.created }
        - id: cleaned
          use: plan.doneDrafting
          in: { issue: trigger.issue }
        - end: done
          summary: epic
```

What comes after `plan.readAnswer` reads the plan from its `approval`, not from `proposed`. `plan.create`, `plan.becomeEpic`, `plan.doneDrafting` and `plan.askClarification` run once, after the repeat's [exits](#leaving-a-loop), so they take no `round`. `rounds.within` bounds the rounds: a sixth is `RoundsSpent`, which the repeat sends to a person. `plan.draft` leaves the checkout to remove, so a way that ends `done` must go through `plan.doneDrafting`. The run claims the spec with `issue.claim`, whose `StepFailed` the recipe has fail the run, as `failure: { StepFailed: fail }` on its step says.

## A flow a person starts

A flow that a person starts by naming an issue, with `chernabog start <issue>` (or `chernabog run <flow> --item issue-<n>`), says `start: true` in place of `trigger`. Nothing finds its work on a schedule, so it has no sources, and the daemon never ticks it: it's a [manual flow](/chernabog/flows/flows/#manual-flows). It takes the issue the person names whatever its labels, and each run is that person's, so it finds no work for several personas to share. It's the flow `chernabog start` runs, so a repo should have only one; `chernabog start` names them when it has several.

- Only a flow on `issue` can be started. `chernabog recipes blocks` says which subjects can.
- A document with both `start: true` and a trigger is refused, and so is one with neither.
- A block that waits for the flow's trigger to wake it, such as `pr.land`, is refused, because nothing would wake it.

The `hybrid.*` blocks are the [hybrid path](/chernabog/work/flows/#the-hybrid-path), which the `human-initiated` recipe composes. `hybrid.claim` claims the issue for a person's run, and `hybrid.workWithPerson` opens the session with them that `chernabog open-pr` ends. A failure up to then fails the run, or ends it as it is, rather than going to a person, as the recipe's does: those three steps say `StepFailed: fail` and `NeedsHuman: told`. A session the person closes fails the run and keeps the issue in progress for their next start. After the session, `hybrid.session` names the person's session, and the gate (`gate.local`), the push (`branch.push`) and `ci.fix` send their fixes back to it; a change to `humanOnlyPaths` is pushed too, because the person watched it written. `hybrid.openPullRequest` labels the pull request `hybrid`, so a person merges it:

```yaml
flow: human-initiated
subject: issue
start: true
failureContext:
  pr: [opened.number]
failure:
  CiRoundsSpent: person
  CiTimedOut: person
  NeedsHuman: person
  NotFound: skip
  NothingCommitted: person
  PullRequestClosed: person
  PushRejected: person
  Skip: skip
  StepFailed: person
steps:
  - id: claim
    use: hybrid.claim
    failure: { NeedsHuman: told, StepFailed: fail }
    in: { issue: trigger.issue }
  - id: worktree
    use: worktree.prepare
    in: { branch: claim.branch, base: claim.base }
    failure: { NeedsHuman: told, StepFailed: fail }
  - id: worked
    use: hybrid.workWithPerson
    failure: { NeedsHuman: told, StepFailed: fail }
    in: { issue: trigger.issue, worktree: worktree, base: claim.base }
  - id: session
    use: hybrid.session
    in: { issue: trigger.issue }
  - id: gate
    use: gate.local
    in: { worktree: worktree, session: session }
  - id: pushed
    use: branch.push
    in:
      worktree: worktree
      branch: claim.branch
      base: claim.base
      committed: worked.committed
      session: session
  - id: opened
    use: hybrid.openPullRequest
    in:
      issue: trigger.issue
      finished: worked.finished
      base: claim.base
      pushed: pushed.pushed
  - id: ci
    repeat:
      state: {}
      steps:
        - id: checks
          use: ci.await
          in: { pr: opened.number, round: round }
          on:
            clear:
              steps:
                - exit: clear
            red:
              as: failing
              steps:
                - id: limit
                  use: ci.withinRounds
                  in: { round: round, failedChecks: failing }
                - id: tree
                  use: worktree.prepare
                  in: { branch: claim.branch, base: claim.base, round: round }
                - id: fixed
                  use: ci.fix
                  in:
                    pr: opened.number
                    round: round
                    failedChecks: failing
                    worktree: tree
                    branch: claim.branch
                    base: claim.base
                    session: session
                - next: {}
    on:
      clear:
        steps:
          - id: handed
            use: hybrid.handOff
            in: { issue: trigger.issue, pr: opened, finished: worked.finished }
          - end: done
            summary: handed
```

## Your own steps

When no block does what your team needs, a document can run a step of your own from `.chernabog/stages/`. Name the stage with `stage:` where a block's step has `use:`:

```yaml
steps:
  - id: found
    stage: find-work
    in: { issue: trigger.issue }
    with: { label: auto:eligible }
    failure: { Skip: skip, StepFailed: person }
  - id: claim
    use: issue.claim
    in: { issue: found.issue }
```

`.chernabog/stages/find-work.ts` is an Effect stage, as [Steps](/chernabog/flows/steps/) describes:

```ts
import { defineStage } from "@chernabog/sdk";
import { Effect, Schema } from "effect";

const Output = Schema.Struct({ issue: Schema.Number.pipe(Schema.brand("IssueNumber")) });

export default defineStage({
  name: "find-work",
  input: Schema.Struct({ issue: Schema.Number, label: Schema.String }),
  output: Output,
  run: (input) => Effect.succeed(Schema.decodeSync(Output)({ issue: input.issue })),
});
```

- `in` and `with` work as they do for a block: `in` wires an input to an earlier step's output, and `with` gives it a fixed value. Every input of a stage takes either.
- The stage's `input` and `output` schemas type its wires, both ways. The generated flow imports the stage, so a wire of the wrong type into it or out of it is reported at its line in the document, as a block's is. To wire a stage's output into an input that takes an `IssueNumber`, a `PullRequestNumber` or another of the blocks' types, brand the output field with that name, as `find-work` does.
- A stage raises two errors, whose meaning the flow says under `failure`, as it does a block's: `Skip` is a stage that exits 78, and `StepFailed` is any other failure. The step can say them, or a scope around it, as [What a failure means](#what-a-failure-means) describes.
- A stage comes to no outcomes, so it has no `on`. To branch on what it found, give it a boolean output and put `if` on a later step.
- In a `repeat`, a stage takes `in: { round: round }`, and in a lane, `in: { lane: <item>.lane }`, as blocks do. These name its step in each round or lane and aren't passed to its input.
- Only an Effect stage can run in a document. A shell stage's output has no types to check its wires by, so a document that runs one is refused. Wrap it in an Effect stage.
- A stage counts as neither waiting nor changing anything, so a round of a `repeat` needs a block that waits or changes something, as it would without the stage.

`chernabog recipes blocks` lists your Effect stages after the blocks, with what each takes and gives.

## What a document can use

```sh
chernabog recipes blocks              # everything: subjects, sources, loop states, blocks
chernabog recipes blocks gate.local   # one block, or one of your stages
chernabog recipes blocks --json       # the same, for an agent
chernabog recipes blocks --subject pull-request   # only the blocks and sources for a flow on it
```

Each block says what it does, the subjects it suits, what it gives, the outcomes it can come to, the order it runs in, and the [phases](#phases) it records. Each source says the phases it reads. The list comes from the `@chernabog/sdk` your repo pins, so it matches what your flows run with. It ends with your repo's Effect stages, each with what it takes and gives by its schemas. A stage that can't be loaded isn't listed.

A document that names a block, source, outcome or stage that isn't there is refused with the nearest names, at most three: a few edits away, such as `gate.local` for `gate.locl`, the same name under another prefix, such as `gate.local` for `ci.local`, or, when its prefix has no more than three names, those, such as `gate.local` for `gate.lint`. `chernabog recipes blocks` lists them all.

## Molecules

A molecule is a document that composes blocks, and other molecules, into a widget with one job, such as publishing the agent's change, and comes back with one of its outcomes for the flow to route (ADR 25). A flow document uses one as it uses a block, naming its package and the major it was written against:

```yaml
- id: attempt
  use: "@chernabog/recipes/implement.attempt@0"
  in: { issue: trigger.issue, queued: trigger.queued, branch: claim.branch, base: claim.base }
  on:
    questions:
      as: asked
      steps:
        - id: told
          use: issue.askClarification
          in: { issue: trigger.issue, outcome: asked.outcome, queued: trigger.queued }
        - end: needs-human
          reason: told
- id: ci
  use: ci.waitAndFix
  in:
    pr: attempt.pr
    worktree: attempt.worktree
    branch: claim.branch
    base: claim.base
```

The steps after a molecule's call read the one outcome it leaves unrouted from the call's own id, `attempt.pr`, rather than nesting under an `opened` branch. That holds when:

- the step leaves exactly one of the molecule's outcomes unrouted;
- every branch it routes always leaves, by an end, a next, a return in a molecule, or a block whose outcomes all leave in turn;
- the step has no `if`, whose output may be none;
- the molecule's author didn't list that outcome in its `mustRoute`. An outcome that is a must only for the work it leaves to do, such as a pull request to hand off, may go on to the steps after it, which then owe that work.

The generated flow narrows the call's output to that outcome behind a guard. Failure context that every outcome carries is set before the branches, and the rest of it once the guard has passed. The plan draws the outcome as a branch with no steps of its own, from which the flow goes on. A call to a block, rather than a molecule, never narrows: its output isn't one per outcome. With two outcomes unrouted, or a branch that may fall through, route each outcome as before.

A molecule's `input:` names each input with its type. An input whose name ends in `?`, `session?:`, is optional: a caller may leave it out, and the molecule may pass it on only to an input of a block that is optional too, such as `change.check`'s `session` to `gate.local`'s. `change.check` checks and pushes a change in this run's session, or in the session given, its steps named apart by a `scope`, such as `review.scope`'s `review-2`: `local-gate-1#review-2`, `push-review-2`. With neither, its steps are `local-gate-1` and `push`, as `change.publish` names them.

A molecule comes from one of two places, and its name says which:

- `<package>/<molecule>@<major>`, such as `acme-ci/change.publish@2`: a package that lists it under `chernabog.molecules` ([recipe packages](/chernabog/recipes/packages/#molecules)), at that major. The YAML is the only place a major is written. `@chernabog/recipes` ships `implement.attempt`, `change.publish`, `change.check` and `pr.landing`, and its recipes, the organisms in `documents/`, use them: implement over the first three; review, re-review and land over `pr.landing`; address-review, resolve-conflicts and human-initiated, which check and push their change with `change.check`, each in its own session. The CI loop is copied into each organism that has one, over the same atoms, since a park may only sit in an organism.
- `./<molecule>`, such as `./deploy.smoke`: the repo's own `.chernabog/molecules/`. Inside a package's molecule, `./<molecule>` is a molecule of the same package at the same version, as `implement.attempt` uses `./change.publish`.

So a package's molecule and the repo's never share a name, nor two packages'. Two files a flow would use by one name, two of the repo's own, are refused, naming both.

`chernabog recipes compile` compiles the molecules a document reaches, nested ones too, then the document. It writes each molecule's module to `.chernabog/flows/molecules/`, named from the name a flow uses it by (`acme-ci+change.publish@2.ts`, or `deploy.smoke.ts` for the repo's own), which the flow file imports. A problem in a molecule is reported at its line in the molecule's file, a type problem included. A flow is out of date when one of its molecules' modules is. Compiling one document that changes a module several flows share compiles the other documents that import it too, and says why. A module a flow file with no document imports counts as used. A compile of every document, all without problems, removes the modules no flow uses any more, but only files it generated.

### Majors

A molecule's package releases fixes with semver, and a flow names the major it was written against. One flow may use several majors of one molecule, so a team moves its call sites to a new major one at a time. On different branches they coexist; on one path they would take the same step names, which is refused, as any two uses of a block on one path are. A `0` major is everything before `1.0.0`.

The flow's plan records each molecule it reaches, at each major: the version it resolved to, a hash of its contract (its inputs and their types, its outcomes, what each leaves to do, the subjects it suits, what it raises and its step names) and a hash of its body (its steps, and the body hashes of the molecules it uses). The plan's hash covers the flow and those body hashes, so a fix to a molecule is a new plan of exactly the flows that use it, which `chernabog trust` shows before the daemon runs it, and a release that changes no body is the same plan. Chernabog keeps each plan once, by its hash, so a plan it already has goes on naming the version and contract hash of the first release it saw with that body; `.chernabog/bun.lock` says which release a flow compiles from now.

A contract may grow within a major, never break. A new outcome a caller needn't route, an error it no longer raises, a new description, a new optional input or an input that is now optional grows it. A new required input, an input that is now required, an input of another type, an outcome gone or one a caller must now route, a new error, new step names, or something new it leaves to do breaks it, and a change like that is released as a new major.

`chernabog recipes compile` installs each major a flow reaches as an npm alias in `.chernabog/package.json`, `"acme-ci@2": "npm:acme-ci@^2"`, and removes an alias no flow reaches any more, once every document and molecule reads. bun installs and locks them, so `.chernabog/bun.lock` says which version of each major a flow compiles from. With `--check` it changes and installs nothing, and fails when an alias is missing or left over; what an alias not yet installed reaches it can't see, and it says so.

A compile records the contract of each package molecule the flows reach, by name and major, in `.chernabog/flows/molecules/contracts.json`, one line each; commit it with the flows. The next compile holds each major to its recorded contract. A release that breaks it fails the compile, naming the molecule, the two versions and each change:

```
.chernabog/node_modules/acme-ci@2/molecules/change.publish.yaml:4:11: molecule: acme-ci/change.publish@2 changed its contract within major 2, from 2.1.0 to 2.2.0: its step names changed, from local-gate, open-pull-request, push to open-pull-request, push. A change like this is released as major 3
```

A contract that only grew compiles, with a note naming each change, and the record moves to the new version. A molecule's own repo, `./name`, has no record: its contract changes with its callers, in one commit. If you accept a break anyway (the package was never released, say), delete the molecule's line from `contracts.json` and compile again.

`chernabog recipes update` moves each major's alias to the newest release within it, then compiles every document: a fix rewrites the flows that use it, and a contract that grew is noted. A release that brings a problem the documents didn't have before, a break among them, is refused: `.chernabog/package.json` and `bun.lock` go back to where they were, the update names the problems and fails. A problem the documents had already is shown and fails nothing.

A molecule never ends a run, parks, says what an error means or loops: its caller does. A run records a step inside a molecule under its call, `attempt/published/check/gate`. The dashboard draws a step that uses a molecule as one box, in the state the molecule came back in, with a toggle that opens it into a frame of the molecule's steps; a run's page opens it while the run is in it or failed in it, so the step it's at shows.

## Compiling

```sh
chernabog recipes compile              # every document
chernabog recipes compile review       # one
chernabog recipes compile --check      # write nothing; fail if a flow file is out of date
chernabog recipes compile --json       # the same result, for an agent or a script
```

Compile with the `@chernabog/sdk` your repo pins, from `.chernabog/node_modules`. Change the document, not the generated file, and commit both. A document's `flow:` must match its filename, and a flow can have only one document, `.yaml` or `.yml`. With no documents, the command says so and exits 0, including with `--check`.

The flow file also exports the document's **plan**: its steps as data, each with its id (or, for a step without one, such as an `end`, its path in the document), the block or stage it runs, its wiring and its outcome branches, and a hash of all of it, which stays the same however often the document compiles. Chernabog draws a run on its plan. A flow written in TypeScript has none.

A run keeps the plan of the flow it started with, so editing the document never redraws an old run. It records where in the plan each of its steps ran: the step's node, and the round of the `repeat` and the lane of the `forEach` it ran in. It records too each node it entered and left, a block that runs no step of its own included, each outcome branch it took and each `end` it reached, once each, however often a resumed run passes them. `GET /runs/<id>/history` answers them with the plan's hash, and `GET /plans/<hash>` answers the plan. A flow compiled before this records none of it; compile it again to have its runs record it.

A problem is reported at its line in the document, and a document with problems leaves its flow file as it was. Its wires' types are checked only once it has no other problems, so fixing those can show more, and the command says so:

```
.chernabog/documents/implement.yaml:47:29: steps[2].in.worktree: Type 'BranchName' is not assignable to type 'WorktreePath'.
```

Checking each wire's type takes TypeScript, in `.chernabog/node_modules` or the repo's own `node_modules`. Without it, the command still catches unknown blocks, unavailable or missing inputs, unrouted outcomes and loops that can't end, and it tells you the types weren't checked. If TypeScript is installed but can't run the check, for example because it's too old for the generated `tsconfig.json`, that's reported as a problem with the document, and no flow file is written.

The daemon runs the flow file, not the document. `chernabog doctor` runs the same check as `--check` on `.chernabog/` as your default branch has it, and warns about each flow file that isn't what its document compiles to. That happens when someone edits the document without recompiling, or edits the flow file by hand:

```
! demo: .chernabog/flows/review.ts isn't what its flow document compiles to; the daemon runs the flow file
    fix: chernabog recipes compile review, or, if the flow file was edited by hand, move the edit into .chernabog/documents/ and compile it
```

A document with problems gets a warning of its own instead. It's only a warning, so doctor still passes, and a repo with no documents gets none.

## Loops and lanes

`repeat` runs its steps round after round, with explicit `state`, until a step ends the run or [leaves the loop](#leaving-a-loop). `next` goes to the next round, with what changed of the state. Every way through a round must end the run, leave by an `exit` or go on with `next`, and every way to a `next` must wait or change something: a step that may not run, or lanes that may be none, doesn't count. Some round must end or leave the loop, and every way to a `next` must pass a round limit (below). A block that runs steps in a round must take `round` from the loop, and one in a lane must name its lane, since a run resumes by step names. Otherwise the document is refused.

`forEach` runs its steps once per item, as lanes beside each other. Each lane ends for itself. Blocks that run in a lane must be wired to its `lane`, because a run resumes by its step names. `atOnce` says how many lanes run at a time: a number an earlier step gives, such as `howMany.value`, or a whole number, such as `1` to run them one after another, as triage does so each root cause sees the fixes the one before it wrote.

### Waits

A block never parks a document's run where the run would have to be taken up at the block (ADR 25, decision 11). The few that still wait on CI or on a red base branch to turn green wait inside their run, reading again durably, so a restarted process goes on from its last reading, until the wait settles or its time runs out. A wait that runs out ends with what it means, which the document routes: CI still pending after `ciTimeout` is `CiTimedOut`, and a base still red after `mergeHoldTimeout` (or `ciTimeout`) is `MergeRefused`. These are `ci.await`, `ci.waitAndFix` and `pr.land`. The blocks that waited in their run where an organism now parks (`author.waitForCi`, `conflict.waitForCi`, `hybrid.waitForCi`, `ci.waitPreparing`, `merged.awaitCi`, `plan.awaitAnswer`, `pr.awaitReady` and `epic.park`) are gone (#825), and so are the review loop's own gate and push blocks (`author.` and `conflict.localGate` and `push`), which `gate.local` and `branch.push` replace. `hybrid.localGate` and `hybrid.push` stay: the human-initiated organism uses them, since they send a failing gate back to the person's session and say a branch with nothing on it had nothing committed before `open-pr`. The review and re-review organisms land through `pr.landing` instead, whose atoms (`pr.ships`, `pr.waitingOnLayer`, `pr.baseRed`, `pr.merge`) each say what they found and wait for nothing. Each organism parks on `merge-held` itself while the base is red, with `pr.baseSettled` as its `until`, for as long as the team's `mergeHoldTimeout`, or its `ciTimeout` when it sets none, and on `merge-pending` while the pull request's own checks are still running (`pr.merge`'s `pending`), with `ci.settled` as its `until`. Either way, the run that takes it up lands it again from the start, so `pr.ships` and every check of the merge run again. Only the persona that parked takes a park up while its wait lasts, by its login, which the park records. The address-review organism reads CI once a round (`ci.read`) and parks on `awaiting-fix-ci` while it pends, with `ci.settled` as its `until`, as the implement organism does, and the resolve-conflicts organism on `awaiting-conflict-ci`. The plan organism parks on `proposed` for a person's answer, the post-merge organism on `awaiting-merge-ci`, the implement organism on `awaiting-ready` for an adopted draft, and the epic organism on `waiting` between rounds.

A wait that should end the run while it lasts is the organism's own [park](#an-organisms-park), as the implement organism's on CI is.

`if` runs a step only when a boolean output is true. The step's output is then optional, and `first` joins it with what stands in for it. `first: [landed, carried]` is the first of those that ran.

### An organism's park

An organism can park itself, where a block can't take the wait up (ADR 25, decision 11). A `park:` step records its phase on the run's item, with the values it `carry`s, and ends the run there:

```yaml
- id: checks
  use: ci.read
  in: { pr: opened.number }
  on:
    pending:
      steps:
        - park: checks-pending
          until: { use: ci.settled, in: { pr: opened.number } }
          within: 1 day
          carry: [opened.number, round]
          resume: checks
          expired:
            - id: late
              use: pr.handToPerson
              in: { pr: opened.number }
              with: { reason: "CI didn't settle within a day." }
            - end: needs-human
              reason: late
```

- The record names the flow and the park that wrote it. The flow's trigger reads it, holds the item while `until` says it hasn't settled, saying why, and offers it once it has; a record on the phase that another flow, or anything but this park, wrote isn't offered. `until` is an atom whose output says whether the item settled and why it waits, such as `ci.settled`, wired only from what the park carries or the trigger.
- The run that takes it up takes the claim again, as the claiming block says, and starts at `resume`: a step at or before the one that leads to the park in its own sequence, one around it, or its repeat's round, which goes on in the round it carried. The steps before `resume` don't run again; each stands for what was carried of it. A `forEach` can't come before `resume`, since its lanes would all run again. Compile names any step from `resume` on that reads something from before it the park doesn't carry.
- A park carries ids and scalars, lists of them, options of those, and records of those, such as `author.session`'s session, in its record's 4 KB. A worktree is the run's own, and a run that takes the park up makes its own: compile refuses to carry one.
- `within` is a duration, such as `1 day`, from the first park on the phase: a run that parks again on it keeps that time. Or it names a team's duration setting, read as the blocks that declare it read it, fallbacks included, with the duration it stands for when neither the team nor a fallback gives one: `within: { setting: mergeHoldTimeout, default: 1 day }` waits the team's `mergeHoldTimeout`, else its `ciTimeout`, else config.yaml's old `limits.ciTimeout`, which is two hours unless set, the one rule `pr.land`'s hold follows. Compile refuses a setting no block the document uses (its parks' `until`s included) has, or one that isn't a duration. The source reads the setting when it offers the item, and the run that takes it up has the limit it read, in words, which `pr.heldTooLong` puts in its reason. Past it, the trigger offers the item expired, and the run records the park's expired phase (`checks-pending-expired`) before anything else, then runs `expired` at the park, with what was carried. Its steps must end; however they end, no source offers the item again.
- One park records each phase, in its round past the first (`checks-pending-2`). A park's phase is checked as a recorded phase is: its item's kind's, no slip away from one of the SDK's, at most 56 characters, and not the phase another flow's park site records, such as plan's `proposed`, whose source would offer the item as its own. Only an organism parks, never in a molecule, a lane, a repeat within a repeat or a flow a person starts, and only on an issue, a pull request or the changes a review asks for, for now. The record keeps the key of the run's work item, so a re-review's `pr-7-review-2` is offered under its own key from the pull request's record. It also keeps the login of the persona that parked, and while its wait lasts only that persona takes the park up: another is told the item is `parked by` it. Past its `within`, or once that login is none of the repo's `personas`, the item is routed as any other, so a park is never stranded. A park recorded before parks kept the login goes to the persona whose approval is on a held merge's head, when that is one of the repo's personas, or as a parked fix's or an issue's are routed, and is held for a person when nothing says whose it is, past its `within` too. An address-review park whose review has moved on is held until its `within` passes, then offered expired, so a person is told. A park's `until` may read the trigger, which the source reads from the item it offers.
- The chart draws a dashed arrow from the park to `resume`, labelled with the phase, through a `claim again` node when the organism claims, and the steps a run past `within` runs.

### Leaving a loop

`exit: <name>` leaves the innermost `repeat`, with what its optional `with:` gives, each field a reference, as a molecule's `return` does. The repeat's `on:` routes each exit as a block's outcomes are routed, binding its value with `as:`; an exit it doesn't route goes on to the step after the repeat. A route runs after the loop, with the names from before it: nothing a round bound is there but what the exit gives. Its steps run once, so they take no `round`, such as `plan.create`, which makes a plan's issues once a person approves it. The chart draws each exit as an edge out of the loop, labelled with its name. An `exit` outside a `repeat`, or a route for an exit no round takes, is refused.

A `repeat` must be bounded: every way through a round to a `next` passes a round limit, a block whose listing says `limits rounds`, with its round wired to the repeat's `round`. `rounds.within` is the one any loop can use, `with: { most: 5 }`, and fails with `RoundsSpent` once the round passes it; `ci.withinRounds` is CI's, limited by `ciRounds`, and fails with `CiRoundsSpent`, naming the checks still failing. A limit that may not run (under an `if`), or that sits only on a way that leaves the loop, doesn't count.

## Order

Blocks declare the order they need, and the check walks every way through a document, down every branch:

- `runs before`: on a way with both, this block must come first. The local gate, if you use it, runs before the push.
- `needs first`: this block must come after another. A round of an epic needs the epic claimed.
- `leaves to do` and `does`: what a block leaves must be done on any way that finishes `done`. A pull request that opens must be handed off, a draft too, by `issue.handOff` or `pr.readyForPerson`. A way that ends `needs-human` is excused.

In a `repeat`, the check follows each `next` into the round after it, so these rules hold across rounds. What a round leaves to do is carried into the next one: a round that opens a pull request and goes on with `next` still needs a later round to hand it off before it ends `done`. `needs first` holds across the whole run, so a block that needs another is satisfied by an earlier round. `runs before` holds within a round, since each round starts over.

## Phases

A **phase** is how far an item has got between runs: a pull request that's had changes asked for is `changes-asked` until someone asks for a review again. One flow records it and another reads it, in a different document. Review records `changes-asked` when `review.round` asks for changes, and address-review's `review.changesRequested` finds the pull requests in that phase. Phases are kept per kind of item: an issue, a pull request or an epic. Every flow that works on a pull request shares its phases.

The blocks and sources declare them, so `chernabog recipes blocks` lists them:

- `records:` the phases a block may record on its way out, with the outcome it records one on, as in `records: pull-request changes-asked (on changes)`. A block whose wakes find runs parked in it lists what they read after `its wakes read:`.
- `reads:` the phases whose items a source finds. `none` means an item with no record yet, so `review.requested` takes a pull request a person opened too.
- `reconciles:` a phase a source moves an item to from what GitHub says, such as a person's review asking for changes.

A block that is a handoff records its phase itself, so a document can't drop the record by leaving out a step. For a team's own phase, or where a stage of your own does the work of a block that records one, use `progress.advance`. It records the phase you give it on the run's item: the issue on an `issue` or `spec` flow, the pull request on a flow about one, the epic on an `epic` flow.

```yaml
steps:
  - id: watching
    stage: mark-watched # your own step, in place of merged.markWatched
    in: { pr: trigger.pr }
    failure: { Skip: skip, StepFailed: person }
  - id: watched
    use: progress.advance
    with: { phase: watched }
```

A phase is lower-case words joined by hyphens. One that's a slip away from one of the SDK's is refused with the nearest, as `wached is a pull-request phase so close to one of the SDK's that it reads as a slip: did you mean watched?`. Your own phases need names of their own.

The review loop's blocks record their phases as they run (the issue's and pull request's phases of `implement`, `review`, `re-review`, `address-review` and `resolve-conflicts`, and `progress.advance`'s), and its sources (`review.requested`, `review.requestedAgain`, `review.changesRequested`) find their work by them, so a stray label or review count doesn't move it. A source that finds the record and GitHub disagreeing holds the item, and `chernabog status` says why. [Run progress](/chernabog/operate/progress/#the-review-loops-phases) has where each phase is recorded and read, and what happens to a pull request from before phases. `epic`'s blocks record the epic's (`epic.recordWaiting` records `waiting`, with what the run keeps between rounds, which the epic organism's park joins, and `epic.finished` records `finished`), and its park offers the epic again by that record, once a layer changed since, a task's CI settled or a day passed. The other recipes' blocks (`post-merge`'s and `plan`'s) don't record theirs yet, and their sources still decide by what GitHub says: what they declare is what the check below goes by.

### The check across flows

No one document's check can see that a source reads a phase nothing records, so `chernabog recipes compile` checks every flow against the others, with or without `--check`, whichever documents you name. It warns about two gaps:

- A phase is read, but no flow records it, so the flow that reads it never finds its work. This is what deleting the wrong step does, or putting a stage of your own where a recording block was without a `progress.advance` after it.
- A phase is recorded, but no flow reads it, though a source the SDK has would. This usually means the flow that picks the item up isn't there, such as a review flow with no address-review.

```
warning: pr.mergedRecently in post-merge reads the pull-request phase watched, but no flow records it: merged.markWatched records it
```

A phase that no source reads, such as an issue's `handed-off` or a pull request's `draft`, is there for status, so recording it without reading it is fine. A read for a source that also takes items with no record, such as `review.requested`, needs nothing recorded.

A flow written in TypeScript declares nothing, and nor does a document that can't be read. When the repo has one, the check can't tell whether it fills a gap, so each gap is a `note:` that names those flows rather than a `warning:`. Neither fails the command, and an SDK from before phases says nothing of them.

## The GitHub events that wake a flow

Each source names the GitHub events that can change what it finds, and each block whose wakes find parked runs names the events that settle the wait. `chernabog recipes blocks` lists them after `wakes on:` and `its wakes wake on:`. They are for running flows in GitHub Actions (#455): the workflow's `on:` block is built from them, so an event runs the plan job instead of waiting for the schedule.

```
review.changesRequested: …
  wakes on: pull_request_review submitted, for the pull-request at pull_request.number, by an owner, member or collaborator (review.author_association), not by its own persona
```

Each one says:

- the event and its activity types, such as `issues: labeled` or `workflow_run: completed`;
- where its payload names the work item, so the plan job looks at that one item rather than the whole repo. A pull request closing can move the base under every open one, so `pr.conflicting` wakes for every item. So does `epic.queued` on what moves an epic's layers (a task closed or relabelled, a push to, review of or merge of a layer's pull request), since none of those names the epic;
- its guards, on unless it opts out: whoever caused it must be the repo's owner, a member or a collaborator, where the payload says (an event only someone with triage or write access can cause, such as a label, needs no check), and it mustn't be the flow's own persona, so a flow doesn't wake itself. A merge and a finished CI run count even when the persona caused them.

A document's flow carries its sources' and blocks' events. A flow written in TypeScript declares its own with the SDK's same values, as the recipes do:

```ts
export default Events.declare(flow, {
  events: [Events.reviewSubmitted],
  readsPhases: true,
});
```

Phase advances aren't declared: a phase event wakes every flow whose sources read phases. Nothing can declare `check_suite`, since GitHub starts no workflow for a check suite Actions created, so waiting on CI is `workflow_run: completed`, filtered to the repo's CI workflows and never to chernabog's own. Nor can anything declare `pull_request_target`.

## What the blocks can't do yet

Work no block covers can run as [your own step](#your-own-steps).

## What the checks don't catch

The checks make sure a flow is wired and ordered correctly, not that it does what your team wants. Removing the local gate or CI is allowed, because those are a team's choices. So is a branch that does nothing useful. For example, a review's `approve` that never lands still passes. [Rehearse](/chernabog/flows/rehearsing/) a flow before you rely on it.
