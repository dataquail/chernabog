// Flow documents as a repo would write them, compiled as a repo would compile
// them: to a flow file on disk, which `tsc` checks and the engine loads.

import { Compose, type Flow } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import ts from "typescript";
import YAML from "yaml";

export const IMPLEMENT_DOCUMENT = `
flow: implement
subject: issue
gate: usage
concurrency: 1
trigger:
  - use: issues.queued
    with: { labels: [eligible, ship] }
failureContext:
  pr: [adopted.number, opened.number]
failure:
  CiTimedOut: person
  NeedsHuman: person
  NotFound: skip
  NothingCommitted: person
  PersonTold: told
  PullRequestClosed: person
  PushRejected: person
  Skip: skip
  StepFailed: person
steps:
  - id: claim
    use: issue.claim
    in: { issue: trigger.issue, queued: trigger.queued }
    with: { adopt: true }
    on:
      adopted:
        as: adopted
        steps:
          - id: ready
            use: pr.readDraft
            in: { adopted: adopted }
            on:
              draft:
                steps:
                  - park: awaiting-ready
                    until: { use: pr.markedReady, in: { pr: adopted.number } }
                    within: 14 days
                    carry: [adopted, claim.branch, claim.base]
                    resume: ready
                    expired:
                      - id: stillDraft
                        use: pr.stillDraft
                        in: { issue: trigger.issue, pr: adopted.number }
                      - end: needs-human
                        reason: stillDraft
          - id: adoptedCi
            repeat:
              state: {}
              steps:
                - id: adoptedChecks
                  use: ci.read
                  in: { pr: adopted.number, round: round }
                  on:
                    clear:
                      steps:
                        - exit: clear
                    pending:
                      steps:
                        - park: awaiting-adopted-ci
                          until: { use: ci.settled, in: { pr: adopted.number } }
                          within: 2 hours
                          carry: [round, adopted.number, claim.branch, claim.base]
                          resume: adoptedChecks
                          expired:
                            - id: adoptedLate
                              use: pr.handToPerson
                              in: { pr: adopted.number }
                              with: { reason: "CI didn't settle within 2 hours." }
                            - end: needs-human
                              reason: adoptedLate
                    red:
                      as: adoptedFailing
                      steps:
                        - id: adoptedLimit
                          use: ci.withinRounds
                          in: { round: round, failedChecks: adoptedFailing }
                          failure: { CiRoundsSpent: person }
                        - id: adoptedTree
                          use: worktree.prepare
                          in: { branch: claim.branch, base: claim.base, round: round }
                        - id: adoptedFixed
                          use: ci.fix
                          in:
                            pr: adopted.number
                            round: round
                            failedChecks: adoptedFailing
                            worktree: adoptedTree
                            branch: claim.branch
                            base: claim.base
                        - next: {}
            on:
              clear:
                steps:
                  - id: adoptedRead
                    use: pr.read
                    in: { pr: adopted.number }
                  - id: handedOver
                    use: issue.handOffAdopted
                    in: { issue: trigger.issue, adopted: adoptedRead, branch: claim.branch }
                  - end: done
                    summary: handedOver
  - id: worktree
    use: worktree.prepare
    in: { branch: claim.branch, base: claim.base }
    failure: { NeedsHuman: told }
  - id: agent
    use: agent.implement
    in: { issue: trigger.issue, worktree: worktree, base: claim.base }
    failure: { NeedsHuman: told }
    on:
      needs-clarification:
        as: questions
        steps:
          - id: asked
            use: issue.askClarification
            failure: { NeedsHuman: told }
            in: { issue: trigger.issue, outcome: questions, queued: trigger.queued }
          - end: needs-human
            reason: asked
  - id: gate
    use: gate.local
    in: { worktree: worktree }
  - id: push
    use: branch.push
    in: { worktree: worktree, branch: claim.branch, base: claim.base, committed: agent.committed }
  - id: opened
    use: pr.open
    in:
      issue: trigger.issue
      outcome: agent.outcome
      queued: trigger.queued
      base: claim.base
      pushed: push.pushed
  - id: ci
    use: ci.waitAndFix
    in:
      pr: opened
      worktree: worktree
      branch: claim.branch
      base: claim.base
  - id: done
    use: issue.handOff
    in: { issue: trigger.issue, pr: ci.pr, summary: agent.outcome.summary }
  - end: done
    summary: done
`;

