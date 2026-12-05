// An organism that parks while its pull request's CI pends (ADR 25,
// decision 11), for the tests of parks: a run reads CI once, and on pending
// records checks-pending and ends; the source offers the issue again once CI
// settles, and a new run starts at the reading, with what was carried.

export const PARKING_DOCUMENT = `
flow: implement
subject: issue
trigger:
  - use: issues.queued
    with: { labels: [eligible, ship] }
failureContext:
  pr: [opened.number]
failure:
  NeedsHuman: person
  NotFound: skip
  NothingCommitted: person
  PersonTold: told
  PushRejected: person
  Skip: skip
  StepFailed: person
steps:
  - id: claim
    use: issue.claim
    in: { issue: trigger.issue, queued: trigger.queued }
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
    repeat:
      state: {}
      steps:
        - id: checks
          use: ci.read
          in: { pr: opened.number, round: round }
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
            clear:
              steps:
                - exit: clear
            red:
              steps:
                - exit: red
    on:
      clear:
        steps:
          - id: ready
            use: pr.readyForPerson
            in: { pr: opened.number }
            with: { message: "CI is green: merge it." }
          - end: done
            summary: ready
      red:
        steps:
          - id: handed
            use: pr.handToPerson
            in: { pr: opened.number }
            with: { reason: "CI is red." }
          - end: needs-human
            reason: handed
`;
