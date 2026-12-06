// Generated from the flow document plan; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { assemble, catalogue, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;

export const plan = documentPlan();

export default assemble({
  subject: "spec",
  gate: "usage",
  concurrency: 1,
  sources: [
    // trigger[0]
    sources["plan.queued"].find(),
  ],
  parks: [
    { flow: "plan", node: "steps[1].repeat.steps[3].on.pending.steps[0]", phase: "proposed", within: "14 days", until: (item, taken) => Effect.flatMap(subjects["spec"].read(item), (trigger) => catalogue["plan.answerSettled"].run({ "issue": trigger.issue as never, "round": Resume.carriedAt(taken, "round") as never })) },
  ],
  // steps
  blocks: ["issue.claim","rounds.within","plan.draft","plan.propose","plan.readAnswer","plan.answerSettled","plan.unanswered","plan.changesAsked","plan.doneDrafting","plan.askClarification","plan.create","plan.becomeEpic"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["spec"].read(item);

      return yield* subjects["spec"].scope(trigger, { claims: true }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          if (Option.isSome($taken)) {
            yield* Resume.claimAgainKeeping([]);
          }
          // steps[0]
          const claim$passed = ($resuming && Resume.passes($taken, ["proposed"], ["proposed"]));
          const claim = claim$passed ? (Resume.restore($taken, "claim") as never) : (yield* settle("issue.claim", catalogue["issue.claim"].run({ "issue": trigger.issue, "queued": trigger.queued }), {"PersonTold":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("claim", Option.none())));
          // steps[1]
          const rounds = yield* Effect.gen(function* () {
            let state = ($resuming && Resume.passes($taken, ["proposed"], ["proposed"])) ? { ...{ "changes": loopStates["plan.changes"](item) }, ...(Resume.restore($taken, "state") as object) } : { "changes": loopStates["plan.changes"](item) };
            for (let round = ($resuming && Resume.passes($taken, ["proposed"], ["proposed"])) ? Resume.roundOf($taken, 1) : 1; ; round++) {
              // steps[1].repeat.steps[0]
              const limit$passed = ($resuming && Resume.passes($taken, ["proposed"], ["proposed"]));
              const limit = limit$passed ? (Resume.restore($taken, "limit") as never) : (yield* settle("rounds.within", catalogue["rounds.within"].run({ "round": round, "most": 5 }), {"RoundsSpent":"person"}).pipe(PlanNodes.at("limit", Option.some(round))));
              // steps[1].repeat.steps[1]
              const drafted$passed = ($resuming && Resume.passes($taken, ["proposed"], ["proposed"]));
              const drafted = drafted$passed ? (Resume.restore($taken, "drafted") as never) : (yield* settle("plan.draft", catalogue["plan.draft"].run({ "issue": trigger.issue, "round": round, "changes": state.changes }), {"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("drafted", Option.some(round))));
              const drafted_needs_clarification = drafted$passed ? Option.none() : catalogue["plan.draft"].outcomes["needs-clarification"](drafted);
              if (Option.isSome(drafted_needs_clarification)) {
                if (!drafted$passed) {
                  yield* PlanNodes.branched("drafted", Option.some(round), "needs-clarification");
                }
                const questions = drafted_needs_clarification.value;
                // steps[1].repeat.steps[1].on.needs-clarification.steps[0]
                return { $exit: "questions" as const, value: { "draft": questions } };
              }
              // steps[1].repeat.steps[2]
              const proposed$passed = ($resuming && Resume.passes($taken, ["proposed"], ["proposed"]));
              const proposed = proposed$passed ? (Resume.restore($taken, "proposed") as never) : (yield* settle("plan.propose", catalogue["plan.propose"].run({ "issue": trigger.issue, "round": round, "draft": drafted.draft }), {"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("proposed", Option.some(round))));
              // steps[1].repeat.steps[3]
              if (Resume.resumes($taken, ["proposed"])) {
                $resuming = false;
              }
              const answer$passed = ($resuming && Resume.passes($taken, [], ["proposed"]));
              const answer = answer$passed ? (Resume.restore($taken, "answer") as never) : (yield* settle("plan.readAnswer", catalogue["plan.readAnswer"].run({ "issue": trigger.issue, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("answer", Option.some(round))));
              const answer_pending = ($resuming && Resume.passes($taken, [], ["proposed"])) ? Option.some((Resume.restore($taken, "") as never)) : answer$passed ? Option.none() : catalogue["plan.readAnswer"].outcomes["pending"](answer);
              if (Option.isSome(answer_pending)) {
                if (!answer$passed) {
                  yield* PlanNodes.branched("answer", Option.some(round), "pending");
                }
                // steps[1].repeat.steps[3].on.pending.steps[0]
                if (Resume.expired($taken, "proposed")) {
                  yield* Resume.expire("proposed");
                  // steps[1].repeat.steps[3].on.pending.steps[0].expired[0]
                  const unanswered = yield* settle("plan.unanswered", catalogue["plan.unanswered"].run({ "issue": trigger.issue }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("unanswered", Option.some(round)));
                  // steps[1].repeat.steps[3].on.pending.steps[0].expired[1]
                  yield* PlanNodes.ended("steps[1].repeat.steps[3].on.pending.steps[0].expired[1]", Option.some(round));
                  return yield* new NeedsHuman({ reason: unanswered });
                }
                yield* PlanNodes.ended("steps[1].repeat.steps[3].on.pending.steps[0]", Option.some(round));
                return yield* Resume.park({ flow: "plan", node: "steps[1].repeat.steps[3].on.pending.steps[0]", phase: "proposed", round: Option.some(round), carried: Resume.carry({ "round": round, "state.changes": state.changes }) });
              }
              const answer_approved = answer$passed ? Option.none() : catalogue["plan.readAnswer"].outcomes["approved"](answer);
              if (Option.isSome(answer_approved)) {
                if (!answer$passed) {
                  yield* PlanNodes.branched("answer", Option.some(round), "approved");
                }
                const approval = answer_approved.value;
                // steps[1].repeat.steps[3].on.approved.steps[0]
                return { $exit: "approved" as const, value: { "plan": approval.plan, "approved": approval.approved } };
              }
              const answer_changes = answer$passed ? Option.none() : catalogue["plan.readAnswer"].outcomes["changes"](answer);
              if (Option.isSome(answer_changes)) {
                if (!answer$passed) {
                  yield* PlanNodes.branched("answer", Option.some(round), "changes");
                }
                // steps[1].repeat.steps[3].on.changes.steps[0]
                const asked = yield* settle("plan.changesAsked", catalogue["plan.changesAsked"].run({ "issue": trigger.issue, "round": round }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("asked", Option.some(round)));
                // steps[1].repeat.steps[3].on.changes.steps[1]
                state = { ...state, "changes": asked.changes };
                continue;
              }
            }
          });
          yield* PlanNodes.branched("rounds", Option.none(), rounds.$exit);
          if (rounds.$exit === "questions") {
            const asked = rounds.value;
            // steps[1].on.questions.steps[0]
            const cleared = yield* settle("plan.doneDrafting", catalogue["plan.doneDrafting"].run({ "issue": trigger.issue }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("cleared", Option.none()));
            // steps[1].on.questions.steps[1]
            const posted = yield* settle("plan.askClarification", catalogue["plan.askClarification"].run({ "issue": trigger.issue, "draft": asked.draft }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("posted", Option.none()));
            // steps[1].on.questions.steps[2]
            yield* PlanNodes.ended("steps[1].on.questions.steps[2]", Option.none());
            return yield* new NeedsHuman({ reason: posted });
          }
          if (rounds.$exit === "approved") {
            const approval = rounds.value;
            // steps[1].on.approved.steps[0]
            const created = yield* settle("plan.create", catalogue["plan.create"].run({ "issue": trigger.issue, "plan": approval.plan, "approved": approval.approved }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("created", Option.none()));
            // steps[1].on.approved.steps[1]
            const epic = yield* settle("plan.becomeEpic", catalogue["plan.becomeEpic"].run({ "issue": trigger.issue, "plan": approval.plan, "created": created.created }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("epic", Option.none()));
            // steps[1].on.approved.steps[2]
            const cleaned = yield* settle("plan.doneDrafting", catalogue["plan.doneDrafting"].run({ "issue": trigger.issue }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("cleaned", Option.none()));
            // steps[1].on.approved.steps[3]
            yield* PlanNodes.ended("steps[1].on.approved.steps[3]", Option.none());
            return epic;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"plan","subject":"spec","hash":"d4759fc10d62a602a30f089542936b56fcc59c7e756060ffd363a7c4101198ae","steps":[{"id":"claim","path":"steps[0]","kind":"use","block":"issue.claim","about":"Claims the issue, so only this run works on it, and settles its branch and base. With adopt, takes on an open pull request that already closes the issue instead.","in":{"issue":"trigger.issue","queued":"trigger.queued"},"with":{},"branches":[],"failure":{"PersonTold":"told","Skip":"skip","StepFailed":"fail"}},{"id":"rounds","path":"steps[1]","kind":"repeat","state":{"changes":"plan.changes"},"steps":[{"id":"limit","path":"steps[1].repeat.steps[0]","kind":"use","block":"rounds.within","about":"Fails with RoundsSpent once the round passes `most`. With round wired to its repeat's on every way to next, it bounds the repeat.","in":{"round":"round"},"with":{"most":5},"branches":[],"failure":{"RoundsSpent":"person"}},{"id":"drafted","path":"steps[1].repeat.steps[1]","kind":"use","block":"plan.draft","about":"Has the agent read the spec and the code, in a read-only checkout of the base branch, and propose the tasks it splits into: each a title, a body, a kind (auto for an agent, hybrid for a person with an agent, human for a person) and the tasks that block it. The plan is checked in code: at least one task and at most planNodes, keys that are lowercase letters, digits and dashes, no key twice and none named verify, a known kind, a title, blockers that are tasks, and no cycle. A plan that fails goes back to the agent with what's wrong, up to planRounds times, and then to a person. The agent may answer with questions instead. Given what a person asked to change, it drafts the plan again with that.","in":{"issue":"trigger.issue","round":"round","changes":"state.changes"},"with":{},"branches":[{"outcome":"needs-clarification","as":"questions","steps":[{"id":"steps[1].repeat.steps[1].on.needs-clarification.steps[0]","path":"steps[1].repeat.steps[1].on.needs-clarification.steps[0]","kind":"exit","exit":"questions","with":{"draft":"questions"}}]}],"failure":{"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}},{"id":"proposed","path":"steps[1].repeat.steps[2]","kind":"use","block":"plan.propose","about":"Posts the plan on the spec as a comment: its summary, a Mermaid graph of which task blocks which, each task folded, and how to answer it. It adds a verify task last, for a person, blocked by every other, that checks the work against the spec's acceptance criteria. It records the spec's proposed phase, waiting on a person, which projects auto:plan-proposed, with the plan as a blob beside the round: the record, not the comment, is the plan plan.create makes.","in":{"issue":"trigger.issue","round":"round","draft":"drafted.draft"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NotFound":"skip","Skip":"skip","StepFailed":"person"}},{"id":"answer","path":"steps[1].repeat.steps[3]","kind":"use","block":"plan.readAnswer","about":"Reads a person's answer to the posted plan once, and never waits (plan-answer-<round>): approved when the spec carries auto:plan-approved, with the plan the spec's record keeps (posted-plan-<round>); changes when a member of the repo commented on it since; pending while neither, for a park on proposed with plan.answerSettled as its until. A spec closed or handed to a person meanwhile raises Skip.","in":{"issue":"trigger.issue","round":"round"},"with":{},"branches":[{"outcome":"pending","steps":[{"id":"steps[1].repeat.steps[3].on.pending.steps[0]","path":"steps[1].repeat.steps[3].on.pending.steps[0]","kind":"park","park":"proposed","until":"plan.answerSettled","within":"14 days","carry":["round","state.changes"],"resume":"answer","claimsAgain":true,"expired":[{"id":"unanswered","path":"steps[1].repeat.steps[3].on.pending.steps[0].expired[0]","kind":"use","block":"plan.unanswered","about":"Hands the spec to a person, since nobody answered the posted plan within the park's within: removes the plan's checkout and records it with a person (needs-human), saying so. A park's expired: its output is the reason to end with, end: needs-human.","in":{"issue":"trigger.issue"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[1].repeat.steps[3].on.pending.steps[0].expired[1]","path":"steps[1].repeat.steps[3].on.pending.steps[0].expired[1]","kind":"end","end":"needs-human","reason":"unanswered"}]}]},{"outcome":"approved","as":"approval","steps":[{"id":"steps[1].repeat.steps[3].on.approved.steps[0]","path":"steps[1].repeat.steps[3].on.approved.steps[0]","kind":"exit","exit":"approved","with":{"plan":"approval.plan","approved":"approval.approved"}}]},{"outcome":"changes","steps":[{"id":"asked","path":"steps[1].repeat.steps[3].on.changes.steps[0]","kind":"use","block":"plan.changesAsked","about":"Reads what a person asked to change of the plan, from the comments of the repo's members since it was posted. Its changes go to the next round, with next: { changes: <this step>.changes }.","in":{"issue":"trigger.issue","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[1].repeat.steps[3].on.changes.steps[1]","path":"steps[1].repeat.steps[3].on.changes.steps[1]","kind":"next","next":{"changes":"asked.changes"}}]}],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}}],"branches":[{"outcome":"questions","as":"asked","steps":[{"id":"cleared","path":"steps[1].on.questions.steps[0]","kind":"use","block":"plan.doneDrafting","about":"Removes the read-only checkout the agent drafted the plan in, before the run ends: as an epic, or with the agent's questions. A failure going to a person removes it too. A failure of its own fails the run.","in":{"issue":"trigger.issue"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"posted","path":"steps[1].on.questions.steps[1]","kind":"use","block":"plan.askClarification","about":"Posts the agent's questions on the spec, records it asked-questions, which projects auto:needs-clarification, and says to answer them and apply auto:plan again. Its output is the reason to end with: end: needs-human, and the run lets the claim go. A failure of its own fails the run.","in":{"issue":"trigger.issue","draft":"asked.draft"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].on.questions.steps[2]","path":"steps[1].on.questions.steps[2]","kind":"end","end":"needs-human","reason":"posted"}]},{"outcome":"approved","as":"approval","steps":[{"id":"created","path":"steps[1].on.approved.steps[0]","kind":"use","block":"plan.create","about":"Makes each task of the approved plan an issue and a sub-issue of the spec, links each to the tasks that block it, and only then queues them by kind: auto:eligible for auto, a with-person record, which projects auto:needs-human, for human, nothing for hybrid,, so no flow picks one up before its blockers are linked. A task's issue made before a crash is found by its marker, not made twice.","in":{"issue":"trigger.issue","plan":"approval.plan","approved":"approval.approved"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"epic","path":"steps[1].on.approved.steps[1]","kind":"use","block":"plan.becomeEpic","about":"Labels the spec auto:epic, which the epic flow picks up, and takes auto:plan-approved off it; its became-epic record takes the rest of its status labels off. It deletes its branch, and says which issue each task became.","in":{"issue":"trigger.issue","plan":"approval.plan","created":"created.created"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"cleaned","path":"steps[1].on.approved.steps[2]","kind":"use","block":"plan.doneDrafting","about":"Removes the read-only checkout the agent drafted the plan in, before the run ends: as an epic, or with the agent's questions. A failure going to a person removes it too. A failure of its own fails the run.","in":{"issue":"trigger.issue"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].on.approved.steps[3]","path":"steps[1].on.approved.steps[3]","kind":"end","end":"done","summary":"epic"}]}]}]};
}