// The implement document, with its pull request opened as a draft: no
// recipe does this, so its run is checked against the implement recipe's
// for what a draft changes, and only that.
const OPENS = `
      base: claim.base
      pushed: push.pushed
  - id: ci`;

export const DRAFT_DOCUMENT = IMPLEMENT_DOCUMENT.replace(
  OPENS,
  OPENS.replace("pushed: push.pushed", "pushed: push.pushed\n    with: { draft: true }"),
);

export const REVIEW_DOCUMENT = `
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
`;

// A review that never merges: an approved pull request goes to a person to
// merge, as the run's success, and one that needs changes ends as the review
// recipe's does. No recipe does this, so its run is checked against the review
// recipe's for what the hand-over changes, and only that.
export const READY_MESSAGE = "Approved: this is ready for a person to merge.";

export const READY_DOCUMENT = `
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
        steps:
          - id: ready
            use: pr.readyForPerson
            in: { pr: trigger.pr }
            with: { message: "${READY_MESSAGE}" }
          - end: done
            summary: ready
      changes:
        steps:
          - end: done
            summary: review.changesAsked
`;

// The implement document, with its pull request given to a person to take
// on rather than handed off for review: pr.readyForPerson is a hand-off too.
export const IMPLEMENT_READY_DOCUMENT = IMPLEMENT_DOCUMENT.replace(
  `  - id: done
    use: issue.handOff
    in: { issue: trigger.issue, pr: ci.pr, summary: agent.outcome.summary }`,
  `  - id: done
    use: pr.readyForPerson
    in: { pr: ci.pr.number }
    with: { message: "Opened: a person takes it from here." }`,
);

export const RE_REVIEW_DOCUMENT = `
flow: re-review
subject: pull-request
concurrency: 1
trigger:
  - use: review.requestedAgain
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
  - id: earlier
    use: review.latestOwn
    in: { pr: trigger.pr }
    on:
      none:
        steps:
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
      found:
        as: own
        steps:
          - id: rounds
            use: review.roundsLeft
            in: { review: own }
            on:
              exhausted:
                as: why
                steps:
                  - id: capped
                    use: pr.handToPerson
                    in: { pr: trigger.pr, reason: why }
                  - end: needs-human
                    reason: capped
          - id: recheck
            use: review.recheck
            in: { pr: trigger.pr, review: own }
            on:
              approve:
                as: approval
                steps:
                  - id: landed
                    use: pr.land
                    in: { pr: trigger.pr, approved: approval.approved }
                    with: { method: squash }
                  - end: done
                    summary: landed
              changes:
                as: open
                steps:
                  - id: handed
                    use: pr.handToPerson
                    in: { pr: trigger.pr, reason: open.reason }
                  - end: needs-human
                    reason: handed
`;

