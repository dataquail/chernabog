// Generated from the flow document resolve-conflicts; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import molecule_$40chernabog$2frecipes$2fchange$2echeck$400 from "./molecules/@chernabog+recipes+change.check@0.ts";

const { assemble, catalogue: atoms, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;
const catalogue = { ...atoms, "@chernabog/recipes/change.check@0": molecule_$40chernabog$2frecipes$2fchange$2echeck$400 };

export const plan = documentPlan();

export default assemble({
  subject: "conflict",
  gate: "usage",
  concurrency: 1,
  sources: [
    // trigger[0]
    sources["pr.conflicting"].find(),
  ],
  parks: [
    { flow: "resolve-conflicts", node: "steps[6].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-conflict-ci", within: "2 hours", withinSetting: "ciTimeout", until: (item, taken) => Effect.flatMap(subjects["conflict"].read(item), (trigger) => catalogue["ci.settled"].run({ "pr": trigger.pr as never })) },
  ],
  // steps
  blocks: ["author.worktree","conflict.resolve","pr.handToPerson","conflict.supersede","conflict.scope","gate.local","branch.push","conflict.report","conflict.reviewPhase","ci.read","ci.settled","ci.withinRounds","worktree.prepare","ci.fix","conflict.restoreReview","conflict.askApproverAgain"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["conflict"].read(item);

      return yield* subjects["conflict"].scope(trigger, { claims: false }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          // steps[0]
          const worktree$passed = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"]));
          const worktree = worktree$passed ? (Resume.restore($taken, "worktree") as never) : (yield* settle("author.worktree", catalogue["author.worktree"].run({ "branch": trigger.branch }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("worktree", Option.none())));
          // steps[1]
          const resolved$passed = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"]));
          const resolved = resolved$passed ? (Resume.restore($taken, "resolved") as never) : (yield* settle("conflict.resolve", catalogue["conflict.resolve"].run({ "pr": trigger.pr, "branch": trigger.branch, "base": trigger.base, "worktree": worktree }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("resolved", Option.none())));
          const resolved_needs_human = resolved$passed ? Option.none() : catalogue["conflict.resolve"].outcomes["needs-human"](resolved);
          if (Option.isSome(resolved_needs_human)) {
            if (!resolved$passed) {
              yield* PlanNodes.branched("resolved", Option.none(), "needs-human");
            }
            const stuck = resolved_needs_human.value;
            // steps[1].on.needs-human.steps[0]
            const handed = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": stuck.reason }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("handed", Option.none()));
            // steps[1].on.needs-human.steps[1]
            yield* PlanNodes.ended("steps[1].on.needs-human.steps[1]", Option.none());
            return yield* new NeedsHuman({ reason: handed });
          }
          const resolved_superseded = resolved$passed ? Option.none() : catalogue["conflict.resolve"].outcomes["superseded"](resolved);
          if (Option.isSome(resolved_superseded)) {
            if (!resolved$passed) {
              yield* PlanNodes.branched("resolved", Option.none(), "superseded");
            }
            const gone = resolved_superseded.value;
            // steps[1].on.superseded.steps[0]
            const closed = yield* settle("conflict.supersede", catalogue["conflict.supersede"].run({ "pr": trigger.pr, "reason": gone.reason, "by": gone.by, "resolvesIssue": gone.resolvesIssue }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("closed", Option.none()));
            // steps[1].on.superseded.steps[1]
            yield* PlanNodes.ended("steps[1].on.superseded.steps[1]", Option.none());
            return closed;
          }
          // steps[2]
          const scope$passed = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"]));
          const scope = scope$passed ? (Resume.restore($taken, "scope") as never) : (yield* settle("conflict.scope", catalogue["conflict.scope"].run({  }), {}).pipe(PlanNodes.at("scope", Option.none())));
          // steps[3]
          const checked$passed = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"]));
          const checked = checked$passed ? (Resume.restoreLeaving($taken, "checked", "pushed") as never) : (yield* settle("@chernabog/recipes/change.check@0", catalogue["@chernabog/recipes/change.check@0"].run({ "worktree": worktree, "branch": trigger.branch, "base": trigger.checkedAgainst, "committed": resolved.committed, "session": resolved.session, "scope": scope, "pr": trigger.pr }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("checked", Option.none())));
          if (checked.$outcome !== "pushed") {
            return yield* Effect.die("unreachable: checked left pushed");
          }
          if (!checked$passed) {
            yield* PlanNodes.branched("checked", Option.none(), "pushed");
          }
          // steps[4]
          const said$passed = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"]));
          const said = said$passed ? (Resume.restore($taken, "said") as never) : (yield* settle("conflict.report", catalogue["conflict.report"].run({ "pr": trigger.pr, "base": trigger.base, "summary": resolved.summary, "pushed": checked.pushed }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("said", Option.none())));
          // steps[5]
          const over$passed = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"]));
          const over = over$passed ? (Resume.restore($taken, "over") as never) : (yield* settle("conflict.reviewPhase", catalogue["conflict.reviewPhase"].run({ "pr": trigger.pr }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("over", Option.none())));
          // steps[6]
          const ci = yield* Effect.gen(function* () {
            let state = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"])) ? { ...{  }, ...(Resume.restore($taken, "state") as object) } : {  };
            for (let round = ($resuming && Resume.passes($taken, ["awaiting-conflict-ci"], ["awaiting-conflict-ci"])) ? Resume.roundOf($taken, 1) : 1; ; round++) {
              // steps[6].repeat.steps[0]
              if (Resume.resumes($taken, ["awaiting-conflict-ci"])) {
                $resuming = false;
              }
              const checks$passed = ($resuming && Resume.passes($taken, [], ["awaiting-conflict-ci"]));
              const checks = checks$passed ? (Resume.restore($taken, "checks") as never) : (yield* settle("ci.read", catalogue["ci.read"].run({ "pr": trigger.pr, "round": round }), {"StepFailed":"person"}).pipe(PlanNodes.at("checks", Option.some(round))));
              const checks_clear = checks$passed ? Option.none() : catalogue["ci.read"].outcomes["clear"](checks);
              if (Option.isSome(checks_clear)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "clear");
                }
                // steps[6].repeat.steps[0].on.clear.steps[0]
                return { $exit: "clear" as const, value: {  } };
              }
              const checks_pending = ($resuming && Resume.passes($taken, [], ["awaiting-conflict-ci"])) ? Option.some((Resume.restore($taken, "") as never)) : checks$passed ? Option.none() : catalogue["ci.read"].outcomes["pending"](checks);
              if (Option.isSome(checks_pending)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "pending");
                }
                // steps[6].repeat.steps[0].on.pending.steps[0]
                if (Resume.expired($taken, "awaiting-conflict-ci")) {
                  yield* Resume.expire("awaiting-conflict-ci");
                  // steps[6].repeat.steps[0].on.pending.steps[0].expired[0]
                  const late = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": "CI on the merge didn't settle within the team's ciTimeout." }), {"Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("late", Option.some(round)));
                  // steps[6].repeat.steps[0].on.pending.steps[0].expired[1]
                  yield* PlanNodes.ended("steps[6].repeat.steps[0].on.pending.steps[0].expired[1]", Option.some(round));
                  return yield* new NeedsHuman({ reason: late });
                }
                yield* PlanNodes.ended("steps[6].repeat.steps[0].on.pending.steps[0]", Option.some(round));
                return yield* Resume.park({ flow: "resolve-conflicts", node: "steps[6].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-conflict-ci", round: Option.some(round), carried: Resume.carry({ "round": round, "resolved.session": resolved.session, "scope": scope, "over": over, "checked.pushed": checked.pushed }) });
              }
              const checks_red = checks$passed ? Option.none() : catalogue["ci.read"].outcomes["red"](checks);
              if (Option.isSome(checks_red)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "red");
                }
                const failing = checks_red.value;
                // steps[6].repeat.steps[0].on.red.steps[0]
                const limit = yield* settle("ci.withinRounds", catalogue["ci.withinRounds"].run({ "round": round, "failedChecks": failing }), {"CiRoundsSpent":"person"}).pipe(PlanNodes.at("limit", Option.some(round)));
                // steps[6].repeat.steps[0].on.red.steps[1]
                const tree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": trigger.branch, "base": trigger.checkedAgainst, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("tree", Option.some(round)));
                // steps[6].repeat.steps[0].on.red.steps[2]
                const fixed = yield* settle("ci.fix", catalogue["ci.fix"].run({ "pr": trigger.pr, "round": round, "failedChecks": failing, "worktree": tree, "branch": trigger.branch, "base": trigger.checkedAgainst, "session": resolved.session, "scope": scope }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("fixed", Option.some(round)));
                // steps[6].repeat.steps[0].on.red.steps[3]
                state = { ...state,  };
                continue;
              }
            }
          });
          yield* PlanNodes.branched("ci", Option.none(), ci.$exit);
          if (ci.$exit === "clear") {
            // steps[6].on.clear.steps[0]
            const restored = yield* settle("conflict.restoreReview", catalogue["conflict.restoreReview"].run({ "pr": trigger.pr, "over": over }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("restored", Option.none()));
            // steps[6].on.clear.steps[1]
            const again = yield* settle("conflict.askApproverAgain", catalogue["conflict.askApproverAgain"].run({ "pr": trigger.pr, "base": trigger.base, "pushed": checked.pushed }), {"NeedsHuman":"person","PullRequestClosed":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("again", Option.none()));
            // steps[6].on.clear.steps[2]
            yield* PlanNodes.ended("steps[6].on.clear.steps[2]", Option.none());
            return again;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"resolve-conflicts","subject":"conflict","hash":"6f31cb7bd9d750de9412372d5c1003413dc8a48167fbf72ca35540752c5645db","steps":[{"id":"worktree","path":"steps[0]","kind":"use","block":"author.worktree","about":"Makes or reuses the worktree on the pull request's branch, and pulls it up to date.","in":{"branch":"trigger.branch"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"resolved","path":"steps[1]","kind":"use","block":"conflict.resolve","about":"Merges the pull request's base into its branch, never by a rebase, and has an agent decide what the conflict is: a textual merge it resolves and commits, in a session of the run's own; a pull request the base already does (superseded, routed to conflict.supersede); a semantic conflict, which it redoes (redo: the base merged in keeping its tree, then the pull request's intent made again on top in a fresh session given the original diff and the issue, with a plain push, never a force-push, and never on a branch a person works on); or one whose intent is in question (needs-human, the only way to a person). On a layer of a stack whose layer below squash- or rebase-merged into the base, it first records that layer's commits as already here (merged-below, update-from-base#resolve), so the merge doesn't bring back what the base has since moved or deleted; the agent resolves what that leaves, and with nothing left no agent runs. A conflict in the base before that layer's commits stops the record short, and once the agent commits it the flow merges again (resolve-2). Its prompt is .chernabog/prompts/resolve-conflicts.md, which `chernabog recipes add resolve-conflicts` bakes.","in":{"pr":"trigger.pr","branch":"trigger.branch","base":"trigger.base","worktree":"worktree"},"with":{},"branches":[{"outcome":"needs-human","as":"stuck","steps":[{"id":"handed","path":"steps[1].on.needs-human.steps[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr","reason":"stuck.reason"},"with":{},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].on.needs-human.steps[1]","path":"steps[1].on.needs-human.steps[1]","kind":"end","end":"needs-human","reason":"handed"}]},{"outcome":"superseded","as":"gone","steps":[{"id":"closed","path":"steps[1].on.superseded.steps[0]","kind":"use","block":"conflict.supersede","about":"Closes a pull request whose change the base already has: comments, naming the commit or pull request on the base and why, closes the pull request, and, when the base resolved it, closes the issue it closes as completed.","in":{"pr":"trigger.pr","reason":"gone.reason","by":"gone.by","resolvesIssue":"gone.resolvesIssue"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[1].on.superseded.steps[1]","path":"steps[1].on.superseded.steps[1]","kind":"end","end":"done","summary":"closed"}]}],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"scope","path":"steps[2]","kind":"use","block":"conflict.scope","about":"Gives the scope the steps that check, push and fix the merge carry, resolve: for gate.local, branch.push and ci.fix, and the molecules over them, such as change.check.","in":{},"with":{},"branches":[],"failure":{}},{"id":"checked","path":"steps[3]","kind":"use","block":"@chernabog/recipes/change.check@0","about":"Runs the local gate on the change and pushes the branch, in this run's session or the one given.","in":{"worktree":"worktree","branch":"trigger.branch","base":"trigger.checkedAgainst","committed":"resolved.committed","session":"resolved.session","scope":"scope","pr":"trigger.pr"},"with":{},"branches":[{"outcome":"pushed","steps":[]}],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"said","path":"steps[4]","kind":"use","block":"conflict.report","about":"Comments on the pull request that the base was merged in to resolve its conflicts, with which files conflicted and how each was resolved.","in":{"pr":"trigger.pr","base":"trigger.base","summary":"resolved.summary","pushed":"checked.pushed"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"over","path":"steps[5]","kind":"use","block":"conflict.reviewPhase","about":"Reads the pull request's record, its review phase, before the wait for CI on the merge (review-phase#resolve), for the park to carry and conflict.restoreReview to put back. A pull request with no record goes to a person: chernabog progress backfill gives it one.","in":{"pr":"trigger.pr"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"ci","path":"steps[6]","kind":"repeat","state":{},"steps":[{"id":"checks","path":"steps[6].repeat.steps[0]","kind":"use","block":"ci.read","about":"Reads the pull request's CI once, now, in a round of its own (ci-<round>-1), and says whether it is pending, red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run.","in":{"pr":"trigger.pr","round":"round"},"with":{},"branches":[{"outcome":"clear","steps":[{"id":"steps[6].repeat.steps[0].on.clear.steps[0]","path":"steps[6].repeat.steps[0].on.clear.steps[0]","kind":"exit","exit":"clear","with":{}}]},{"outcome":"pending","steps":[{"id":"steps[6].repeat.steps[0].on.pending.steps[0]","path":"steps[6].repeat.steps[0].on.pending.steps[0]","kind":"park","park":"awaiting-conflict-ci","until":"ci.settled","within":"ciTimeout, or 2 hours","carry":["round","resolved.session","scope","over","checked.pushed"],"resume":"checks","claimsAgain":false,"expired":[{"id":"late","path":"steps[6].repeat.steps[0].on.pending.steps[0].expired[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr"},"with":{"reason":"CI on the merge didn't settle within the team's ciTimeout."},"branches":[],"failure":{"Skip":"skip","StepFailed":"person"}},{"id":"steps[6].repeat.steps[0].on.pending.steps[0].expired[1]","path":"steps[6].repeat.steps[0].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"late"}]}]},{"outcome":"red","as":"failing","steps":[{"id":"limit","path":"steps[6].repeat.steps[0].on.red.steps[0]","kind":"use","block":"ci.withinRounds","about":"Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.","in":{"round":"round","failedChecks":"failing"},"with":{},"branches":[],"failure":{"CiRoundsSpent":"person"}},{"id":"tree","path":"steps[6].repeat.steps[0].on.red.steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"trigger.branch","base":"trigger.checkedAgainst","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"fixed","path":"steps[6].repeat.steps[0].on.red.steps[2]","kind":"use","block":"ci.fix","about":"Has the agent fix red CI in the worktree, and pushes the fix, in steps of the round's own: in this run's session, or the session given, such as the author's that answers a review, whose steps a scope names (fix-ci-1#review-2).","in":{"pr":"trigger.pr","round":"round","failedChecks":"failing","worktree":"tree","branch":"trigger.branch","base":"trigger.checkedAgainst","session":"resolved.session","scope":"scope"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[6].repeat.steps[0].on.red.steps[3]","path":"steps[6].repeat.steps[0].on.red.steps[3]","kind":"next","next":{}}]}],"failure":{"StepFailed":"person"}}],"branches":[{"outcome":"clear","steps":[{"id":"restored","path":"steps[6].on.clear.steps[0]","kind":"use","block":"conflict.restoreReview","about":"Records again the review phase conflict.reviewPhase read, once CI on the merge has settled (review-restored#resolve), while the pull request still holds the wait's phase; nothing for a wait that never parked.","in":{"pr":"trigger.pr","over":"over"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"again","path":"steps[6].on.clear.steps[1]","kind":"use","block":"conflict.askApproverAgain","about":"When the pull request's latest approval or request for changes is an approval, asks that reviewer to review again, since they approved the code before the merge; their re-review merges an auto:ship pull request it approves. With no approval it asks no one. A pull request closed meanwhile skips the run. Its output is a summary, for end's summary.","in":{"pr":"trigger.pr","base":"trigger.base","pushed":"checked.pushed"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","PullRequestClosed":"skip","Skip":"skip","StepFailed":"person"}},{"id":"steps[6].on.clear.steps[2]","path":"steps[6].on.clear.steps[2]","kind":"end","end":"done","summary":"again"}]}]}],"molecules":{"@chernabog/recipes/change.check@0":{"version":"0.0.0","contract":"c24dc022f69299d1e41355f52b7e82dad5983e6c55005776e29cc00bc7030c44","body":"4a4059cc3c97fd9e4b144e74003b717365c3079e9f1ecb683ae8db310ca812e5","steps":[{"id":"gate","path":"steps[0]","kind":"use","block":"gate.local","about":"Runs the repo's local gate in the worktree, resuming the agent to fix a failure: this run's session, or its lane's, or the session given, such as the author's that answers a review. A scope names its steps (local-gate-1#review-2), and a pull request given has its description kept up to date by a fix.","in":{"worktree":"input.worktree","session":"input.session","scope":"input.scope","pr":"input.pr"},"with":{},"branches":[],"failure":{}},{"id":"push","path":"steps[1]","kind":"use","block":"branch.push","about":"Pushes the branch. Given the session that made the change, only one a person worked in may touch humanOnlyPaths; a scope names its step (push-review-2).","in":{"worktree":"input.worktree","branch":"input.branch","base":"input.base","committed":"input.committed","session":"input.session","scope":"input.scope"},"with":{},"branches":[],"failure":{}},{"id":"steps[2]","path":"steps[2]","kind":"return","return":"pushed","with":{"pushed":"push.pushed"}}]}}};
}
