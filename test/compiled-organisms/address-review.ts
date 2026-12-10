// Generated from the flow document address-review; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import molecule_$40chernabog$2frecipes$2fchange$2echeck$400 from "./molecules/@chernabog+recipes+change.check@0.ts";

const { assemble, catalogue: atoms, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;
const catalogue = { ...atoms, "@chernabog/recipes/change.check@0": molecule_$40chernabog$2frecipes$2fchange$2echeck$400 };

export const plan = documentPlan();

export default assemble({
  subject: "changes-asked",
  gate: "usage",
  concurrency: 1,
  sources: [
    // trigger[0]
    sources["review.changesRequested"].find(),
  ],
  parks: [
    { flow: "address-review", node: "steps[10].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-fix-ci", within: "2 hours", until: (item, taken) => Effect.flatMap(subjects["changes-asked"].read(item), (trigger) => catalogue["ci.settled"].run({ "pr": trigger.pr as never })) },
  ],
  // steps
  blocks: ["pr.specGuard","review.changesAsked","author.session","author.worktree","author.consider","author.dispute","review.askArbiter","pr.handToPerson","author.address","author.checkChanged","review.scope","gate.local","branch.push","review.sayAddressed","ci.read","ci.settled","ci.withinRounds","worktree.prepare","ci.fix","review.askReviewerAgain"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["changes-asked"].read(item);

      return yield* subjects["changes-asked"].scope(trigger, { claims: false }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          // steps[0]
          const spec$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const spec = spec$passed ? (Resume.restore($taken, "spec") as never) : (yield* settle("pr.specGuard", catalogue["pr.specGuard"].run({ "pr": trigger.pr }), {"NotFound":"skip","PersonTold":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("spec", Option.none())));
          // steps[1]
          const asked$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const asked = asked$passed ? (Resume.restore($taken, "asked") as never) : (yield* settle("review.changesAsked", catalogue["review.changesAsked"].run({ "pr": trigger.pr, "reviewer": trigger.reviewer, "reviewedSha": trigger.reviewedSha }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("asked", Option.none())));
          // steps[2]
          const author$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const author = author$passed ? (Resume.restore($taken, "author") as never) : (yield* settle("author.session", catalogue["author.session"].run({ "pr": trigger.pr }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("author", Option.none())));
          // steps[3]
          const worktree$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const worktree = worktree$passed ? (Resume.restore($taken, "worktree") as never) : (yield* settle("author.worktree", catalogue["author.worktree"].run({ "branch": trigger.branch }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("worktree", Option.none())));
          // steps[4]
          const considered$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const considered = considered$passed ? (Resume.restore($taken, "considered") as never) : (yield* settle("author.consider", catalogue["author.consider"].run({ "pr": trigger.pr, "review": asked, "session": author }), {"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("considered", Option.none())));
          const considered_decline = considered$passed ? Option.none() : catalogue["author.consider"].outcomes["decline"](considered);
          if (Option.isSome(considered_decline)) {
            if (!considered$passed) {
              yield* PlanNodes.branched("considered", Option.none(), "decline");
            }
            const dispute = considered_decline.value;
            // steps[4].on.decline.steps[0]
            const replied = yield* settle("author.dispute", catalogue["author.dispute"].run({ "pr": trigger.pr, "review": asked, "dispute": dispute }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("replied", Option.none()));
            // steps[4].on.decline.steps[1]
            const arbiterAsked = yield* settle("review.askArbiter", catalogue["review.askArbiter"].run({ "pr": trigger.pr, "review": asked, "reviewer": trigger.reviewer, "dispute": replied }), {"NeedsHuman":"person","PullRequestClosed":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("arbiterAsked", Option.none()));
            const arbiterAsked_spent = catalogue["review.askArbiter"].outcomes["spent"](arbiterAsked);
            if (Option.isSome(arbiterAsked_spent)) {
              yield* PlanNodes.branched("arbiterAsked", Option.none(), "spent");
              const spentFor = arbiterAsked_spent.value;
              // steps[4].on.decline.steps[1].on.spent.steps[0]
              const disputed = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": spentFor.reason }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("disputed", Option.none()));
              // steps[4].on.decline.steps[1].on.spent.steps[1]
              yield* PlanNodes.ended("steps[4].on.decline.steps[1].on.spent.steps[1]", Option.none());
              return yield* new NeedsHuman({ reason: disputed });
            }
            // steps[4].on.decline.steps[2]
            yield* PlanNodes.ended("steps[4].on.decline.steps[2]", Option.none());
            return arbiterAsked.summary;
          }
          // steps[5]
          const addressed$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const addressed = addressed$passed ? (Resume.restore($taken, "addressed") as never) : (yield* settle("author.address", catalogue["author.address"].run({ "pr": trigger.pr, "review": asked, "session": author }), {"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("addressed", Option.none())));
          const addressed_needs_clarification = addressed$passed ? Option.none() : catalogue["author.address"].outcomes["needs-clarification"](addressed);
          if (Option.isSome(addressed_needs_clarification)) {
            if (!addressed$passed) {
              yield* PlanNodes.branched("addressed", Option.none(), "needs-clarification");
            }
            const questions = addressed_needs_clarification.value;
            // steps[5].on.needs-clarification.steps[0]
            const asking = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": questions.reason }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("asking", Option.none()));
            // steps[5].on.needs-clarification.steps[1]
            yield* PlanNodes.ended("steps[5].on.needs-clarification.steps[1]", Option.none());
            return yield* new NeedsHuman({ reason: asking });
          }
          // steps[6]
          const changed$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const changed = changed$passed ? (Resume.restore($taken, "changed") as never) : (yield* settle("author.checkChanged", catalogue["author.checkChanged"].run({ "pr": trigger.pr, "review": asked, "reviewedSha": trigger.reviewedSha, "worktree": worktree }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("changed", Option.none())));
          // steps[7]
          const scope$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const scope = scope$passed ? (Resume.restore($taken, "scope") as never) : (yield* settle("review.scope", catalogue["review.scope"].run({ "review": asked }), {}).pipe(PlanNodes.at("scope", Option.none())));
          // steps[8]
          const checked$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const checked = checked$passed ? (Resume.restoreLeaving($taken, "checked", "pushed") as never) : (yield* settle("@chernabog/recipes/change.check@0", catalogue["@chernabog/recipes/change.check@0"].run({ "worktree": worktree, "branch": trigger.branch, "base": trigger.base, "committed": addressed.committed, "session": author, "scope": scope, "pr": trigger.pr }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("checked", Option.none())));
          if (checked.$outcome !== "pushed") {
            return yield* Effect.die("unreachable: checked left pushed");
          }
          if (!checked$passed) {
            yield* PlanNodes.branched("checked", Option.none(), "pushed");
          }
          // steps[9]
          const said$passed = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"]));
          const said = said$passed ? (Resume.restore($taken, "said") as never) : (yield* settle("review.sayAddressed", catalogue["review.sayAddressed"].run({ "pr": trigger.pr, "round": asked.round, "summary": addressed.summary, "pushed": checked.pushed }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("said", Option.none())));
          // steps[10]
          const ci = yield* Effect.gen(function* () {
            let state = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"])) ? { ...{  }, ...(Resume.restore($taken, "state") as object) } : {  };
            for (let round = ($resuming && Resume.passes($taken, ["awaiting-fix-ci"], ["awaiting-fix-ci"])) ? Resume.roundOf($taken, 1) : 1; ; round++) {
              // steps[10].repeat.steps[0]
              if (Resume.resumes($taken, ["awaiting-fix-ci"])) {
                $resuming = false;
              }
              const checks$passed = ($resuming && Resume.passes($taken, [], ["awaiting-fix-ci"]));
              const checks = checks$passed ? (Resume.restore($taken, "checks") as never) : (yield* settle("ci.read", catalogue["ci.read"].run({ "pr": trigger.pr, "round": round }), {"StepFailed":"person"}).pipe(PlanNodes.at("checks", Option.some(round))));
              const checks_clear = checks$passed ? Option.none() : catalogue["ci.read"].outcomes["clear"](checks);
              if (Option.isSome(checks_clear)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "clear");
                }
                // steps[10].repeat.steps[0].on.clear.steps[0]
                return { $exit: "clear" as const, value: {  } };
              }
              const checks_pending = ($resuming && Resume.passes($taken, [], ["awaiting-fix-ci"])) ? Option.some((Resume.restore($taken, "") as never)) : checks$passed ? Option.none() : catalogue["ci.read"].outcomes["pending"](checks);
              if (Option.isSome(checks_pending)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "pending");
                }
                // steps[10].repeat.steps[0].on.pending.steps[0]
                if (Resume.expired($taken, "awaiting-fix-ci")) {
                  yield* Resume.expire("awaiting-fix-ci");
                  // steps[10].repeat.steps[0].on.pending.steps[0].expired[0]
                  const late = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": "CI didn't settle within 2 hours." }), {"Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("late", Option.some(round)));
                  // steps[10].repeat.steps[0].on.pending.steps[0].expired[1]
                  yield* PlanNodes.ended("steps[10].repeat.steps[0].on.pending.steps[0].expired[1]", Option.some(round));
                  return yield* new NeedsHuman({ reason: late });
                }
                yield* PlanNodes.ended("steps[10].repeat.steps[0].on.pending.steps[0]", Option.some(round));
                return yield* Resume.park({ flow: "address-review", node: "steps[10].repeat.steps[0].on.pending.steps[0]", phase: "awaiting-fix-ci", round: Option.some(round), carried: Resume.carry({ "round": round, "asked.round": asked.round, "scope": scope, "author": author }) });
              }
              const checks_red = checks$passed ? Option.none() : catalogue["ci.read"].outcomes["red"](checks);
              if (Option.isSome(checks_red)) {
                if (!checks$passed) {
                  yield* PlanNodes.branched("checks", Option.some(round), "red");
                }
                const failing = checks_red.value;
                // steps[10].repeat.steps[0].on.red.steps[0]
                const limit = yield* settle("ci.withinRounds", catalogue["ci.withinRounds"].run({ "round": round, "failedChecks": failing }), {"CiRoundsSpent":"person"}).pipe(PlanNodes.at("limit", Option.some(round)));
                // steps[10].repeat.steps[0].on.red.steps[1]
                const tree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": trigger.branch, "base": trigger.base, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("tree", Option.some(round)));
                // steps[10].repeat.steps[0].on.red.steps[2]
                const fixed = yield* settle("ci.fix", catalogue["ci.fix"].run({ "pr": trigger.pr, "round": round, "failedChecks": failing, "worktree": tree, "branch": trigger.branch, "base": trigger.base, "session": author, "scope": scope }), {"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("fixed", Option.some(round)));
                // steps[10].repeat.steps[0].on.red.steps[3]
                state = { ...state,  };
                continue;
              }
            }
          });
          yield* PlanNodes.branched("ci", Option.none(), ci.$exit);
          if (ci.$exit === "clear") {
            // steps[10].on.clear.steps[0]
            const again = yield* settle("review.askReviewerAgain", catalogue["review.askReviewerAgain"].run({ "pr": trigger.pr, "round": asked.round, "reviewer": trigger.reviewer }), {"NeedsHuman":"person","PullRequestClosed":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("again", Option.none()));
            // steps[10].on.clear.steps[1]
            yield* PlanNodes.ended("steps[10].on.clear.steps[1]", Option.none());
            return again;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"address-review","subject":"changes-asked","hash":"cfd603ed49255406acf04c171829296241e14f598c700c480c38e68a08d2beb0","steps":[{"id":"spec","path":"steps[0]","kind":"use","block":"pr.specGuard","about":"Hands the pull request to a person, labelled auto:needs-human with why, when it changes a behavior spec (a .feature file under test/features/) that no person approved as it stands, and the run ends needs-human. Only a person's approving review of a head with the same feature files clears it: a trusted login that isn't one of the repo's personas. Put it first in a flow that reviews, addresses or merges pull requests; pr.land's merge checks again.","in":{"pr":"trigger.pr"},"with":{},"branches":[],"failure":{"NotFound":"skip","PersonTold":"told","Skip":"skip","StepFailed":"fail"}},{"id":"asked","path":"steps[1]","kind":"use","block":"review.changesAsked","about":"Reads the review that asks for changes on the pull request: its round, from the reviewer's marker, and what the reviewer said, for the author to weigh and answer.","in":{"pr":"trigger.pr","reviewer":"trigger.reviewer","reviewedSha":"trigger.reviewedSha"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"author","path":"steps[2]","kind":"use","block":"author.session","about":"Finds the agent session that wrote the pull request's code, from the session marker the run that opened it left on it, to answer the review in. On a layer of an epic's stack it is that task's own session, not the epic run's. A pull request a person worked on with the agent reopens their session in front of them. With no marker, it is a fresh session.","in":{"pr":"trigger.pr"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"worktree","path":"steps[3]","kind":"use","block":"author.worktree","about":"Makes or reuses the worktree on the pull request's branch, and pulls it up to date.","in":{"branch":"trigger.branch"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"considered","path":"steps[4]","kind":"use","block":"author.consider","about":"Resumes the author's session with the review and asks whether it will address the findings, or decline them with its reasons. It changes nothing. A review that is the arbiter's binding list is not asked: it is addressed. Its prompt is .chernabog/prompts/consider.md, or the SDK's own.","in":{"pr":"trigger.pr","review":"asked","session":"author"},"with":{},"branches":[{"outcome":"decline","as":"dispute","steps":[{"id":"replied","path":"steps[4].on.decline.steps[0]","kind":"use","block":"author.dispute","about":"Posts the author's reasons for not addressing the review, as \"Not addressing review N:\", and gives the reason to hand the pull request to a person by. A dispute is a person's to settle: follow it with pr.handToPerson, and push nothing.","in":{"pr":"trigger.pr","review":"asked","dispute":"dispute"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"arbiterAsked","path":"steps[4].on.decline.steps[1]","kind":"use","block":"review.askArbiter","about":"Gives the author's dispute to the arbiter rather than to a person: asks the reviewer who requested the changes, trigger.reviewer, to review again, as the arbiter, which starts their re-review, and records review-asked-again with the dispute. It comes to spent, with the reason a person decides by, when the arbiter has ruled arbiterRounds times already (or 0), asking no one. Follow it with end: done.","in":{"pr":"trigger.pr","review":"asked","reviewer":"trigger.reviewer","dispute":"replied"},"with":{},"branches":[{"outcome":"spent","as":"spentFor","steps":[{"id":"disputed","path":"steps[4].on.decline.steps[1].on.spent.steps[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr","reason":"spentFor.reason"},"with":{},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[4].on.decline.steps[1].on.spent.steps[1]","path":"steps[4].on.decline.steps[1].on.spent.steps[1]","kind":"end","end":"needs-human","reason":"disputed"}]}],"failure":{"NeedsHuman":"person","PullRequestClosed":"skip","Skip":"skip","StepFailed":"person"}},{"id":"steps[4].on.decline.steps[2]","path":"steps[4].on.decline.steps[2]","kind":"end","end":"done","summary":"arbiterAsked.summary"}]}],"failure":{"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}},{"id":"addressed","path":"steps[5]","kind":"use","block":"author.address","about":"Resumes the author's session to make the changes the review asks for, and commit them. It finishes done, or with questions for a person. Its prompt is .chernabog/prompts/address.md, or the SDK's own.","in":{"pr":"trigger.pr","review":"asked","session":"author"},"with":{},"branches":[{"outcome":"needs-clarification","as":"questions","steps":[{"id":"asking","path":"steps[5].on.needs-clarification.steps[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr","reason":"questions.reason"},"with":{},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[5].on.needs-clarification.steps[1]","path":"steps[5].on.needs-clarification.steps[1]","kind":"end","end":"needs-human","reason":"asking"}]}],"failure":{"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}},{"id":"changed","path":"steps[6]","kind":"use","block":"author.checkChanged","about":"Checks the author committed something since the review, and left nothing uncommitted, which a push would leave behind. Either goes to a person.","in":{"pr":"trigger.pr","review":"asked","reviewedSha":"trigger.reviewedSha","worktree":"worktree"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"scope","path":"steps[7]","kind":"use","block":"review.scope","about":"Gives the scope the steps that answer a review carry, review-N by its round: for gate.local, branch.push and ci.fix, and the molecules over them, such as change.check.","in":{"review":"asked"},"with":{},"branches":[],"failure":{}},{"id":"checked","path":"steps[8]","kind":"use","block":"@chernabog/recipes/change.check@0","about":"Runs the local gate on the change and pushes the branch, in this run's session or the one given.","in":{"worktree":"worktree","branch":"trigger.branch","base":"trigger.base","committed":"addressed.committed","session":"author","scope":"scope","pr":"trigger.pr"},"with":{},"branches":[{"outcome":"pushed","steps":[]}],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"said","path":"steps[9]","kind":"use","block":"review.sayAddressed","about":"Comments \"Addressed review N:\" with what changed, once the fix is pushed. Follow it, once CI is through, with review.askReviewerAgain.","in":{"pr":"trigger.pr","round":"asked.round","summary":"addressed.summary","pushed":"checked.pushed"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"ci","path":"steps[10]","kind":"repeat","state":{},"steps":[{"id":"checks","path":"steps[10].repeat.steps[0]","kind":"use","block":"ci.read","about":"Reads the pull request's CI once, now, in a round of its own (ci-<round>-1), and says whether it is pending, red, with the checks that failed, or clear: green, or conflicting with its base, where CI won't run.","in":{"pr":"trigger.pr","round":"round"},"with":{},"branches":[{"outcome":"clear","steps":[{"id":"steps[10].repeat.steps[0].on.clear.steps[0]","path":"steps[10].repeat.steps[0].on.clear.steps[0]","kind":"exit","exit":"clear","with":{}}]},{"outcome":"pending","steps":[{"id":"steps[10].repeat.steps[0].on.pending.steps[0]","path":"steps[10].repeat.steps[0].on.pending.steps[0]","kind":"park","park":"awaiting-fix-ci","until":"ci.settled","within":"2 hours","carry":["round","asked.round","scope","author"],"resume":"checks","claimsAgain":false,"expired":[{"id":"late","path":"steps[10].repeat.steps[0].on.pending.steps[0].expired[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr"},"with":{"reason":"CI didn't settle within 2 hours."},"branches":[],"failure":{"Skip":"skip","StepFailed":"person"}},{"id":"steps[10].repeat.steps[0].on.pending.steps[0].expired[1]","path":"steps[10].repeat.steps[0].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"late"}]}]},{"outcome":"red","as":"failing","steps":[{"id":"limit","path":"steps[10].repeat.steps[0].on.red.steps[0]","kind":"use","block":"ci.withinRounds","about":"Fails with CiRoundsSpent once red CI has had every fix round the settings allow (ciRounds), naming the checks still failing. With round wired to its repeat's, it bounds the repeat.","in":{"round":"round","failedChecks":"failing"},"with":{},"branches":[],"failure":{"CiRoundsSpent":"person"}},{"id":"tree","path":"steps[10].repeat.steps[0].on.red.steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"trigger.branch","base":"trigger.base","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"fixed","path":"steps[10].repeat.steps[0].on.red.steps[2]","kind":"use","block":"ci.fix","about":"Has the agent fix red CI in the worktree, and pushes the fix, in steps of the round's own: in this run's session, or the session given, such as the author's that answers a review, whose steps a scope names (fix-ci-1#review-2).","in":{"pr":"trigger.pr","round":"round","failedChecks":"failing","worktree":"tree","branch":"trigger.branch","base":"trigger.base","session":"author","scope":"scope"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[10].repeat.steps[0].on.red.steps[3]","path":"steps[10].repeat.steps[0].on.red.steps[3]","kind":"next","next":{}}]}],"failure":{"StepFailed":"person"}}],"branches":[{"outcome":"clear","steps":[{"id":"again","path":"steps[10].on.clear.steps[0]","kind":"use","block":"review.askReviewerAgain","about":"Asks the reviewer who requested the changes, trigger.reviewer, to review again, which starts their re-review, and records review-asked-again. Its output is a summary, for end's summary.","in":{"pr":"trigger.pr","round":"asked.round","reviewer":"trigger.reviewer"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","PullRequestClosed":"skip","Skip":"skip","StepFailed":"person"}},{"id":"steps[10].on.clear.steps[1]","path":"steps[10].on.clear.steps[1]","kind":"end","end":"done","summary":"again"}]}]}],"molecules":{"@chernabog/recipes/change.check@0":{"version":"0.0.0","contract":"c24dc022f69299d1e41355f52b7e82dad5983e6c55005776e29cc00bc7030c44","body":"4a4059cc3c97fd9e4b144e74003b717365c3079e9f1ecb683ae8db310ca812e5","steps":[{"id":"gate","path":"steps[0]","kind":"use","block":"gate.local","about":"Runs the repo's local gate in the worktree, resuming the agent to fix a failure: this run's session, or its lane's, or the session given, such as the author's that answers a review. A scope names its steps (local-gate-1#review-2), and a pull request given has its description kept up to date by a fix.","in":{"worktree":"input.worktree","session":"input.session","scope":"input.scope","pr":"input.pr"},"with":{},"branches":[],"failure":{}},{"id":"push","path":"steps[1]","kind":"use","block":"branch.push","about":"Pushes the branch. Given the session that made the change, only one a person worked in may touch humanOnlyPaths; a scope names its step (push-review-2).","in":{"worktree":"input.worktree","branch":"input.branch","base":"input.base","committed":"input.committed","session":"input.session","scope":"input.scope"},"with":{},"branches":[],"failure":{}},{"id":"steps[2]","path":"steps[2]","kind":"return","return":"pushed","with":{"pushed":"push.pushed"}}]}}};
}