export const ADDRESS_REVIEW_DOCUMENT = `
flow: address-review
subject: changes-asked
gate: usage
concurrency: 1
trigger:
  - use: review.changesRequested
failure:
  NeedsHuman: person
  NotFound: skip
  NothingCommitted: person
  PersonTold: told
  PullRequestClosed: skip
  PushRejected: person
  Skip: skip
  StepFailed: person
steps:
  - id: spec
    use: pr.specGuard
    failure: { StepFailed: fail }
    in: { pr: trigger.pr }
  - id: asked
    use: review.changesAsked
    in: { pr: trigger.pr, reviewer: trigger.reviewer, reviewedSha: trigger.reviewedSha }
  - id: author
    use: author.session
    in: { pr: trigger.pr }
  - id: worktree
    use: author.worktree
    in: { branch: trigger.branch }
  - id: considered
    use: author.consider
    in: { pr: trigger.pr, review: asked, session: author }
    on:
      decline:
        as: dispute
        steps:
          - id: replied
            use: author.dispute
            in: { pr: trigger.pr, review: asked, dispute: dispute }
          - id: disputed
            use: pr.handToPerson
            failure: { StepFailed: fail }
            in: { pr: trigger.pr, reason: replied }
          - end: needs-human
            reason: disputed
  - id: addressed
    use: author.address
    in: { pr: trigger.pr, review: asked, session: author }
    on:
      needs-clarification:
        as: questions
        steps:
          - id: asking
            use: pr.handToPerson
            failure: { StepFailed: fail }
            in: { pr: trigger.pr, reason: questions.reason }
          - end: needs-human
            reason: asking
  - id: changed
    use: author.checkChanged
    in: { pr: trigger.pr, review: asked, reviewedSha: trigger.reviewedSha, worktree: worktree }
  - id: scope
    use: review.scope
    in: { review: asked }
  - id: gate
    use: gate.local
    in: { worktree: worktree, session: author, scope: scope, pr: trigger.pr }
  - id: pushed
    use: branch.push
    in:
      worktree: worktree
      branch: trigger.branch
      base: trigger.base
      committed: addressed.committed
      session: author
      scope: scope
  - id: said
    use: review.sayAddressed
    in: { pr: trigger.pr, round: asked.round, summary: addressed.summary, pushed: pushed.pushed }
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
`;

export const RESOLVE_CONFLICTS_DOCUMENT = `
flow: resolve-conflicts
subject: conflict
gate: usage
concurrency: 1
trigger:
  - use: pr.conflicting
failure:
  NeedsHuman: person
  NothingCommitted: person
  PullRequestClosed: skip
  PushRejected: person
  Skip: skip
  StepFailed: person
steps:
  - id: worktree
    use: author.worktree
    in: { branch: trigger.branch }
  - id: resolved
    use: conflict.resolve
    in: { pr: trigger.pr, branch: trigger.branch, base: trigger.base, worktree: worktree }
    on:
      needs-human:
        as: stuck
        steps:
          - id: handed
            use: pr.handToPerson
            failure: { StepFailed: fail }
            in: { pr: trigger.pr, reason: stuck.reason }
          - end: needs-human
            reason: handed
  - id: scope
    use: conflict.scope
  - id: gate
    use: gate.local
    in: { worktree: worktree, session: resolved.session, scope: scope, pr: trigger.pr }
  - id: pushed
    use: branch.push
    in:
      worktree: worktree
      branch: trigger.branch
      base: trigger.checkedAgainst
      committed: resolved.committed
      session: resolved.session
      scope: scope
  - id: said
    use: conflict.report
    in: { pr: trigger.pr, base: trigger.base, summary: resolved.summary, pushed: pushed.pushed }
  - id: over
    use: conflict.reviewPhase
    in: { pr: trigger.pr }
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
                - park: awaiting-conflict-ci
                  until: { use: ci.settled, in: { pr: trigger.pr } }
                  within: { setting: ciTimeout, default: 2 hours }
                  carry: [round, resolved.session, scope, over, pushed.pushed]
                  resume: checks
                  expired:
                    - id: late
                      use: pr.handToPerson
                      in: { pr: trigger.pr }
                      with: { reason: "CI on the merge didn't settle within the team's ciTimeout." }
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
                  in: { branch: trigger.branch, base: trigger.checkedAgainst, round: round }
                - id: fixed
                  use: ci.fix
                  in:
                    pr: trigger.pr
                    round: round
                    failedChecks: failing
                    worktree: tree
                    branch: trigger.branch
                    base: trigger.checkedAgainst
                    session: resolved.session
                    scope: scope
                - next: {}
    on:
      clear:
        steps:
          - id: restored
            use: conflict.restoreReview
            in: { pr: trigger.pr, over: over }
          - id: again
            use: conflict.askApproverAgain
            in: { pr: trigger.pr, base: trigger.base, pushed: pushed.pushed }
          - end: done
            summary: again
`;

