// Generated from the flow document post-merge; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { assemble, catalogue, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;

export const plan = documentPlan();

export default assemble({
  subject: "merged",
  concurrency: 4,
  sources: [
    // trigger[0]
    sources["pr.mergedRecently"].find(),
  ],
  parks: [
    { flow: "post-merge", node: "steps[2].on.pending.steps[0]", phase: "awaiting-merge-ci", within: "2 hours", withinSetting: "ciTimeout", until: (item, taken) => Effect.flatMap(subjects["merged"].read(item), (trigger) => catalogue["merged.ciSettled"].run({ "sha": trigger.sha as never, "since": Resume.carriedAt(taken, "since") as never })) },
  ],
  // steps
  blocks: ["merged.markWatched","merged.watchSince","merged.readCi","merged.ciSettled","merged.stayedPending","merged.redBefore","merged.closesFollowUp","merged.failureDetails","merged.fileFollowUp","merged.linkFollowUp"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["merged"].read(item);

      return yield* subjects["merged"].scope(trigger, { claims: false }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          // steps[0]
          const watching$passed = ($resuming && Resume.passes($taken, ["awaiting-merge-ci"], ["awaiting-merge-ci"]));
          const watching = watching$passed ? (Resume.restore($taken, "watching") as never) : (yield* settle("merged.markWatched", catalogue["merged.markWatched"].run({ "pr": trigger.pr, "sha": trigger.sha, "base": trigger.base }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("watching", Option.none())));
          // steps[1]
          const since$passed = ($resuming && Resume.passes($taken, ["awaiting-merge-ci"], ["awaiting-merge-ci"]));
          const since = since$passed ? (Resume.restore($taken, "since") as never) : (yield* settle("merged.watchSince", catalogue["merged.watchSince"].run({  }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("since", Option.none())));
          // steps[2]
          if (Resume.resumes($taken, ["awaiting-merge-ci"])) {
            $resuming = false;
          }
          const ci$passed = ($resuming && Resume.passes($taken, [], ["awaiting-merge-ci"]));
          const ci = ci$passed ? (Resume.restore($taken, "ci") as never) : (yield* settle("merged.readCi", catalogue["merged.readCi"].run({ "pr": trigger.pr, "sha": trigger.sha, "base": trigger.base, "since": since }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("ci", Option.none())));
          const ci_pending = ($resuming && Resume.passes($taken, [], ["awaiting-merge-ci"])) ? Option.some((Resume.restore($taken, "") as never)) : ci$passed ? Option.none() : catalogue["merged.readCi"].outcomes["pending"](ci);
          if (Option.isSome(ci_pending)) {
            if (!ci$passed) {
              yield* PlanNodes.branched("ci", Option.none(), "pending");
            }
            // steps[2].on.pending.steps[0]
            if (Resume.expired($taken, "awaiting-merge-ci")) {
              yield* Resume.expire("awaiting-merge-ci");
              // steps[2].on.pending.steps[0].expired[0]
              const late = yield* settle("merged.stayedPending", catalogue["merged.stayedPending"].run({ "pr": trigger.pr, "sha": trigger.sha, "base": trigger.base }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("late", Option.none()));
              // steps[2].on.pending.steps[0].expired[1]
              yield* PlanNodes.ended("steps[2].on.pending.steps[0].expired[1]", Option.none());
              return yield* new NeedsHuman({ reason: late });
            }
            yield* PlanNodes.ended("steps[2].on.pending.steps[0]", Option.none());
            return yield* Resume.park({ flow: "post-merge", node: "steps[2].on.pending.steps[0]", phase: "awaiting-merge-ci", round: Option.none(), carried: Resume.carry({ "since": since, "trigger.sha": trigger.sha }) });
          }
          const ci_none = ci$passed ? Option.none() : catalogue["merged.readCi"].outcomes["none"](ci);
          if (Option.isSome(ci_none)) {
            if (!ci$passed) {
              yield* PlanNodes.branched("ci", Option.none(), "none");
            }
            const quiet = ci_none.value;
            // steps[2].on.none.steps[0]
            yield* PlanNodes.ended("steps[2].on.none.steps[0]", Option.none());
            return quiet.summary;
          }
          const ci_green = ci$passed ? Option.none() : catalogue["merged.readCi"].outcomes["green"](ci);
          if (Option.isSome(ci_green)) {
            if (!ci$passed) {
              yield* PlanNodes.branched("ci", Option.none(), "green");
            }
            const passed = ci_green.value;
            // steps[2].on.green.steps[0]
            yield* PlanNodes.ended("steps[2].on.green.steps[0]", Option.none());
            return passed.summary;
          }
          const ci_red = ci$passed ? Option.none() : catalogue["merged.readCi"].outcomes["red"](ci);
          if (Option.isSome(ci_red)) {
            if (!ci$passed) {
              yield* PlanNodes.branched("ci", Option.none(), "red");
            }
            const red = ci_red.value;
            // steps[2].on.red.steps[0]
            const before = yield* settle("merged.redBefore", catalogue["merged.redBefore"].run({ "pr": trigger.pr, "sha": trigger.sha }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("before", Option.none()));
            const before_already_red = catalogue["merged.redBefore"].outcomes["already-red"](before);
            if (Option.isSome(before_already_red)) {
              yield* PlanNodes.branched("before", Option.none(), "already-red");
              const already = before_already_red.value;
              // steps[2].on.red.steps[0].on.already-red.steps[0]
              yield* PlanNodes.ended("steps[2].on.red.steps[0].on.already-red.steps[0]", Option.none());
              return already.summary;
            }
            // steps[2].on.red.steps[1]
            const closes = yield* settle("merged.closesFollowUp", catalogue["merged.closesFollowUp"].run({ "issue": trigger.issue }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("closes", Option.none()));
            // steps[2].on.red.steps[2]
            const failed = yield* settle("merged.failureDetails", catalogue["merged.failureDetails"].run({ "ci": red }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("failed", Option.none()));
            // steps[2].on.red.steps[3]
            const filed = yield* settle("merged.fileFollowUp", catalogue["merged.fileFollowUp"].run({ "pr": trigger.pr, "url": trigger.url, "title": trigger.title, "sha": trigger.sha, "base": trigger.base, "ci": red, "details": failed.details, "fixed": closes.fixed }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("filed", Option.none()));
            // steps[2].on.red.steps[4]
            const linked = yield* settle("merged.linkFollowUp", catalogue["merged.linkFollowUp"].run({ "pr": trigger.pr, "sha": trigger.sha, "base": trigger.base, "followUp": filed, "fixed": closes.fixed }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("linked", Option.none()));
            // steps[2].on.red.steps[5]
            yield* PlanNodes.ended("steps[2].on.red.steps[5]", Option.none());
            return linked;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"post-merge","subject":"merged","hash":"6dbab55212554f2822ca4b4f26f051f1c741a93c431291d8e68622e7a06524aa","steps":[{"id":"watching","path":"steps[0]","kind":"use","block":"merged.markWatched","about":"Records the merged pull request's watched phase, with its merge commit (mark-watched), and comments on it that a run is watching CI on that commit. pr.mergedRecently leaves a pull request recorded watched alone, so each merge is watched once.","in":{"pr":"trigger.pr","sha":"trigger.sha","base":"trigger.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"since","path":"steps[1]","kind":"use","block":"merged.watchSince","about":"Reads the noCiGrace and ciTimeout settings (watch-limits), then says when the watch of the merge commit began, as ISO text (watch-since), for merged.readCi and merged.ciSettled to count noCiGrace and ciTimeout from, and for a park to carry.","in":{},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"ci","path":"steps[2]","kind":"use","block":"merged.readCi","about":"Reads push CI on the merge commit once (ci-1), by the noCiGrace and ciTimeout settings, and never waits: pending while there is time left, none when no CI run started within noCiGrace (10 minutes by default), green or red. Still pending after ciTimeout, the run ends needing a person. Both count from when the watch began. Any end but pending records the pull request watched again if a park left it awaiting-merge-ci (watch-ended). Only push runs count.","in":{"pr":"trigger.pr","sha":"trigger.sha","base":"trigger.base","since":"since"},"with":{},"branches":[{"outcome":"pending","steps":[{"id":"steps[2].on.pending.steps[0]","path":"steps[2].on.pending.steps[0]","kind":"park","park":"awaiting-merge-ci","until":"merged.ciSettled","within":"ciTimeout, or 2 hours","carry":["since","trigger.sha"],"resume":"ci","claimsAgain":false,"expired":[{"id":"late","path":"steps[2].on.pending.steps[0].expired[0]","kind":"use","block":"merged.stayedPending","about":"Ends the watch of a merge commit whose push CI stayed pending past ciTimeout (watch-ended), and stops the run for a person, saying so: a park's expired.","in":{"pr":"trigger.pr","sha":"trigger.sha","base":"trigger.base"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.pending.steps[0].expired[1]","path":"steps[2].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"late"}]}]},{"outcome":"none","as":"quiet","steps":[{"id":"steps[2].on.none.steps[0]","path":"steps[2].on.none.steps[0]","kind":"end","end":"done","summary":"quiet.summary"}]},{"outcome":"green","as":"passed","steps":[{"id":"steps[2].on.green.steps[0]","path":"steps[2].on.green.steps[0]","kind":"end","end":"done","summary":"passed.summary"}]},{"outcome":"red","as":"red","steps":[{"id":"before","path":"steps[2].on.red.steps[0]","kind":"use","block":"merged.redBefore","about":"Reads push CI on the merge commit's first parent, the base branch as it was before the merge (ci-before-merge). Comes to already-red when it was red there too: the merge didn't break it. The commit before may still be running CI, which reads as not red.","in":{"pr":"trigger.pr","sha":"trigger.sha"},"with":{},"branches":[{"outcome":"already-red","as":"already","steps":[{"id":"steps[2].on.red.steps[0].on.already-red.steps[0]","path":"steps[2].on.red.steps[0].on.already-red.steps[0]","kind":"end","end":"done","summary":"already.summary"}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"closes","path":"steps[2].on.red.steps[1]","kind":"use","block":"merged.closesFollowUp","about":"Whether the issue the merged pull request closes is itself a follow-up of a red merge, by its hidden marker (chernabog-post-merge) (closes-follow-up). Its output is that issue, or none, for merged.fileFollowUp and merged.linkFollowUp: a red merge of a follow-up's own fix goes to a person, not to another follow-up.","in":{"issue":"trigger.issue"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"failed","path":"steps[2].on.red.steps[2]","kind":"use","block":"merged.failureDetails","about":"Each failed run's link and the tail of its failed jobs' logs (failure-details), for merged.fileFollowUp.","in":{"ci":"red"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"filed","path":"steps[2].on.red.steps[3]","kind":"use","block":"merged.fileFollowUp","about":"Files an issue, CI is red on <base> after #<n> merged, linking the merged pull request, the merge commit and each failed run with the tail of its log, with acceptance criteria for the fix (file-follow-up). It is labelled auto:eligible so implement takes it, or recorded with-person, which projects auto:needs-human, when the pull request was a follow-up's own fix. Its body carries a hidden marker with the merge commit's sha (chernabog-post-merge): a run that resumes after filing finds that issue among the ones the persona opened lately and files no other.","in":{"pr":"trigger.pr","url":"trigger.url","title":"trigger.title","sha":"trigger.sha","base":"trigger.base","ci":"red","details":"failed.details","fixed":"closes.fixed"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"linked","path":"steps[2].on.red.steps[4]","kind":"use","block":"merged.linkFollowUp","about":"Comments on the merged pull request that CI went red on its merge commit, linking the follow-up. Its output is a summary, for end's summary.","in":{"pr":"trigger.pr","sha":"trigger.sha","base":"trigger.base","followUp":"filed","fixed":"closes.fixed"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[2].on.red.steps[5]","path":"steps[2].on.red.steps[5]","kind":"end","end":"done","summary":"linked"}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}}]};
}
