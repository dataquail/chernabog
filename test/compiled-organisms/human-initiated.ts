// Generated from the flow document human-initiated; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { assemble, catalogue, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;

export const plan = documentPlan();

export default assemble({
  subject: "issue",
  start: true,
  // steps
  blocks: ["hybrid.claim","worktree.prepare","hybrid.workWithPerson","hybrid.session","hybrid.localGate","hybrid.push","hybrid.openPullRequest","ci.deadline","ci.await","ci.withinRounds","ci.fix","hybrid.handOff"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["issue"].read(item);

      return yield* subjects["issue"].scope(trigger, { claims: true }, (failureContext) =>
        Effect.gen(function* () {
          // steps[0]
          const claim = yield* settle("hybrid.claim", catalogue["hybrid.claim"].run({ "issue": trigger.issue }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("claim", Option.none()));
          // steps[1]
          const worktree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": claim.branch, "base": claim.base }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("worktree", Option.none()));
          // steps[2]
          const worked = yield* settle("hybrid.workWithPerson", catalogue["hybrid.workWithPerson"].run({ "issue": trigger.issue, "worktree": worktree, "base": claim.base }), {"NeedsHuman":"told","NotFound":"skip","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("worked", Option.none()));
          // steps[3]
          const session = yield* settle("hybrid.session", catalogue["hybrid.session"].run({ "issue": trigger.issue }), {}).pipe(PlanNodes.at("session", Option.none()));
          // steps[4]
          const gate = yield* settle("hybrid.localGate", catalogue["hybrid.localGate"].run({ "issue": trigger.issue, "worktree": worktree }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("gate", Option.none()));
          // steps[5]
          const checked = yield* settle("hybrid.push", catalogue["hybrid.push"].run({ "worktree": worktree, "branch": claim.branch, "base": claim.base, "committed": worked.committed }), {"NeedsHuman":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("checked", Option.none()));
          // steps[6]
          const opened = yield* settle("hybrid.openPullRequest", catalogue["hybrid.openPullRequest"].run({ "issue": trigger.issue, "finished": worked.finished, "base": claim.base, "pushed": checked.pushed }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("opened", Option.none()));
          failureContext.pr = Option.some(opened.number);
          // steps[7]
          const ciDue = yield* settle("ci.deadline", catalogue["ci.deadline"].run({  }), {"StepFailed":"person"}).pipe(PlanNodes.at("ciDue", Option.none()));
          // steps[8]
          const ci = yield* Effect.gen(function* () {
            let state = {  };
            for (let round = 1; ; round++) {
              // steps[8].repeat.steps[0]
              const checks = yield* settle("ci.await", catalogue["ci.await"].run({ "pr": opened.number, "round": round, "until": ciDue.at }), {"CiTimedOut":"person","NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("checks", Option.some(round)));
              const checks_clear = catalogue["ci.await"].outcomes["clear"](checks);
              if (Option.isSome(checks_clear)) {
                yield* PlanNodes.branched("checks", Option.some(round), "clear");
                // steps[8].repeat.steps[0].on.clear.steps[0]
                return { $exit: "clear" as const, value: {  } };
              }
              const checks_red = catalogue["ci.await"].outcomes["red"](checks);
              if (Option.isSome(checks_red)) {
                yield* PlanNodes.branched("checks", Option.some(round), "red");
                const failing = checks_red.value;
                // steps[8].repeat.steps[0].on.red.steps[0]
                const limit = yield* settle("ci.withinRounds", catalogue["ci.withinRounds"].run({ "round": round, "failedChecks": failing }), {"CiRoundsSpent":"person"}).pipe(PlanNodes.at("limit", Option.some(round)));
                // steps[8].repeat.steps[0].on.red.steps[1]
                const tree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": claim.branch, "base": claim.base, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("tree", Option.some(round)));
                // steps[8].repeat.steps[0].on.red.steps[2]
                const fixed = yield* settle("ci.fix", catalogue["ci.fix"].run({ "pr": opened.number, "round": round, "failedChecks": failing, "worktree": tree, "branch": claim.branch, "base": claim.base, "session": session }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("fixed", Option.some(round)));
                // steps[8].repeat.steps[0].on.red.steps[3]
                state = { ...state,  };
                continue;
              }
            }
          });
          yield* PlanNodes.branched("ci", Option.none(), ci.$exit);
          if (ci.$exit === "clear") {
            // steps[8].on.clear.steps[0]
            const handed = yield* settle("hybrid.handOff", catalogue["hybrid.handOff"].run({ "issue": trigger.issue, "pr": opened, "finished": worked.finished }), {"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("handed", Option.none()));
            // steps[8].on.clear.steps[1]
            yield* PlanNodes.ended("steps[8].on.clear.steps[1]", Option.none());
            return handed;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"human-initiated","subject":"issue","hash":"798fd317b7d2e4cc31a839305251e33df3f9bb61369fadebd5e2a111e147de88","steps":[{"id":"claim","path":"steps[0]","kind":"use","block":"hybrid.claim","about":"Claims the issue a person started with chernabog start, so only this run works on it, and makes its branch, auto/issue-<n>, or takes up the one an earlier start left. Its claim projects auto:in-progress onto the issue. It takes the issue out of the unattended queues (auto:eligible and auto:ship), and settles its base. An issue another run holds skips the run, naming how to let it go; one an unattended run left a branch for is left to it. The claim goes when the run ends, however it ends, and a session the person closes keeps the issue assigned for their next start.","in":{"issue":"trigger.issue"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"worktree","path":"steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"claim.branch","base":"claim.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"worked","path":"steps[2]","kind":"use","block":"hybrid.workWithPerson","about":"Opens a session with the person and the agent on the issue, in the worktree, from the human-initiated prompt (.chernabog/prompts/human-initiated.md, or the SDK's own). It needs Claude under a launcher, since a person is in it. When they're done, the agent drafts the pull request with chernabog open-pr --draft and asks the person; their Yes, or their own chernabog open-pr, ends the session with its title, body and summary. A session the person closes first fails the run. There is one session per issue, so starting the issue again picks it back up.","in":{"issue":"trigger.issue","worktree":"worktree","base":"claim.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","NotFound":"skip","Skip":"skip","StepFailed":"fail"}},{"id":"session","path":"steps[3]","kind":"use","block":"hybrid.session","about":"Gives the session a person works in with the agent on the issue, for gate.local, branch.push and ci.fix, and the molecules over them, such as change.check: their fixes go back to it, and its change may touch humanOnlyPaths, since a person watched it written.","in":{"issue":"trigger.issue"},"with":{},"branches":[],"failure":{}},{"id":"gate","path":"steps[4]","kind":"use","block":"hybrid.localGate","about":"Runs the repo's local gate in the worktree, sending a failure back to the person's session to fix, up to localGateRounds.","in":{"issue":"trigger.issue","worktree":"worktree"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"checked","path":"steps[5]","kind":"use","block":"hybrid.push","about":"Pushes the branch the person worked on. The person watched the change written, so it pushes one that touches humanOnlyPaths too; a person still merges it. A branch with nothing committed past its base goes to a person, as does a push the remote rejects, such as a change to .github/workflows/ with a token that lacks the workflow scope.","in":{"worktree":"worktree","branch":"claim.branch","base":"claim.base","committed":"worked.committed"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"opened","path":"steps[6]","kind":"use","block":"hybrid.openPullRequest","about":"Opens the pull request for the pushed branch with the title and body open-pr recorded, or finds the one already open, and labels it hybrid, never auto:ship, so a person merges it.","in":{"issue":"trigger.issue","finished":"worked.finished","base":"claim.base","pushed":"checked.pushed"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"ciDue","path":"steps[7]","kind":"use","block":"ci.deadline","about":"Sets when this run stops waiting for CI: Settings.InRunWaitMost (an hour) from now, well inside a spoke's phase bound. ci.await given it as until waits no longer, in every round together.","in":{},"with":{},"branches":[],"failure":{"StepFailed":"person"}},{"id":"ci","path":"steps[8]","kind":"repeat","state":{},"steps":[{"id":"checks","path":"steps[8].repeat.steps[0]","kind":"use","block":"ci.await","about":"Waits for the pull request's CI to settle, in a round of its own, and says whether it is red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run. It waits in its run for ciTimeout, and given until (from ci.deadline), never past it, reading CI once at least; then it raises CiTimedOut. A flow that can park reads CI with ci.read instead.","in":{"pr":"opened.number","round":"round","until":"ciDue.at"},"with":{},"branches":[{"outcome":"clear","steps":[{"id":"steps[8].repeat.steps[0].on.clear.steps[0]","path":"steps[8].repeat.steps[0].on.clear.steps[0]","kind":"exit","exit":"clear","with":{}}]},{"outcome":"red","as":"failing","steps":[{"id":"limit","path":"steps[8].repeat.steps[0].on.red.steps[0]","kind":"use","block":"ci.withinRounds","about":"Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.","in":{"round":"round","failedChecks":"failing"},"with":{},"branches":[],"failure":{"CiRoundsSpent":"person"}},{"id":"tree","path":"steps[8].repeat.steps[0].on.red.steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"claim.branch","base":"claim.base","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"fixed","path":"steps[8].repeat.steps[0].on.red.steps[2]","kind":"use","block":"ci.fix","about":"Has the agent fix red CI in the worktree, and pushes the fix, in steps of the round's own: in this run's session, or the session given, such as the author's that answers a review, whose steps a scope names (fix-ci-1#review-2).","in":{"pr":"opened.number","round":"round","failedChecks":"failing","worktree":"tree","branch":"claim.branch","base":"claim.base","session":"session"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[8].repeat.steps[0].on.red.steps[3]","path":"steps[8].repeat.steps[0].on.red.steps[3]","kind":"next","next":{}}]}],"failure":{"CiTimedOut":"person","NeedsHuman":"person","Skip":"skip","StepFailed":"person"}}],"branches":[{"outcome":"clear","steps":[{"id":"handed","path":"steps[8].on.clear.steps[0]","kind":"use","block":"hybrid.handOff","about":"Hands the pull request to review: leaves the session marker, so answering a review reopens the person's session, records the hand-off, whose projection takes auto:in-progress off the issue, comments there with open-pr's summary, and asks one reviewer from the pool; a pull request closed meanwhile goes to a person. review, address-review and re-review take it from there, and a person merges.","in":{"issue":"trigger.issue","pr":"opened","finished":"worked.finished"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[8].on.clear.steps[1]","path":"steps[8].on.clear.steps[1]","kind":"end","end":"done","summary":"handed"}]}]}]};
}