export const POST_MERGE_DOCUMENT = `
flow: post-merge
subject: merged
concurrency: 4
trigger:
  - use: pr.mergedRecently
failure: { NeedsHuman: told, Skip: skip, StepFailed: fail }
steps:
  - id: watching
    use: merged.markWatched
    in: { pr: trigger.pr, sha: trigger.sha, base: trigger.base }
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
`;

// Started by a person, with chernabog start <issue>, rather than found by a
// trigger. Until the session with the person ends, a failure fails the run or
// stops it as it is, as the recipe's does; after it, one goes to a person.
export const HUMAN_INITIATED_DOCUMENT = `
# The human-initiated organism (ADR 25): what a team tunes. The hybrid path:
# \`chernabog start <issue>\` hands an issue over, and a person plans and
# implements it with the agent in a session in front of them. \`chernabog
# open-pr\`, run from that session, ends it; then the local gate checks the
# change and a push sends it, in the person's session, so a gate fix goes
# back to them and the change may touch humanOnlyPaths.
# It opens the pull request (labelled hybrid), waits for CI, sending red back
# to the person's session for a few rounds, and asks a reviewer from the
# pool. review, address-review and re-review take it from there, and a
# person merges.
#
# A person starts each run, so nothing would take a park up: the run waits
# for CI in itself, each round as long as the team's ciTimeout, but all its
# rounds together never past an hour from the pull request's opening
# (ci.deadline), well inside a spoke's phase bound, and then goes to a
# person. It has no trigger, so nothing starts it on a schedule. It is a
# recipe: a repo copies it into .chernabog/documents/ and compiles it.
flow: human-initiated
subject: issue
start: true
failureContext:
  pr: [opened.number]
# What each error the steps raise means for this flow (ADR 25, decision 2):
# anything that stops it goes to a person, unless the issue is gone.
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
  # A run that can't claim the issue, or that the person's session ends
  # before open-pr, tells them so and lets the claim go: chernabog start on
  # the issue again picks the session back up.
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
  # The local gate, in the person's session, then the push, which tells a
  # person a branch with nothing committed before open-pr in those words.
  - id: gate
    use: hybrid.localGate
    in: { issue: trigger.issue, worktree: worktree }
  - id: checked
    use: hybrid.push
    in:
      worktree: worktree
      branch: claim.branch
      base: claim.base
      committed: worked.committed
  - id: opened
    use: hybrid.openPullRequest
    in:
      issue: trigger.issue
      finished: worked.finished
      base: claim.base
      pushed: checked.pushed
  # The time its rounds of CI stop waiting, together.
  - id: ciDue
    use: ci.deadline
  # Each round waits for CI in the run, until ciDue at the latest; red goes
  # back to the person's session, in a worktree made again for the fix,
  # until red has had every round the settings allow, which goes to a person.
  - id: ci
    repeat:
      state: {}
      steps:
        - id: checks
          use: ci.await
          in: { pr: opened.number, round: round, until: ciDue.at }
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
`;

// Drafts a plan, checks it and posts it, and parks until a person answers:
// approved, the spec becomes an epic of sub-issues; changes asked, the next
// round drafts it again, up to five rounds. The checks and their fixes are
// plan.draft's own, and what runs on the way out of the run (creating the
// issues, the epic, the checkout's removal, the questions) runs after the
// repeat's exits, so it carries no round.
export const PLAN_DOCUMENT = `
flow: plan
subject: spec
gate: usage
concurrency: 1
trigger:
  - use: plan.queued
failure: { NeedsHuman: person, NotFound: skip, PersonTold: told, Skip: skip, StepFailed: person }
steps:
  - id: claim
    use: issue.claim
    in: { issue: trigger.issue, queued: trigger.queued }
    failure: { StepFailed: fail }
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
                  carry: [round]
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
            failure: { NeedsHuman: told, StepFailed: fail }
            in: { issue: trigger.issue }
          - id: posted
            use: plan.askClarification
            failure: { NeedsHuman: told, StepFailed: fail }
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
            failure: { NeedsHuman: told, StepFailed: fail }
            in: { issue: trigger.issue }
          - end: done
            summary: epic
`;

