// Generated from the flow document re-review; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import molecule_$40chernabog$2frecipes$2fpr$2elanding$400 from "./molecules/@chernabog+recipes+pr.landing@0.ts";

const { assemble, catalogue: atoms, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;
const catalogue = { ...atoms, "@chernabog/recipes/pr.landing@0": molecule_$40chernabog$2frecipes$2fpr$2elanding$400 };

export const plan = documentPlan();

export default assemble({
  subject: "pull-request",
  concurrency: 1,
  sources: [
    // trigger[0]
    sources["review.requestedAgain"].find(),
  ],
  parks: [
    { flow: "re-review", node: "steps[2].on.pending.steps[0]", phase: "merge-pending", within: "2 hours", until: (item, taken) => Effect.flatMap(subjects["pull-request"].read(item), (trigger) => catalogue["ci.settled"].run({ "pr": trigger.pr as never })) },
    { flow: "re-review", node: "steps[2].on.held.steps[1]", phase: "merge-held", within: "1 day", withinSetting: "mergeHoldTimeout", until: (item, taken) => Effect.flatMap(subjects["pull-request"].read(item), (trigger) => catalogue["pr.baseSettled"].run({ "pr": trigger.pr as never })) },
  ],
  // steps
  blocks: ["pr.specGuard","review.latestOwn","review.round","review.roundsLeft","pr.handToPerson","review.recheck","pr.ships","pr.waitingOnLayer","pr.baseRed","pr.merge","progress.advance","ci.settled","pr.sayHeld","pr.baseSettled","pr.heldTooLong"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["pull-request"].read(item);

      return yield* subjects["pull-request"].scope(trigger, { claims: false }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          // steps[0]
          const spec$passed = ($resuming && Resume.passes($taken, ["merge-pending","merge-held"], ["merge-pending","merge-held"]));
          const spec = spec$passed ? (Resume.restore($taken, "spec") as never) : (yield* settle("pr.specGuard", catalogue["pr.specGuard"].run({ "pr": trigger.pr }), {"NotFound":"skip","PersonTold":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("spec", Option.none())));
          // steps[1]
          const earlier$passed = ($resuming && Resume.passes($taken, ["merge-pending","merge-held"], ["merge-pending","merge-held"]));
          const earlier = earlier$passed ? (Resume.restore($taken, "earlier") as never) : (yield* settle("review.latestOwn", catalogue["review.latestOwn"].run({ "pr": trigger.pr }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("earlier", Option.none())));
          const earlier_none = earlier$passed ? Option.none() : catalogue["review.latestOwn"].outcomes["none"](earlier);
          if (Option.isSome(earlier_none)) {
            if (!earlier$passed) {
              yield* PlanNodes.branched("earlier", Option.none(), "none");
            }
            // steps[1].on.none.steps[0]
            const review = yield* settle("review.round", catalogue["review.round"].run({ "pr": trigger.pr, "round": 1, "role": "reviewer" }), {"NeedsHuman":"told","NotFound":"skip","PullRequestClosed":"skip","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("review", Option.none()));
            const review_approve = catalogue["review.round"].outcomes["approve"](review);
            if (Option.isSome(review_approve)) {
              yield* PlanNodes.branched("review", Option.none(), "approve");
            }
            const review_changes = catalogue["review.round"].outcomes["changes"](review);
            if (Option.isSome(review_changes)) {
              yield* PlanNodes.branched("review", Option.none(), "changes");
              // steps[1].on.none.steps[0].on.changes.steps[0]
              yield* PlanNodes.ended("steps[1].on.none.steps[0].on.changes.steps[0]", Option.none());
              return review.changesAsked;
            }
          }
          const earlier_found = earlier$passed ? Option.none() : catalogue["review.latestOwn"].outcomes["found"](earlier);
          if (Option.isSome(earlier_found)) {
            if (!earlier$passed) {
              yield* PlanNodes.branched("earlier", Option.none(), "found");
            }
            const own = earlier_found.value;
            // steps[1].on.found.steps[0]
            const rounds = yield* settle("review.roundsLeft", catalogue["review.roundsLeft"].run({ "review": own }), {}).pipe(PlanNodes.at("rounds", Option.none()));
            const rounds_exhausted = catalogue["review.roundsLeft"].outcomes["exhausted"](rounds);
            if (Option.isSome(rounds_exhausted)) {
              yield* PlanNodes.branched("rounds", Option.none(), "exhausted");
              const why = rounds_exhausted.value;
              // steps[1].on.found.steps[0].on.exhausted.steps[0]
              const capped = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": why }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("capped", Option.none()));
              // steps[1].on.found.steps[0].on.exhausted.steps[1]
              yield* PlanNodes.ended("steps[1].on.found.steps[0].on.exhausted.steps[1]", Option.none());
              return yield* new NeedsHuman({ reason: capped });
            }
            // steps[1].on.found.steps[1]
            const recheck = yield* settle("review.recheck", catalogue["review.recheck"].run({ "pr": trigger.pr, "review": own }), {"NeedsHuman":"told","NotFound":"skip","PullRequestClosed":"skip","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("recheck", Option.none()));
            const recheck_approve = catalogue["review.recheck"].outcomes["approve"](recheck);
            if (Option.isSome(recheck_approve)) {
              yield* PlanNodes.branched("recheck", Option.none(), "approve");
            }
            const recheck_changes = catalogue["review.recheck"].outcomes["changes"](recheck);
            if (Option.isSome(recheck_changes)) {
              yield* PlanNodes.branched("recheck", Option.none(), "changes");
              const open = recheck_changes.value;
              // steps[1].on.found.steps[1].on.changes.steps[0]
              const handed = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": open.reason }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("handed", Option.none()));
              // steps[1].on.found.steps[1].on.changes.steps[1]
              yield* PlanNodes.ended("steps[1].on.found.steps[1].on.changes.steps[1]", Option.none());
              return yield* new NeedsHuman({ reason: handed });
            }
          }
          // steps[2]
          if (Resume.resumes($taken, ["merge-pending"])) {
            $resuming = false;
          }
          if (Resume.resumes($taken, ["merge-held"])) {
            $resuming = false;
          }
          const land$passed = ($resuming && Resume.passes($taken, [], ["merge-pending","merge-held"]));
          const land = land$passed ? (Resume.restoreLeaving($taken, "land", "merged") as never) : (yield* settle("@chernabog/recipes/pr.landing@0", catalogue["@chernabog/recipes/pr.landing@0"].run({ "pr": trigger.pr }), {"NeedsHuman":"told","NotFound":"skip","PersonTold":"told","PullRequestClosed":"skip","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("land", Option.none())));
          const land_unshipped = land$passed ? Option.none() : catalogue["@chernabog/recipes/pr.landing@0"].outcomes["unshipped"](land);
          if (Option.isSome(land_unshipped)) {
            if (!land$passed) {
              yield* PlanNodes.branched("land", Option.none(), "unshipped");
            }
            const person = land_unshipped.value;
            // steps[2].on.unshipped.steps[0]
            const unshippedApproved = yield* settle("progress.advance", catalogue["progress.advance"].run({ "phase": "approved" }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("unshippedApproved", Option.none()));
            // steps[2].on.unshipped.steps[1]
            yield* PlanNodes.ended("steps[2].on.unshipped.steps[1]", Option.none());
            return person.summary;
          }
          const land_stacked = land$passed ? Option.none() : catalogue["@chernabog/recipes/pr.landing@0"].outcomes["stacked"](land);
          if (Option.isSome(land_stacked)) {
            if (!land$passed) {
              yield* PlanNodes.branched("land", Option.none(), "stacked");
            }
            const below = land_stacked.value;
            // steps[2].on.stacked.steps[0]
            const stackedApproved = yield* settle("progress.advance", catalogue["progress.advance"].run({ "phase": "approved" }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("stackedApproved", Option.none()));
            // steps[2].on.stacked.steps[1]
            yield* PlanNodes.ended("steps[2].on.stacked.steps[1]", Option.none());
            return below.summary;
          }
          const land_conflicts = land$passed ? Option.none() : catalogue["@chernabog/recipes/pr.landing@0"].outcomes["conflicts"](land);
          if (Option.isSome(land_conflicts)) {
            if (!land$passed) {
              yield* PlanNodes.branched("land", Option.none(), "conflicts");
            }
            const conflicting = land_conflicts.value;
            // steps[2].on.conflicts.steps[0]
            const conflictsApproved = yield* settle("progress.advance", catalogue["progress.advance"].run({ "phase": "approved" }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("conflictsApproved", Option.none()));
            // steps[2].on.conflicts.steps[1]
            yield* PlanNodes.ended("steps[2].on.conflicts.steps[1]", Option.none());
            return conflicting.summary;
          }
          const land_pending = ($resuming && Resume.passes($taken, [], ["merge-pending"])) ? Option.some((Resume.restore($taken, "running") as never)) : land$passed ? Option.none() : catalogue["@chernabog/recipes/pr.landing@0"].outcomes["pending"](land);
          if (Option.isSome(land_pending)) {
            if (!land$passed) {
              yield* PlanNodes.branched("land", Option.none(), "pending");
            }
            const running = land_pending.value;
            // steps[2].on.pending.steps[0]
            if (Resume.expired($taken, "merge-pending")) {
              yield* Resume.expire("merge-pending");
              // steps[2].on.pending.steps[0].expired[0]
              const stillRunning = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": "Its checks were still running two hours after it was approved, so the merge didn't go on." }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("stillRunning", Option.none()));
              // steps[2].on.pending.steps[0].expired[1]
              yield* PlanNodes.ended("steps[2].on.pending.steps[0].expired[1]", Option.none());
              return yield* new NeedsHuman({ reason: stillRunning });
            }
            yield* PlanNodes.ended("steps[2].on.pending.steps[0]", Option.none());
            return yield* Resume.park({ flow: "re-review", node: "steps[2].on.pending.steps[0]", phase: "merge-pending", round: Option.none(), carried: Resume.carry({  }) });
          }
          const land_held = ($resuming && Resume.passes($taken, [], ["merge-held"])) ? Option.some((Resume.restore($taken, "holding") as never)) : land$passed ? Option.none() : catalogue["@chernabog/recipes/pr.landing@0"].outcomes["held"](land);
          if (Option.isSome(land_held)) {
            if (!land$passed) {
              yield* PlanNodes.branched("land", Option.none(), "held");
            }
            const holding = land_held.value;
            // steps[2].on.held.steps[0]
            const holdSaid$passed = ($resuming && Resume.passes($taken, [], ["merge-held"]));
            const holdSaid = holdSaid$passed ? (Resume.restore($taken, "holdSaid") as never) : (yield* settle("pr.sayHeld", catalogue["pr.sayHeld"].run({ "pr": trigger.pr, "base": holding.base }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("holdSaid", Option.none())));
            // steps[2].on.held.steps[1]
            if (Resume.expired($taken, "merge-held")) {
              yield* Resume.expire("merge-held");
              // steps[2].on.held.steps[1].expired[0]
              const heldFor = yield* settle("pr.heldTooLong", catalogue["pr.heldTooLong"].run({ "pr": trigger.pr }), {}).pipe(PlanNodes.at("heldFor", Option.none()));
              // steps[2].on.held.steps[1].expired[1]
              const stayedRed = yield* settle("pr.handToPerson", catalogue["pr.handToPerson"].run({ "pr": trigger.pr, "reason": heldFor }), {"Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("stayedRed", Option.none()));
              // steps[2].on.held.steps[1].expired[2]
              yield* PlanNodes.ended("steps[2].on.held.steps[1].expired[2]", Option.none());
              return yield* new NeedsHuman({ reason: stayedRed });
            }
            yield* PlanNodes.ended("steps[2].on.held.steps[1]", Option.none());
            return yield* Resume.park({ flow: "re-review", node: "steps[2].on.held.steps[1]", phase: "merge-held", round: Option.none(), carried: Resume.carry({  }) });
          }
          if (land.$outcome !== "merged") {
            return yield* Effect.die("unreachable: land left merged");
          }
          if (!land$passed) {
            yield* PlanNodes.branched("land", Option.none(), "merged");
          }
          // steps[3]
          yield* PlanNodes.ended("steps[3]", Option.none());
          return land.summary;
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"re-review","subject":"pull-request","hash":"34b97c93a4e8ce4c1c4982b1444dbeda645e6d2f837bed5c5882667bb6856ac5","steps":[{"id":"spec","path":"steps[0]","kind":"use","block":"pr.specGuard","about":"Hands the pull request to a person, labelled auto:needs-human with why, when it changes a behavior spec (a .feature file under test/features/) that no person approved as it stands, and the run ends needs-human. Only a person's approving review of a head with the same feature files clears it: a trusted login that isn't one of the repo's personas. Put it first in a flow that reviews, addresses or merges pull requests; pr.land's merge checks again.","in":{"pr":"trigger.pr"},"with":{},"branches":[],"failure":{"NotFound":"skip","PersonTold":"told","Skip":"skip","StepFailed":"fail"}},{"id":"earlier","path":"steps[1]","kind":"use","block":"review.latestOwn","about":"Finds this persona's latest review of the pull request, from the marker on it, to resume. It comes to none when there is no review of its own with a session to resume, such as one posted before markers named their reviewer: review afresh with review.round then.","in":{"pr":"trigger.pr"},"with":{},"branches":[{"outcome":"none","steps":[{"id":"review","path":"steps[1].on.none.steps[0]","kind":"use","block":"review.round","about":"Has a fresh agent session review the pull request and post a real GitHub review.","in":{"pr":"trigger.pr"},"with":{"round":1,"role":"reviewer"},"branches":[{"outcome":"approve","steps":[]},{"outcome":"changes","steps":[{"id":"steps[1].on.none.steps[0].on.changes.steps[0]","path":"steps[1].on.none.steps[0].on.changes.steps[0]","kind":"end","end":"done","summary":"review.changesAsked"}]}],"failure":{"NeedsHuman":"told","NotFound":"skip","PullRequestClosed":"skip","Skip":"skip","StepFailed":"fail"}}]},{"outcome":"found","as":"own","steps":[{"id":"rounds","path":"steps[1].on.found.steps[0]","kind":"use","block":"review.roundsLeft","about":"Counts the re-reviews the pull request has had against reviewRounds (1 by default, set in config.yaml). It comes to exhausted when none are left, with the reason to hand the pull request to a person by, without reviewing again.","in":{"review":"own"},"with":{},"branches":[{"outcome":"exhausted","as":"why","steps":[{"id":"capped","path":"steps[1].on.found.steps[0].on.exhausted.steps[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr","reason":"why"},"with":{},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].on.found.steps[0].on.exhausted.steps[1]","path":"steps[1].on.found.steps[0].on.exhausted.steps[1]","kind":"end","end":"needs-human","reason":"capped"}]}],"failure":{}},{"id":"recheck","path":"steps[1].on.found.steps[1]","kind":"use","block":"review.recheck","about":"Resumes the reviewer's session of the earlier review with the change since, posts the next review, and comments which of the earlier review's findings are remediated and which are still open. A finding that doesn't block the merge never requests changes.","in":{"pr":"trigger.pr","review":"own"},"with":{},"branches":[{"outcome":"approve","steps":[]},{"outcome":"changes","as":"open","steps":[{"id":"handed","path":"steps[1].on.found.steps[1].on.changes.steps[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr","reason":"open.reason"},"with":{},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].on.found.steps[1].on.changes.steps[1]","path":"steps[1].on.found.steps[1].on.changes.steps[1]","kind":"end","end":"needs-human","reason":"handed"}]}],"failure":{"NeedsHuman":"told","NotFound":"skip","PullRequestClosed":"skip","Skip":"skip","StepFailed":"fail"}}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"land","path":"steps[2]","kind":"use","block":"@chernabog/recipes/pr.landing@0","about":"Merges an approved pull request when it ships, isn't waiting on the layer below, its base isn't red and its checks have settled, and says which of those stopped it.","in":{"pr":"trigger.pr"},"with":{},"branches":[{"outcome":"unshipped","as":"person","steps":[{"id":"unshippedApproved","path":"steps[2].on.unshipped.steps[0]","kind":"use","block":"progress.advance","about":"Records that the run's item has reached phase: an issue's on an issue or spec, a pull request's on a flow about one, an epic's on an epic. Use it for a team's own phase, or where a stage of the repo's own does what a block that records a phase would, so the flow that reads that phase still finds the item. chernabog recipes compile warns when a phase is read that no flow records.","in":{},"with":{"phase":"approved"},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.unshipped.steps[1]","path":"steps[2].on.unshipped.steps[1]","kind":"end","end":"done","summary":"person.summary"}]},{"outcome":"stacked","as":"below","steps":[{"id":"stackedApproved","path":"steps[2].on.stacked.steps[0]","kind":"use","block":"progress.advance","about":"Records that the run's item has reached phase: an issue's on an issue or spec, a pull request's on a flow about one, an epic's on an epic. Use it for a team's own phase, or where a stage of the repo's own does what a block that records a phase would, so the flow that reads that phase still finds the item. chernabog recipes compile warns when a phase is read that no flow records.","in":{},"with":{"phase":"approved"},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.stacked.steps[1]","path":"steps[2].on.stacked.steps[1]","kind":"end","end":"done","summary":"below.summary"}]},{"outcome":"conflicts","as":"conflicting","steps":[{"id":"conflictsApproved","path":"steps[2].on.conflicts.steps[0]","kind":"use","block":"progress.advance","about":"Records that the run's item has reached phase: an issue's on an issue or spec, a pull request's on a flow about one, an epic's on an epic. Use it for a team's own phase, or where a stage of the repo's own does what a block that records a phase would, so the flow that reads that phase still finds the item. chernabog recipes compile warns when a phase is read that no flow records.","in":{},"with":{"phase":"approved"},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.conflicts.steps[1]","path":"steps[2].on.conflicts.steps[1]","kind":"end","end":"done","summary":"conflicting.summary"}]},{"outcome":"pending","as":"running","steps":[{"id":"steps[2].on.pending.steps[0]","path":"steps[2].on.pending.steps[0]","kind":"park","park":"merge-pending","until":"ci.settled","within":"2 hours","carry":[],"resume":"land","claimsAgain":false,"expired":[{"id":"stillRunning","path":"steps[2].on.pending.steps[0].expired[0]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr"},"with":{"reason":"Its checks were still running two hours after it was approved, so the merge didn't go on."},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.pending.steps[0].expired[1]","path":"steps[2].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"stillRunning"}]}]},{"outcome":"held","as":"holding","steps":[{"id":"holdSaid","path":"steps[2].on.held.steps[0]","kind":"use","block":"pr.sayHeld","about":"Says on the pull request that its merge holds while CI on its base is red, and merges once CI there is green again.","in":{"pr":"trigger.pr","base":"holding.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.held.steps[1]","path":"steps[2].on.held.steps[1]","kind":"park","park":"merge-held","until":"pr.baseSettled","within":"mergeHoldTimeout, or 1 day","carry":[],"resume":"land","claimsAgain":false,"expired":[{"id":"heldFor","path":"steps[2].on.held.steps[1].expired[0]","kind":"use","block":"pr.heldTooLong","about":"Says why a held merge goes to a person once its park's within has passed, by how long it held: the team's setting the park reads, or its default. For a held merge's expired steps, before pr.handToPerson; outside them it says only that the merge held too long.","in":{"pr":"trigger.pr"},"with":{},"branches":[],"failure":{}},{"id":"stayedRed","path":"steps[2].on.held.steps[1].expired[1]","kind":"use","block":"pr.handToPerson","about":"Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.","in":{"pr":"trigger.pr","reason":"heldFor"},"with":{},"branches":[],"failure":{"Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.held.steps[1].expired[2]","path":"steps[2].on.held.steps[1].expired[2]","kind":"end","end":"needs-human","reason":"stayedRed"}]}]},{"outcome":"merged","steps":[]}],"failure":{"NeedsHuman":"told","NotFound":"skip","PersonTold":"told","PullRequestClosed":"skip","Skip":"skip","StepFailed":"fail"}},{"id":"steps[3]","path":"steps[3]","kind":"end","end":"done","summary":"land.summary"}],"molecules":{"@chernabog/recipes/pr.landing@0":{"version":"0.0.0","contract":"d4616a69d5abfc54fdffae9006752648a56f835d7983c9bb3c4fe104a66b0df0","body":"76c19eff2ad0ab3f5300cee6beee61f6ccf77dbf990f51fba013883fd62a8ef7","steps":[{"id":"ships","path":"steps[0]","kind":"use","block":"pr.ships","about":"Says whether chernabog may merge the pull request: only one labelled auto:ship (the repo's ship label), and never as the reviewer App. Without the label, its outcome unshipped says a person merges it.","in":{"pr":"input.pr"},"with":{},"branches":[{"outcome":"unshipped","as":"person","steps":[{"id":"steps[0].on.unshipped.steps[0]","path":"steps[0].on.unshipped.steps[0]","kind":"return","return":"unshipped","with":{"summary":"person.summary"}}]}],"failure":{}},{"id":"layer","path":"steps[1]","kind":"use","block":"pr.waitingOnLayer","about":"Says whether the pull request, a layer of a stack, waits for the layer below rather than merging: its outcome stacked says why. The epic run that stacked it merges it once the layer below has merged and it is on the base.","in":{"pr":"input.pr"},"with":{},"branches":[{"outcome":"stacked","as":"below","steps":[{"id":"steps[1].on.stacked.steps[0]","path":"steps[1].on.stacked.steps[0]","kind":"return","return":"stacked","with":{"summary":"below.summary"}}]}],"failure":{}},{"id":"base","path":"steps[2]","kind":"use","block":"pr.baseRed","about":"Says whether the pull request's merge holds for its base: with holdMergesOnBrokenBase, while CI on its base branch is red, its outcome red names the base. It holds nothing itself: the organism says so (pr.sayHeld) and parks, with pr.baseSettled as the park's until.","in":{"pr":"input.pr"},"with":{},"branches":[{"outcome":"red","as":"red","steps":[{"id":"steps[2].on.red.steps[0]","path":"steps[2].on.red.steps[0]","kind":"return","return":"held","with":{"base":"red.base"}}]}],"failure":{}},{"id":"merge","path":"steps[3]","kind":"use","block":"pr.merge","about":"Merges the pull request with every one of merge's checks: its spec guard, its checks green, the review its record keeps on its head, no humanOnlyPaths, and GitHub's rules. Merge only what pr.ships says ships. It waits for nothing: checks still running are its outcome pending, which an organism parks on until ci.settled, then merges again from the start. A base that turned red since pr.baseRed looked is its outcome held; one that conflicts with its base is its outcome conflicts, left to resolve-conflicts; any other refusal hands it to a person, saying why.","in":{"pr":"input.pr"},"with":{"method":"squash"},"branches":[{"outcome":"held","as":"turned","steps":[{"id":"steps[3].on.held.steps[0]","path":"steps[3].on.held.steps[0]","kind":"return","return":"held","with":{"base":"turned.base"}}]},{"outcome":"conflicts","as":"conflicting","steps":[{"id":"steps[3].on.conflicts.steps[0]","path":"steps[3].on.conflicts.steps[0]","kind":"return","return":"conflicts","with":{"summary":"conflicting.summary"}}]},{"outcome":"pending","as":"running","steps":[{"id":"steps[3].on.pending.steps[0]","path":"steps[3].on.pending.steps[0]","kind":"return","return":"pending","with":{"summary":"running.summary"}}]}],"failure":{}},{"id":"steps[4]","path":"steps[4]","kind":"return","return":"merged","with":{"summary":"merge.summary"}}]}}};
}
