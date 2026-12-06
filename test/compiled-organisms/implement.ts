// Generated from the flow document implement; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import molecule_$40chernabog$2frecipes$2fimplement$2eattempt$400 from "./molecules/@chernabog+recipes+implement.attempt@0.ts";

const { assemble, catalogue: atoms, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;
const catalogue = { ...atoms, "@chernabog/recipes/implement.attempt@0": molecule_$40chernabog$2frecipes$2fimplement$2eattempt$400 };

export const plan = documentPlan();

export default assemble({
  subject: "issue",
  gate: "usage",
  concurrency: 1,
  sources: [
    // trigger[0]
    sources["issues.queued"].find({"labels":["eligible","ship"]}),
    // trigger[1]
    sources["issues.readiedBefore"].find(),
  ],
  parks: [
    { flow: "implement", node: "steps[0].on.adopted.steps[0].on.draft.steps[0]", phase: "awaiting-ready", within: "14 days", until: (_item, taken) => catalogue["pr.markedReady"].run({ "pr": Resume.carriedAt(taken, "adopted.number") as never }) },
    { flow: "implement", node: "steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-adopted-ci", within: "2 hours", until: (_item, taken) => catalogue["ci.settled"].run({ "pr": Resume.carriedAt(taken, "adopted.number") as never }) },
    { flow: "implement", node: "steps[2].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-ci", within: "2 hours", until: (_item, taken) => catalogue["ci.settled"].run({ "pr": Resume.carriedAt(taken, "attempt.pr.number") as never }) },
  ],
  // steps
  blocks: ["issue.claim","pr.readDraft","pr.markedReady","pr.stillDraft","ci.read","ci.settled","pr.handToPerson","ci.withinRounds","worktree.prepare","ci.fix","pr.read","issue.handOffAdopted","agent.implement","gate.local","branch.push","pr.open","issue.askClarification","issue.handOff"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["issue"].read(item);

      return yield* subjects["issue"].scope(trigger, { claims: true }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          if (Option.isSome($taken)) {
            yield* Resume.claimAgainKeeping([]);
          }
          // steps[0]
          const claim$passed = ($resuming && Resume.passes($taken, ["awaiting-ready","awaiting-adopted-ci","awaiting-ci"], ["awaiting-ready","awaiting-adopted-ci","awaiting-ci"]));
          const claim = claim$passed ? (Resume.restore($taken, "claim") as never) : (yield* settle("issue.claim", catalogue["issue.claim"].run({ "issue": trigger.issue, "queued": trigger.queued, "adopt": true }), {"PersonTold":"told","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("claim", Option.none())));
          const claim_adopted = ($resuming && Resume.passes($taken, ["awaiting-ready","awaiting-adopted-ci"], ["awaiting-ready","awaiting-adopted-ci"])) ? Option.some((Resume.restore($taken, "adopted") as never)) : claim$passed ? Option.none() : catalogue["issue.claim"].outcomes["adopted"](claim);
          if (Option.isSome(claim_adopted)) {
            if (!claim$passed) {
              yield* PlanNodes.branched("claim", Option.none(), "adopted");
            }
            const adopted = claim_adopted.value;
            failureContext.pr = Option.fromUndefinedOr(adopted.number);
            // steps[0].on.adopted.steps[0]
            if (Resume.resumes($taken, ["awaiting-ready"])) {
              $resuming = false;
            }
            const ready$passed = ($resuming && Resume.passes($taken, ["awaiting-adopted-ci"], ["awaiting-ready","awaiting-adopted-ci"]));
            const ready = ready$passed ? (Resume.restore($taken, "ready") as never) : (yield* settle("pr.readDraft", catalogue["pr.readDraft"].run({ "adopted": adopted }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("ready", Option.none())));
            const ready_draft = ($resuming && Resume.passes($taken, [], ["awaiting-ready"])) ? Option.some((Resume.restore($taken, "") as never)) : ready$passed ? Option.none() : catalogue["pr.readDraft"].outcomes["draft"](ready);
            if (Option.isSome(ready_draft)) {
              if (!ready$passed) {
                yield* PlanNodes.branched("ready", Option.none(), "draft");
              }
              // steps[0].on.adopted.steps[0].on.draft.steps[0]
              if (Resume.expired($taken, "awaiting-ready")) {
                yield* Resume.expire("awaiting-ready");
                // steps[0].on.adopted.steps[0].on.draft.steps[0].expired[0]
                const stillDraft = yield* settle("pr.stillDraft", catalogue["pr.stillDraft"].run({ "issue": trigger.issue, "pr": adopted.number }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("stillDraft", Option.none()));
                // steps[0].on.adopted.steps[0].on.draft.steps[0].expired[1]
                yield* PlanNodes.ended("steps[0].on.adopted.steps[0].on.draft.steps[0].expired[1]", Option.none());
                return yield* new NeedsHuman({ reason: stillDraft });
              }
              yield* PlanNodes.ended("steps[0].on.adopted.steps[0].on.draft.steps[0]", Option.none());
              return yield* Resume.park({ flow: "implement", node: "steps[0].on.adopted.steps[0].on.draft.steps[0]", phase: "awaiting-ready", round: Option.none(), carried: Resume.carry({ "adopted": adopted, "claim.branch": claim.branch, "claim.base": claim.base }) });
            }
            // steps[0].on.adopted.steps[1]
            const adoptedCi = yield* Effect.gen(function* () {
              let state = ($resuming && Resume.passes($taken, ["awaiting-adopted-ci"], ["awaiting-adopted-ci"])) ? { ...{  }, ...(Resume.restore($taken, "state") as object) } : {  };
              for (let round = ($resuming && Resume.passes($taken, ["awaiting-adopted-ci"], ["awaiting-adopted-ci"])) ? Resume.roundOf($taken, 1) : 1; ; round++) {
                // steps[0].on.adopted.steps[1].repeat.steps[0]
                if (Resume.resumes($taken, ["awaiting-adopted-ci"])) {
                  $resuming = false;
                }
                const adoptedChecks$passed = ($resuming && Resume.passes($taken, [], ["awaiting-adopted-ci"]));
                const adoptedChecks = adoptedChecks$passed ? (Resume.restore($taken, "adoptedChecks") as never) : (yield* settle("ci.read", catalogue["ci.read"].run({ "pr": adopted.number, "round": round }), {"StepFailed":"person"}).pipe(PlanNodes.at("adoptedChecks", Option.some(round))));
                const adoptedChecks_clear = adoptedChecks$passed ? Option.none() : catalogue["ci.read"].outcomes["clear"](adoptedChecks);
                if (Option.isSome(adoptedChecks_clear)) {
                  if (!adoptedChecks$passed) {
                    yield* PlanNodes.branched("adoptedChecks", Option.some(round), "clear");
                  }
                  // steps[0].on.adopted.steps[1].repeat.steps[0].on.clear.steps[0]
                  return { $exit: "clear" as const, value: {  } };
                }
                const adoptedChecks_pending = ($resuming && Resume.passes($taken, [], ["awaiting-adopted-ci"])) ? Option.some((Resume.restore($taken, "") as never)) : adoptedChecks$passed ? Option.none() : catalogue["ci.read"].outcomes["pending"](adoptedChecks);
                if (Option.isSome(adoptedChecks_pending)) {
                  if (!adoptedChecks$passed) {
                    yield* PlanNodes.branched("adoptedChecks", Option.some(round), "pending");
                  }
                  // steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0]
                  if (Resume.expired($taken, "awaiting-adopted-ci")) {
                    yield* Resume.expire("awaiting-adopted-ci");
                    // steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0].expired[0]
                    const adoptedLate = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": adopted.number, "reason": "CI didn't settle within 2 hours." }), {"Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("adoptedLate", Option.some(round)));
                    // steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0].expired[1]
                    yield* PlanNodes.ended("steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0].expired[1]", Option.some(round));
                    return yield* new NeedsHuman({ reason: adoptedLate });
                  }
                  yield* PlanNodes.ended("steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0]", Option.some(round));
                  return yield* Resume.park({ flow: "implement", node: "steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-adopted-ci", round: Option.some(round), carried: Resume.carry({ "round": round, "adopted.number": adopted.number, "claim.branch": claim.branch, "claim.base": claim.base }) });
                }
                const adoptedChecks_red = adoptedChecks$passed ? Option.none() : catalogue["ci.read"].outcomes["red"](adoptedChecks);
                if (Option.isSome(adoptedChecks_red)) {
                  if (!adoptedChecks$passed) {
                    yield* PlanNodes.branched("adoptedChecks", Option.some(round), "red");
                  }
                  const adoptedFailing = adoptedChecks_red.value;
                  // steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[0]
                  const adoptedLimit = yield* settle("ci.withinRounds", catalogue["ci.withinRounds"].run({ "round": round, "failedChecks": adoptedFailing }), {"CiRoundsSpent":"person"}).pipe(PlanNodes.at("adoptedLimit", Option.some(round)));
                  // steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[1]
                  const adoptedTree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": claim.branch, "base": claim.base, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("adoptedTree", Option.some(round)));
                  // steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[2]
                  const adoptedFixed = yield* settle("ci.fix", catalogue["ci.fix"].run({ "pr": adopted.number, "round": round, "failedChecks": adoptedFailing, "worktree": adoptedTree, "branch": claim.branch, "base": claim.base }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("adoptedFixed", Option.some(round)));
                  // steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[3]
                  state = { ...state,  };
                  continue;
                }
              }
            });
            yield* PlanNodes.branched("adoptedCi", Option.none(), adoptedCi.$exit);
            if (adoptedCi.$exit === "clear") {
              // steps[0].on.adopted.steps[1].on.clear.steps[0]
              const adoptedRead = yield* settle("pr.read", catalogue["pr.read"].run({ "pr": adopted.number }), {"NotFound":"skip","StepFailed":"person"}).pipe(PlanNodes.at("adoptedRead", Option.none()));
              // steps[0].on.adopted.steps[1].on.clear.steps[1]
              const handedOver = yield* settle("issue.handOffAdopted", catalogue["issue.handOffAdopted"].run({ "issue": trigger.issue, "adopted": adoptedRead, "branch": claim.branch }), {"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("handedOver", Option.none()));
              // steps[0].on.adopted.steps[1].on.clear.steps[2]
              yield* PlanNodes.ended("steps[0].on.adopted.steps[1].on.clear.steps[2]", Option.none());
              return handedOver;
            }
          }
          // steps[1]
          const attempt$passed = ($resuming && Resume.passes($taken, ["awaiting-ci"], ["awaiting-ci"]));
          const attempt = attempt$passed ? (Resume.restoreLeaving($taken, "attempt", "opened") as never) : (yield* settle("@chernabog/recipes/implement.attempt@0", catalogue["@chernabog/recipes/implement.attempt@0"].run({ "issue": trigger.issue, "queued": trigger.queued, "branch": claim.branch, "base": claim.base }), {"NeedsHuman":"person","NotFound":"skip","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("attempt", Option.none())));
          const attempt_questions = attempt$passed ? Option.none() : catalogue["@chernabog/recipes/implement.attempt@0"].outcomes["questions"](attempt);
          if (Option.isSome(attempt_questions)) {
            if (!attempt$passed) {
              yield* PlanNodes.branched("attempt", Option.none(), "questions");
            }
            const asked = attempt_questions.value;
            // steps[1].on.questions.steps[0]
            const told = yield* settle("issue.askClarification", catalogue["issue.askClarification"].run({ "issue": trigger.issue, "outcome": asked.outcome, "queued": trigger.queued }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("told", Option.none()));
            // steps[1].on.questions.steps[1]
            yield* PlanNodes.ended("steps[1].on.questions.steps[1]", Option.none());
            return yield* new NeedsHuman({ reason: told });
          }
          if (attempt.$outcome !== "opened") {
            return yield* Effect.die("unreachable: attempt left opened");
          }
          if (!attempt$passed) {
            yield* PlanNodes.branched("attempt", Option.none(), "opened");
          }
          failureContext.pr = Option.fromUndefinedOr(attempt.pr.number);
          // steps[2]
          const ci = yield* Effect.gen(function* () {
            let state = ($resuming && Resume.passes($taken, ["awaiting-ci"], ["awaiting-ci"])) ? { ...{  }, ...(Resume.restore($taken, "state") as object) } : {  };
            for (let round = ($resuming && Resume.passes($taken, ["awaiting-ci"], ["awaiting-ci"])) ? Resume.roundOf($taken, 1) : 1; ; round++) {
              // steps[2].repeat.steps[0]
              if (Resume.resumes($taken, ["awaiting-ci"])) {
                $resuming = false;
              }
              const checks$passed = ($resuming && Resume.passes($taken, [], ["awaiting-ci"]));
              const checks = checks$passed ? (Resume.restore($taken, "checks") as never) : (yield* settle("ci.read", catalogue["ci.read"].run({ "pr": attempt.pr.number, "round": round }), {"StepFailed":"person"}).pipe(PlanNodes.at("checks", Option.some(round))));
              const checks_clear = checks$passed ? Option.none() : catalogue["ci.read"].outcomes["clear"](checks);
              if (Option.isSome(checks_clear)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "clear");
                }
                // steps[2].repeat.steps[0].on.clear.steps[0]
                return { $exit: "clear" as const, value: {  } };
              }
              const checks_pending = ($resuming && Resume.passes($taken, [], ["awaiting-ci"])) ? Option.some((Resume.restore($taken, "") as never)) : checks$passed ? Option.none() : catalogue["ci.read"].outcomes["pending"](checks);
              if (Option.isSome(checks_pending)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "pending");
                }
                // steps[2].repeat.steps[0].on.pending.steps[0]
                if (Resume.expired($taken, "awaiting-ci")) {
                  yield* Resume.expire("awaiting-ci");
                  // steps[2].repeat.steps[0].on.pending.steps[0].expired[0]
                  const late = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": attempt.pr.number, "reason": "CI didn't settle within 2 hours." }), {"Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("late", Option.some(round)));
                  // steps[2].repeat.steps[0].on.pending.steps[0].expired[1]
                  yield* PlanNodes.ended("steps[2].repeat.steps[0].on.pending.steps[0].expired[1]", Option.some(round));
                  return yield* new NeedsHuman({ reason: late });
                }
                yield* PlanNodes.ended("steps[2].repeat.steps[0].on.pending.steps[0]", Option.some(round));
                return yield* Resume.park({ flow: "implement", node: "steps[2].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-ci", round: Option.some(round), carried: Resume.carry({ "round": round, "attempt.pr.number": attempt.pr.number, "claim.branch": claim.branch, "claim.base": claim.base }) });
              }
              const checks_red = checks$passed ? Option.none() : catalogue["ci.read"].outcomes["red"](checks);
              if (Option.isSome(checks_red)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "red");
                }
                const failing = checks_red.value;
                // steps[2].repeat.steps[0].on.red.steps[0]
                const limit = yield* settle("ci.withinRounds", catalogue["ci.withinRounds"].run({ "round": round, "failedChecks": failing }), {"CiRoundsSpent":"person"}).pipe(PlanNodes.at("limit", Option.some(round)));
                // steps[2].repeat.steps[0].on.red.steps[1]
                const tree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": claim.branch, "base": claim.base, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("tree", Option.some(round)));
                // steps[2].repeat.steps[0].on.red.steps[2]
                const fixed = yield* settle("ci.fix", catalogue["ci.fix"].run({ "pr": attempt.pr.number, "round": round, "failedChecks": failing, "worktree": tree, "branch": claim.branch, "base": claim.base }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("fixed", Option.some(round)));
                // steps[2].repeat.steps[0].on.red.steps[3]
                state = { ...state,  };
                continue;
              }
            }
          });
          yield* PlanNodes.branched("ci", Option.none(), ci.$exit);
          if (ci.$exit === "clear") {
            // steps[2].on.clear.steps[0]
            const opened = yield* settle("pr.read", catalogue["pr.read"].run({ "pr": attempt.pr.number }), {"NotFound":"skip","StepFailed":"person"}).pipe(PlanNodes.at("opened", Option.none()));
            // steps[2].on.clear.steps[1]
            const handedOff = yield* settle("issue.handOff", catalogue["issue.handOff"].run({ "issue": trigger.issue, "pr": opened, "summary": opened.description }), {"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("handedOff", Option.none()));
            // steps[2].on.clear.steps[2]
            yield* PlanNodes.ended("steps[2].on.clear.steps[2]", Option.none());
            return handedOff;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"implement","subject":"issue","hash":"f2ad6a38fa27143b89cba7d574842d8a28199d82e639af023cb8a06f53bcb579","steps":[{"id":"claim","path":"steps[0]","kind":"use","block":"issue.claim","about":"Claims the issue, so only this run works on it, and settles its branch and base. With adopt, takes on an open pull request that already closes the issue instead.","in":{"issue":"trigger.issue","queued":"trigger.queued"},"with":{"adopt":true},"branches":[{"outcome":"adopted","as":"adopted","steps":[{"id":"ready","path":"steps[0].on.adopted.steps[0]","kind":"use","block":"pr.readDraft","about":"Reads once whether the adopted pull request is still a draft (draft-read-<n>), and never waits: ready when its author has marked it ready, or it never was a draft; draft while it is, for a park on awaiting-ready with pr.markedReady as its until. A draft is its author's until they mark it ready.","in":{"adopted":"adopted"},"with":{},"branches":[{"outcome":"draft","steps":[{"id":"steps[0].on.adopted.steps[0].on.draft.steps[0]","path":"steps[0].on.adopted.steps[0].on.draft.steps[0]","kind":"park","park":"awaiting-ready","until":"pr.markedReady","within":"14 days","carry":["adopted","claim.branch","claim.base"],"resume":"ready","claimsAgain":true,"expired":[{"id":"stillDraft","path":"steps[0].on.adopted.steps[0].on.draft.steps[0].expired[0]","kind":"use","block":"pr.stillDraft","about":"Records the issue's ready-timed-out phase (ready-timed-out-<n>), so a person who queues it again starts a fresh wait, and stops the run for a person, saying the adopted pull request is still a draft past the park's within: a park's expired.","in":{"issue":"trigger.issue","pr":"adopted.number"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[0].on.adopted.steps[0].on.draft.steps[0].expired[1]","path":"steps[0].on.adopted.steps[0].on.draft.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"stillDraft"}]}]}],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"adoptedCi","path":"steps[0].on.adopted.steps[1]","kind":"repeat","state":{},"steps":[{"id":"adoptedChecks","path":"steps[0].on.adopted.steps[1].repeat.steps[0]","kind":"use","block":"ci.read","about":"Reads the pull request's CI once, now, in a round of its own (ci-<round>-1), and says whether it is pending, red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run.","in":{"pr":"adopted.number","round":"round"},"with":{},"branches":[{"outcome":"clear","steps":[{"id":"steps[0].on.adopted.steps[1].repeat.steps[0].on.clear.steps[0]","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.clear.steps[0]","kind":"exit","exit":"clear","with":{}}]},{"outcome":"pending","steps":[{"id":"steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0]","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0]","kind":"park","park":"awaiting-adopted-ci","until":"ci.settled","within":"2 hours","carry":["round","adopted.number","claim.branch","claim.base"],"resume":"adoptedChecks","claimsAgain":true,"expired":[{"id":"adoptedLate","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0].expired[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"adopted.number"},"with":{"reason":"CI didn't settle within 2 hours."},"branches":[],"failure":{"Skip":"skip","StepFailed":"person"}},{"id":"steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0].expired[1]","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"adoptedLate"}]}]},{"outcome":"red","as":"adoptedFailing","steps":[{"id":"adoptedLimit","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[0]","kind":"use","block":"ci.withinRounds","about":"Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.","in":{"round":"round","failedChecks":"adoptedFailing"},"with":{},"branches":[],"failure":{"CiRoundsSpent":"person"}},{"id":"adoptedTree","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"claim.branch","base":"claim.base","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"adoptedFixed","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[2]","kind":"use","block":"ci.fix","about":"Has the agent fix red CI in the worktree, and pushes the fix, in steps of the round's own: in this run's session, or the session given, such as the author's that answers a review, whose steps a scope names (fix-ci-1#review-2).","in":{"pr":"adopted.number","round":"round","failedChecks":"adoptedFailing","worktree":"adoptedTree","branch":"claim.branch","base":"claim.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[3]","path":"steps[0].on.adopted.steps[1].repeat.steps[0].on.red.steps[3]","kind":"next","next":{}}]}],"failure":{"StepFailed":"person"}}],"branches":[{"outcome":"clear","steps":[{"id":"adoptedRead","path":"steps[0].on.adopted.steps[1].on.clear.steps[0]","kind":"use","block":"pr.read","about":"Reads the pull request as GitHub has it now: its number, URL, title, body and whether it is a draft. A step after a park reads it back by the number the park carried, rather than carry its text, as issue.handOff's summary is its description, and its draft state, which says whether issue.handOff asks for a review.","in":{"pr":"adopted.number"},"with":{},"branches":[],"failure":{"NotFound":"skip","StepFailed":"person"}},{"id":"handedOver","path":"steps[0].on.adopted.steps[1].on.clear.steps[1]","kind":"use","block":"issue.handOffAdopted","about":"Hands an adopted pull request to review, marks it the persona's to answer reviews on, and tells the issue.","in":{"issue":"trigger.issue","adopted":"adoptedRead","branch":"claim.branch"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[0].on.adopted.steps[1].on.clear.steps[2]","path":"steps[0].on.adopted.steps[1].on.clear.steps[2]","kind":"end","end":"done","summary":"handedOver"}]}]}]}],"failure":{"PersonTold":"told","Skip":"skip","StepFailed":"person"}},{"id":"attempt","path":"steps[1]","kind":"use","block":"@chernabog/recipes/implement.attempt@0","about":"The agent implements the issue in a worktree on the claimed branch, and the change is checked, pushed and opened as a pull request.","in":{"issue":"trigger.issue","queued":"trigger.queued","branch":"claim.branch","base":"claim.base"},"with":{},"branches":[{"outcome":"questions","as":"asked","steps":[{"id":"told","path":"steps[1].on.questions.steps[0]","kind":"use","block":"issue.askClarification","about":"Posts the agent's questions as a comment on the issue, where its author sees them. Its output is the reason to end with. On a run's main path, end: needs-human and the run lets the claim go; in a lane, which goes on, follow it with issue.releaseClaim.","in":{"issue":"trigger.issue","outcome":"asked.outcome","queued":"trigger.queued"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"person"}},{"id":"steps[1].on.questions.steps[1]","path":"steps[1].on.questions.steps[1]","kind":"end","end":"needs-human","reason":"told"}]},{"outcome":"opened","steps":[]}],"failure":{"NeedsHuman":"person","NotFound":"skip","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"ci","path":"steps[2]","kind":"repeat","state":{},"steps":[{"id":"checks","path":"steps[2].repeat.steps[0]","kind":"use","block":"ci.read","about":"Reads the pull request's CI once, now, in a round of its own (ci-<round>-1), and says whether it is pending, red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run.","in":{"pr":"attempt.pr.number","round":"round"},"with":{},"branches":[{"outcome":"clear","steps":[{"id":"steps[2].repeat.steps[0].on.clear.steps[0]","path":"steps[2].repeat.steps[0].on.clear.steps[0]","kind":"exit","exit":"clear","with":{}}]},{"outcome":"pending","steps":[{"id":"steps[2].repeat.steps[0].on.pending.steps[0]","path":"steps[2].repeat.steps[0].on.pending.steps[0]","kind":"park","park":"awaiting-ci","until":"ci.settled","within":"2 hours","carry":["round","attempt.pr.number","claim.branch","claim.base"],"resume":"checks","claimsAgain":true,"expired":[{"id":"late","path":"steps[2].repeat.steps[0].on.pending.steps[0].expired[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"attempt.pr.number"},"with":{"reason":"CI didn't settle within 2 hours."},"branches":[],"failure":{"Skip":"skip","StepFailed":"person"}},{"id":"steps[2].repeat.steps[0].on.pending.steps[0].expired[1]","path":"steps[2].repeat.steps[0].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"late"}]}]},{"outcome":"red","as":"failing","steps":[{"id":"limit","path":"steps[2].repeat.steps[0].on.red.steps[0]","kind":"use","block":"ci.withinRounds","about":"Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.","in":{"round":"round","failedChecks":"failing"},"with":{},"branches":[],"failure":{"CiRoundsSpent":"person"}},{"id":"tree","path":"steps[2].repeat.steps[0].on.red.steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"claim.branch","base":"claim.base","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"fixed","path":"steps[2].repeat.steps[0].on.red.steps[2]","kind":"use","block":"ci.fix","about":"Has the agent fix red CI in the worktree, and pushes the fix, in steps of the round's own: in this run's session, or the session given, such as the author's that answers a review, whose steps a scope names (fix-ci-1#review-2).","in":{"pr":"attempt.pr.number","round":"round","failedChecks":"failing","worktree":"tree","branch":"claim.branch","base":"claim.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[2].repeat.steps[0].on.red.steps[3]","path":"steps[2].repeat.steps[0].on.red.steps[3]","kind":"next","next":{}}]}],"failure":{"StepFailed":"person"}}],"branches":[{"outcome":"clear","steps":[{"id":"opened","path":"steps[2].on.clear.steps[0]","kind":"use","block":"pr.read","about":"Reads the pull request as GitHub has it now: its number, URL, title, body and whether it is a draft. A step after a park reads it back by the number the park carried, rather than carry its text, as issue.handOff's summary is its description, and its draft state, which says whether issue.handOff asks for a review.","in":{"pr":"attempt.pr.number"},"with":{},"branches":[],"failure":{"NotFound":"skip","StepFailed":"person"}},{"id":"handedOff","path":"steps[2].on.clear.steps[1]","kind":"use","block":"issue.handOff","about":"Asks a reviewer from the pool for a review, and tells the issue, with the summary. A draft from pr.open asks nobody: the issue is told a person marks it ready for review.","in":{"issue":"trigger.issue","pr":"opened","summary":"opened.description"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[2].on.clear.steps[2]","path":"steps[2].on.clear.steps[2]","kind":"end","end":"done","summary":"handedOff"}]}]}],"molecules":{"@chernabog/recipes/change.check@0":{"version":"0.8.0","contract":"c24dc022f69299d1e41355f52b7e82dad5983e6c55005776e29cc00bc7030c44","body":"4a4059cc3c97fd9e4b144e74003b717365c3079e9f1ecb683ae8db310ca812e5","steps":[{"id":"gate","path":"steps[0]","kind":"use","block":"gate.local","about":"Runs the repo's local gate in the worktree, resuming the agent to fix a failure: this run's session, or its lane's, or the session given, such as the author's that answers a review. A scope names its steps (local-gate-1#review-2), and a pull request given has its description kept up to date by a fix.","in":{"worktree":"input.worktree","session":"input.session","scope":"input.scope","pr":"input.pr"},"with":{},"branches":[],"failure":{}},{"id":"push","path":"steps[1]","kind":"use","block":"branch.push","about":"Pushes the branch. Given the session that made the change, only one a person worked in may touch humanOnlyPaths; a scope names its step (push-review-2).","in":{"worktree":"input.worktree","branch":"input.branch","base":"input.base","committed":"input.committed","session":"input.session","scope":"input.scope"},"with":{},"branches":[],"failure":{}},{"id":"steps[2]","path":"steps[2]","kind":"return","return":"pushed","with":{"pushed":"push.pushed"}}]},"@chernabog/recipes/change.publish@0":{"version":"0.8.0","contract":"ebaa20d2cc683b38004b1f2405809c667789374d05421b6079fff24694ff7dbe","body":"2cbafaefba930b1e8ff787e9426d32b7794a62087f60e17c0dec8c1c59841790","steps":[{"id":"check","path":"steps[0]","kind":"use","block":"@chernabog/recipes/change.check@0","about":"Runs the local gate on the change and pushes the branch, in this run's session or the one given.","in":{"worktree":"input.worktree","branch":"input.branch","base":"input.base","committed":"input.committed"},"with":{},"branches":[{"outcome":"pushed","steps":[]}],"failure":{}},{"id":"opened","path":"steps[1]","kind":"use","block":"pr.open","about":"Opens the pull request for the pushed branch, ready for review, or with draft: true as a draft. It leaves the hand-off to do: issue.handOff, which asks nobody to review a draft and tells the issue a person marks it ready; pr.readyForPerson, which gives it to a person as the run's success; or pr.handToPerson and end: needs-human.","in":{"issue":"input.issue","outcome":"input.outcome","queued":"input.queued","base":"input.base","pushed":"check.pushed"},"with":{},"branches":[],"failure":{}},{"id":"steps[2]","path":"steps[2]","kind":"return","return":"opened","with":{"pr":"opened"}}]},"@chernabog/recipes/implement.attempt@0":{"version":"0.8.0","contract":"12214c4dde0a2b331c9cbcbae1f0c7cc8f40d6e3bf0ec8546e18b76b4f14298d","body":"b8c2ea44edacd4e2451d1e80879b008c88542ae5982a6ecee198b57e73f41096","steps":[{"id":"worktree","path":"steps[0]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"input.branch","base":"input.base"},"with":{},"branches":[],"failure":{}},{"id":"agent","path":"steps[1]","kind":"use","block":"agent.implement","about":"Has the agent implement the issue in the worktree and commit. It finishes done, or with questions for a person.","in":{"issue":"input.issue","worktree":"worktree","base":"input.base"},"with":{},"branches":[{"outcome":"needs-clarification","as":"asked","steps":[{"id":"steps[1].on.needs-clarification.steps[0]","path":"steps[1].on.needs-clarification.steps[0]","kind":"return","return":"questions","with":{"outcome":"asked"}}]}],"failure":{}},{"id":"published","path":"steps[2]","kind":"use","block":"@chernabog/recipes/change.publish@0","about":"Runs the local gate on the agent's change, pushes the branch and opens the pull request.","in":{"issue":"input.issue","worktree":"worktree","branch":"input.branch","base":"input.base","committed":"agent.committed","outcome":"agent.outcome","queued":"input.queued"},"with":{},"branches":[{"outcome":"opened","steps":[]}],"failure":{}},{"id":"steps[3]","path":"steps[3]","kind":"return","return":"opened","with":{"pr":"published.pr","worktree":"worktree","outcome":"agent.outcome"}}]}}};
}