export const EPIC_DOCUMENT = `
flow: epic
subject: epic
gate: usage
concurrency: 1
trigger:
  - use: epic.queued
failure:
  CiTimedOut: person
  NeedsHuman: told
  NotFound: skip
  NothingCommitted: person
  PersonTold: told
  PullRequestClosed: person
  PushRejected: person
  Skip: skip
  StepFailed: fail
steps:
  - id: claimed
    use: epic.claim
    in: { epic: trigger.epic }
  - id: ships
    use: epic.ships
  - id: howMany
    use: epic.atOnce
  - id: rounds
    failure: { RoundsSpent: person }
    repeat:
      state: { tasks: epic.tasks, stack: stack.upkeep }
      steps:
        - id: limit
          use: rounds.within
          in: { round: round }
          with: { most: 200 }
        - id: progress
          use: epic.progress
          in: { epic: trigger.epic, round: round }
        - id: status
          use: epic.postStatus
          in: { epic: trigger.epic, round: round, progress: progress }
        - id: noted
          use: epic.noteWaits
          in: { progress: progress, tasks: state.tasks }
        - id: closed
          use: epic.finished
          in: { epic: trigger.epic, round: round, progress: progress }
          on:
            finished:
              as: summary
              steps:
                - end: done
                  summary: summary
        - id: carried
          use: stack.carryUp
          in: { epic: trigger.epic, round: round, progress: progress, stack: state.stack }
          on:
            moved:
              as: moved
              steps:
                - next: { tasks: noted.tasks, stack: moved }
        - id: landed
          use: stack.land
          if: ships.value
          in: { round: round, progress: progress, stack: carried.stack }
          on:
            moved:
              as: moved
              steps:
                - next: { tasks: noted.tasks, stack: moved }
        - id: latest
          first: [landed, carried]
        - id: settled
          use: epic.settleCi
          in: { epic: trigger.epic, round: round, tasks: noted.tasks, atOnce: howMany.value }
          on:
            moved:
              as: tookUp
              steps:
                - next: { tasks: tookUp, stack: latest.stack }
        - id: ready
          use: epic.startable
          in: { progress: progress, tasks: settled.tasks }
          on:
            none:
              as: waiting
              steps:
                - id: kept
                  use: epic.recordWaiting
                  in:
                    {
                      round: round,
                      epic: trigger.epic,
                      progress: progress,
                      tasks: waiting,
                      stack: latest.stack,
                    }
                - park: waiting
                  until: { use: epic.waitSettled, in: { epic: trigger.epic } }
                  within: { setting: waitWithin, default: 30 days }
                  carry: [ships.value, howMany.value]
                  resume: rounds
                  expired:
                    - id: tooLong
                      use: epic.waitedTooLong
                      in: { epic: trigger.epic }
                    - end: needs-human
                      reason: tooLong
        - id: started
          forEach: ready.starts
          as: task
          scope: epic.task
          atOnce: howMany.value
          failureContext:
            pr: [published.pr.number]
          steps:
            - id: claim
              use: issue.claim
              failure: { StepFailed: person }
              in: { issue: task.issue, base: task.base, lane: task.lane }
            - id: worktree
              use: worktree.prepare
              in: { branch: claim.branch, base: claim.base, lane: task.lane }
              failure: { StepFailed: person }
            - id: agent
              use: agent.implement
              in: { issue: task.issue, worktree: worktree, base: claim.base, lane: task.lane }
              failure: { StepFailed: person }
              on:
                needs-clarification:
                  as: questions
                  steps:
                    - id: asked
                      use: issue.askClarification
                      failure: { StepFailed: person }
                      in: { issue: task.issue, outcome: questions, lane: task.lane }
                    - id: released
                      use: issue.releaseClaim
                      failure: { NeedsHuman: person, StepFailed: person }
                      in: { issue: task.issue, lane: task.lane }
                    - end: done
            - id: gate
              use: gate.local
              failure: { NeedsHuman: person, StepFailed: person }
              in: { worktree: worktree, lane: task.lane }
            - id: published
              use: stack.publish
              failure: { NeedsHuman: person, StepFailed: person }
              in:
                issue: task.issue
                epic: trigger.epic
                worktree: worktree
                branch: claim.branch
                base: claim.base
                outcome: agent.outcome
                ship: ships.value
                lane: task.lane
                committed: agent.committed
            - id: ci
              use: ci.waitAndFix
              failure: { NeedsHuman: person, StepFailed: person }
              in:
                pr: published.pr
                worktree: worktree
                branch: claim.branch
                base: published.base
                lane: task.lane
            - id: done
              use: issue.handOff
              failure: { NeedsHuman: person, StepFailed: person }
              in:
                {
                  issue: task.issue,
                  pr: published.pr,
                  summary: agent.outcome.summary,
                  lane: task.lane,
                }
        - id: recorded
          use: epic.recordEndings
          in: { tasks: ready.started, endings: started }
        - next: { tasks: recorded.tasks, stack: latest.stack }
`;

// A repo's own steps, in .chernabog/stages/ by file name: two Effect stages,
// typed, and a shell stage, which isn't.
export const STAGES = {
  "which-pr.ts": `import { defineStage } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Output = Schema.Struct({ pr: Schema.Number.pipe(Schema.brand("PullRequestNumber")) });

export default defineStage({
  name: "which-pr",
  input: Schema.Struct({ pr: Schema.Number, note: Schema.optionalKey(Schema.String) }),
  output: Output,
  run: (input) => Effect.succeed(Schema.decodeSync(Output)({ pr: input.pr })),
});
`,
  "count-words.ts": `import { defineStage } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export default defineStage({
  name: "count-words",
  input: Schema.Struct({ text: Schema.String }),
  output: Schema.Struct({ words: Schema.Number, long: Schema.Boolean }),
  run: (input) => {
    const words = input.text.split(" ").length;

    return Effect.succeed({ words, long: words > 100 });
  },
});
`,
  notify: "#!/bin/sh\necho '{}'\n",
};

export const STAGE_FILES = Object.keys(STAGES);

// The review document with a stage of the repo's own in front, which names the
// pull request the review and the merge then take.
export const REVIEW_WITH_STAGE_DOCUMENT = `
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
  - id: which
    stage: which-pr
    in: { pr: trigger.pr }
    failure: { Skip: skip, StepFailed: fail }
  - id: spec
    use: pr.specGuard
    in: { pr: which.pr }
  - id: review
    use: review.round
    in: { pr: which.pr }
    with: { round: 1, role: reviewer }
    on:
      approve:
        as: verdict
        steps:
          - id: land
            use: pr.land
            in: { pr: which.pr, approved: verdict.approved }
            with: { method: squash }
          - end: done
            summary: land
      changes:
        steps:
          - end: done
            summary: review.changesAsked
`;

export const documentOf = (source: string) =>
  Result.getOrThrow(Compose.read(Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source))));

// A generated flow's file, under node_modules, so it resolves the SDK and effect
// as a repo's does and nothing that checks the source tree sees it, in flows/
// beside the stages, as a repo's .chernabog/ has them. It goes when the
// test's scope does.
const writeFlow = (source: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cache = yield* path.fromFileUrl(new URL("../node_modules/.cache", import.meta.url));
    yield* fs.makeDirectory(cache, { recursive: true });
    const directory = yield* fs.makeTempDirectoryScoped({ directory: cache, prefix: "compose-" });
    yield* fs.makeDirectory(path.join(directory, "flows"));
    yield* fs.makeDirectory(path.join(directory, "stages"));
    const file = path.join(directory, "flows", "flow.ts");
    yield* fs.writeFileString(file, source);

    for (const [name, stage] of Object.entries(STAGES)) {
      yield* fs.writeFileString(path.join(directory, "stages", name), stage);
    }

    return file;
  });

export const generated = (document: Compose.FlowDocument) =>
  Result.getOrThrow(Compose.generate(document, "@chernabog/sdk", STAGE_FILES));

// A flow file's source as the engine would load it.
export const loadSource = (source: string) =>
  Effect.gen(function* () {
    const file = yield* writeFlow(source);

    const module = yield* Effect.promise((): Promise<{ readonly default: Flow }> => import(file));

    return module.default;
  });

// A flow file's module as the engine would import it: its default and the plan beside it.
export const loadModule = (source: string) =>
  Effect.gen(function* () {
    const file = yield* writeFlow(source);

    return yield* Effect.promise(
      (): Promise<{ readonly default: Flow; readonly plan: Compose.FlowPlan }> => import(file),
    );
  });

// A document as the engine would load it.
export const loadFlow = (document: Compose.FlowDocument) => loadSource(generated(document));

const options = Effect.gen(function* () {
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("..", import.meta.url));

  return ts.parseJsonConfigFileContent(
    ts.readConfigFile(path.join(root, "tsconfig.json"), (file) => ts.sys.readFile(file)).config,
    ts.sys,
    root,
  ).options;
});

// The flow files' sources a file's tests will type-check, not checked yet,
// and what tsc said of each source checked.
const pending = new Set<string>();
const checked = new Map<string, ReadonlyArray<string>>();

// Declares, as a test file is collected, the documents its tests will ask
// compileErrors about. The first ask type-checks them all in one program: a
// program's checker works out the SDK's and effect's types once for every
// file in it, where a program for each file works them out each time, about
// a second and a half. Each file is a module in a directory of its own, so
// what tsc says of one is what it says of it alone. A document not declared
// is checked alone, the same, only slower.
export const willCompile = (...documents: ReadonlyArray<Compose.FlowDocument>) => {
  for (const document of documents) {
    // A document that doesn't generate fails its own test, when it asks.
    for (const source of Option.toArray(
      Result.getSuccess(Compose.generate(document, "@chernabog/sdk", STAGE_FILES)),
    )) {
      if (!checked.has(source)) {
        pending.add(source);
      }
    }
  }
};

// What tsc says of each flow file: its own diagnostics, none of another file's.
const typeCheck = (sources: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const files: Array<readonly [string, string]> = [];

      for (const source of sources) {
        files.push([source, yield* writeFlow(source)]);
      }

      const program = ts.createProgram(
        files.map(([, file]) => file),
        { ...(yield* options), noEmit: true },
      );

      for (const [source, file] of files) {
        // A file the program lost would say nothing, and pass as compiling.
        const sourceFile = Option.fromUndefinedOr(program.getSourceFile(file));

        if (Option.isNone(sourceFile)) {
          return yield* Effect.die(`tsc: ${file} isn't in the program`);
        }

        checked.set(
          source,
          ts
            .getPreEmitDiagnostics(program, sourceFile.value)
            .filter((diagnostic) => diagnostic.file?.fileName === file)
            .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")),
        );
        pending.delete(source);
      }
    }),
  );

// What `tsc` says of the document's flow file: nothing when it compiles.
export const compileErrors = (document: Compose.FlowDocument) =>
  Effect.gen(function* () {
    const source = generated(document);

    if (!checked.has(source)) {
      // The rest of the file's documents with it, when it's one of them.
      yield* typeCheck(
        Option.match(
          Option.liftPredicate(source, (one) => pending.has(one)),
          {
            onNone: () => [source],
            onSome: () => [...pending],
          },
        ),
      );
    }

    return checked.get(source) ?? [];
  });
