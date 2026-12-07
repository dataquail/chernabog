// Generated from the flow document epic; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes, Resume } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { assemble, catalogue, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;

export const plan = documentPlan();

export default assemble({
  subject: "epic",
  gate: "usage",
  concurrency: 1,
  sources: [
    // trigger[0]
    sources["epic.queued"].find(),
  ],
  parks: [
    { flow: "epic", node: "steps[3].repeat.steps[9].on.none.steps[1]", phase: "waiting", within: "30 days", withinSetting: "waitWithin", until: (item, taken) => Effect.flatMap(subjects["epic"].read(item), (trigger) => catalogue["epic.waitSettled"].run({ "epic": trigger.epic as never })) },
  ],
  // steps
  blocks: ["epic.claim","epic.ships","epic.atOnce","rounds.within","epic.progress","epic.postStatus","epic.noteWaits","epic.finished","stack.carryUp","stack.land","epic.settleCi","epic.startable","epic.recordWaiting","epic.waitSettled","epic.waitedTooLong","issue.claim","worktree.prepare","agent.implement","issue.askClarification","issue.releaseClaim","gate.local","stack.publish","ci.waitAndFix","issue.handOff","epic.recordEndings"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["epic"].read(item);

      return yield* subjects["epic"].scope(trigger, { claims: true }, (failureContext) =>
        Effect.gen(function* () {
          const $taken = Resume.takenUp(item);
          let $resuming = true;
          if (Option.isSome($taken)) {
            yield* Resume.claimAgainKeeping([]);
          }
          // steps[0]
          const claimed$passed = ($resuming && Resume.passes($taken, ["waiting"], ["waiting"]));
          const claimed = claimed$passed ? (Resume.restore($taken, "claimed") as never) : (yield* settle("epic.claim", catalogue["epic.claim"].run({ "epic": trigger.epic }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("claimed", Option.none())));
          // steps[1]
          const ships$passed = ($resuming && Resume.passes($taken, ["waiting"], ["waiting"]));
          const ships = ships$passed ? (Resume.restore($taken, "ships") as never) : (yield* settle("epic.ships", catalogue["epic.ships"].run({  }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("ships", Option.none())));
          // steps[2]
          const howMany$passed = ($resuming && Resume.passes($taken, ["waiting"], ["waiting"]));
          const howMany = howMany$passed ? (Resume.restore($taken, "howMany") as never) : (yield* settle("epic.atOnce", catalogue["epic.atOnce"].run({  }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("howMany", Option.none())));
          // steps[3]
          if (Resume.resumes($taken, ["waiting"])) {
            $resuming = false;
          }
          const rounds = yield* Effect.gen(function* () {
            let state = ($resuming && Resume.passes($taken, [], ["waiting"])) ? { ...{ "tasks": loopStates["epic.tasks"](item), "stack": loopStates["stack.upkeep"](item) }, ...(Resume.restore($taken, "state") as object) } : { "tasks": loopStates["epic.tasks"](item), "stack": loopStates["stack.upkeep"](item) };
            for (let round = ($resuming && Resume.passes($taken, [], ["waiting"])) ? Resume.roundOf($taken, 1) : 1; ; round++) {
              // steps[3].repeat.steps[0]
              const limit$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const limit = limit$passed ? (Resume.restore($taken, "limit") as never) : (yield* settle("rounds.within", catalogue["rounds.within"].run({ "round": round, "most": 200 }), {"RoundsSpent":"person"}).pipe(PlanNodes.at("limit", Option.some(round))));
              // steps[3].repeat.steps[1]
              const progress$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const progress = progress$passed ? (Resume.restore($taken, "progress") as never) : (yield* settle("epic.progress", catalogue["epic.progress"].run({ "epic": trigger.epic, "round": round }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("progress", Option.some(round))));
              // steps[3].repeat.steps[2]
              const status$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const status = status$passed ? (Resume.restore($taken, "status") as never) : (yield* settle("epic.postStatus", catalogue["epic.postStatus"].run({ "epic": trigger.epic, "round": round, "progress": progress }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("status", Option.some(round))));
              // steps[3].repeat.steps[3]
              const noted$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const noted = noted$passed ? (Resume.restore($taken, "noted") as never) : (yield* settle("epic.noteWaits", catalogue["epic.noteWaits"].run({ "progress": progress, "tasks": state.tasks }), {}).pipe(PlanNodes.at("noted", Option.some(round))));
              // steps[3].repeat.steps[4]
              const closed$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const closed = closed$passed ? (Resume.restore($taken, "closed") as never) : (yield* settle("epic.finished", catalogue["epic.finished"].run({ "epic": trigger.epic, "round": round, "progress": progress }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("closed", Option.some(round))));
              const closed_finished = closed$passed ? Option.none() : catalogue["epic.finished"].outcomes["finished"](closed);
              if (Option.isSome(closed_finished)) {
                if (!closed$passed) {
                  yield* PlanNodes.branched("closed", Option.some(round), "finished");
                }
                const summary = closed_finished.value;
                // steps[3].repeat.steps[4].on.finished.steps[0]
                yield* PlanNodes.ended("steps[3].repeat.steps[4].on.finished.steps[0]", Option.some(round));
                return { $end: "done" as const, summary: summary };
              }
              // steps[3].repeat.steps[5]
              const carried$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const carried = carried$passed ? (Resume.restore($taken, "carried") as never) : (yield* settle("stack.carryUp", catalogue["stack.carryUp"].run({ "epic": trigger.epic, "round": round, "progress": progress, "stack": state.stack }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("carried", Option.some(round))));
              const carried_moved = carried$passed ? Option.none() : catalogue["stack.carryUp"].outcomes["moved"](carried);
              if (Option.isSome(carried_moved)) {
                if (!carried$passed) {
                  yield* PlanNodes.branched("carried", Option.some(round), "moved");
                }
                const moved = carried_moved.value;
                // steps[3].repeat.steps[5].on.moved.steps[0]
                state = { ...state, "tasks": noted.tasks, "stack": moved };
                continue;
              }
              // steps[3].repeat.steps[6]
              const landed$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const landed = landed$passed ? (Resume.restore($taken, "landed") as never) : (ships.value === true ? Option.some(yield* settle("stack.land", catalogue["stack.land"].run({ "round": round, "progress": progress, "stack": carried.stack }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("landed", Option.some(round)))) : Option.none());
              const landed_moved = landed$passed ? Option.none() : Option.flatMap(landed, catalogue["stack.land"].outcomes["moved"]);
              if (Option.isSome(landed_moved)) {
                if (!landed$passed) {
                  yield* PlanNodes.branched("landed", Option.some(round), "moved");
                }
                const moved = landed_moved.value;
                // steps[3].repeat.steps[6].on.moved.steps[0]
                state = { ...state, "tasks": noted.tasks, "stack": moved };
                continue;
              }
              // steps[3].repeat.steps[7]
              const latest$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const latest = latest$passed ? (Resume.restore($taken, "latest") as never) : (Option.getOrElse(landed, () => carried));
              // steps[3].repeat.steps[8]
              const settled$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const settled = settled$passed ? (Resume.restore($taken, "settled") as never) : (yield* settle("epic.settleCi", catalogue["epic.settleCi"].run({ "epic": trigger.epic, "round": round, "tasks": noted.tasks, "atOnce": howMany.value }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("settled", Option.some(round))));
              const settled_moved = settled$passed ? Option.none() : catalogue["epic.settleCi"].outcomes["moved"](settled);
              if (Option.isSome(settled_moved)) {
                if (!settled$passed) {
                  yield* PlanNodes.branched("settled", Option.some(round), "moved");
                }
                const tookUp = settled_moved.value;
                // steps[3].repeat.steps[8].on.moved.steps[0]
                state = { ...state, "tasks": tookUp, "stack": latest.stack };
                continue;
              }
              // steps[3].repeat.steps[9]
              const ready$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
              const ready = ready$passed ? (Resume.restore($taken, "ready") as never) : (yield* settle("epic.startable", catalogue["epic.startable"].run({ "progress": progress, "tasks": settled.tasks }), {}).pipe(PlanNodes.at("ready", Option.some(round))));
              const ready_none = ($resuming && Resume.passes($taken, [], ["waiting"])) ? Option.some((Resume.restore($taken, "waiting") as never)) : ready$passed ? Option.none() : catalogue["epic.startable"].outcomes["none"](ready);
              if (Option.isSome(ready_none)) {
                if (!ready$passed) {
                  yield* PlanNodes.branched("ready", Option.some(round), "none");
                }
                const waiting = ready_none.value;
                // steps[3].repeat.steps[9].on.none.steps[0]
                const kept$passed = ($resuming && Resume.passes($taken, [], ["waiting"]));
                const kept = kept$passed ? (Resume.restore($taken, "kept") as never) : (yield* settle("epic.recordWaiting", catalogue["epic.recordWaiting"].run({ "round": round, "epic": trigger.epic, "progress": progress, "tasks": waiting, "stack": latest.stack }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("kept", Option.some(round))));
                // steps[3].repeat.steps[9].on.none.steps[1]
                if (Resume.expired($taken, "waiting")) {
                  yield* Resume.expire("waiting");
                  // steps[3].repeat.steps[9].on.none.steps[1].expired[0]
                  const tooLong = yield* settle("epic.waitedTooLong", catalogue["epic.waitedTooLong"].run({ "epic": trigger.epic }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("tooLong", Option.some(round)));
                  // steps[3].repeat.steps[9].on.none.steps[1].expired[1]
                  yield* PlanNodes.ended("steps[3].repeat.steps[9].on.none.steps[1].expired[1]", Option.some(round));
                  return yield* new NeedsHuman({ reason: tooLong });
                }
                yield* PlanNodes.ended("steps[3].repeat.steps[9].on.none.steps[1]", Option.some(round));
                return yield* Resume.park({ flow: "epic", node: "steps[3].repeat.steps[9].on.none.steps[1]", phase: "waiting", round: Option.some(round), carried: Resume.carry({ "ships.value": ships.value, "howMany.value": howMany.value }) });
              }
              // steps[3].repeat.steps[10]
              const started = yield* Effect.forEach(ready.starts, (task) =>
                lanes["epic.task"](task, (failureContext) =>
                  Effect.gen(function* () {
                    // steps[3].repeat.steps[10].steps[0]
                    const claim = yield* settle("issue.claim", catalogue["issue.claim"].run({ "issue": task.issue, "base": task.base, "lane": task.lane }), {"PersonTold":"told","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("claim", Option.some(round)));
                    // steps[3].repeat.steps[10].steps[1]
                    const worktree = yield* settle("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": claim.branch, "base": claim.base, "lane": task.lane }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("worktree", Option.some(round)));
                    // steps[3].repeat.steps[10].steps[2]
                    const agent = yield* settle("agent.implement", catalogue["agent.implement"].run({ "issue": task.issue, "worktree": worktree, "base": claim.base, "lane": task.lane }), {"NeedsHuman":"told","NotFound":"skip","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("agent", Option.some(round)));
                    const agent_needs_clarification = catalogue["agent.implement"].outcomes["needs-clarification"](agent);
                    if (Option.isSome(agent_needs_clarification)) {
                      yield* PlanNodes.branched("agent", Option.some(round), "needs-clarification");
                      const questions = agent_needs_clarification.value;
                      // steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[0]
                      const asked = yield* settle("issue.askClarification", catalogue["issue.askClarification"].run({ "issue": task.issue, "outcome": questions, "lane": task.lane }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("asked", Option.some(round)));
                      // steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[1]
                      const released = yield* settle("issue.releaseClaim", catalogue["issue.releaseClaim"].run({ "issue": task.issue, "lane": task.lane }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("released", Option.some(round)));
                      // steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[2]
                      yield* PlanNodes.ended("steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[2]", Option.some(round));
                      return void 0;
                    }
                    // steps[3].repeat.steps[10].steps[3]
                    const gate = yield* settle("gate.local", catalogue["gate.local"].run({ "worktree": worktree, "lane": task.lane }), {"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("gate", Option.some(round)));
                    // steps[3].repeat.steps[10].steps[4]
                    const published = yield* settle("stack.publish", catalogue["stack.publish"].run({ "issue": task.issue, "epic": trigger.epic, "worktree": worktree, "branch": claim.branch, "base": claim.base, "outcome": agent.outcome, "ship": ships.value, "lane": task.lane, "committed": agent.committed }), {"NeedsHuman":"person","NotFound":"skip","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("published", Option.some(round)));
                    failureContext.pr = Option.some(published.pr.number);
                    // steps[3].repeat.steps[10].steps[5]
                    const ci = yield* settle("ci.waitAndFix", catalogue["ci.waitAndFix"].run({ "pr": published.pr, "worktree": worktree, "branch": claim.branch, "base": published.base, "lane": task.lane }), {"CiTimedOut":"person","NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("ci", Option.some(round)));
                    // steps[3].repeat.steps[10].steps[6]
                    const done = yield* settle("issue.handOff", catalogue["issue.handOff"].run({ "issue": task.issue, "pr": published.pr, "summary": agent.outcome.summary, "lane": task.lane }), {"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}).pipe(PlanNodes.at("done", Option.some(round)));
                  }),
                ),
              { concurrency: howMany.value }).pipe(PlanNodes.at("started", Option.some(round)));
              // steps[3].repeat.steps[11]
              const recorded = yield* settle("epic.recordEndings", catalogue["epic.recordEndings"].run({ "tasks": ready.started, "endings": started }), {}).pipe(PlanNodes.at("recorded", Option.some(round)));
              // steps[3].repeat.steps[12]
              state = { ...state, "tasks": recorded.tasks, "stack": latest.stack };
              continue;
            }
          });
          if ("$end" in rounds) {
            return rounds.summary;
          }
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"epic","subject":"epic","hash":"b33a94752014ea0cf4c76f54fd807e9c3e60be8dc267f463ca4d2d3cd5210fed","steps":[{"id":"claimed","path":"steps[0]","kind":"use","block":"epic.claim","about":"Claims the epic, so only this run works through it.","in":{"epic":"trigger.epic"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"ships","path":"steps[1]","kind":"use","block":"epic.ships","about":"Reads the ship setting once: whether the epic's layers are on the automated path.","in":{},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"howMany","path":"steps[2]","kind":"use","block":"epic.atOnce","about":"Reads the atOnce setting once: how many tasks run at once, at least one.","in":{},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"rounds","path":"steps[3]","kind":"repeat","state":{"tasks":"epic.tasks","stack":"stack.upkeep"},"steps":[{"id":"limit","path":"steps[3].repeat.steps[0]","kind":"use","block":"rounds.within","about":"Fails with RoundsSpent once the round passes `most`. With round wired to its repeat's on every way to next, it bounds the repeat.","in":{"round":"round"},"with":{"most":200},"branches":[],"failure":{"RoundsSpent":"person"}},{"id":"progress","path":"steps[3].repeat.steps[1]","kind":"use","block":"epic.progress","about":"Reads where the epic stands this round.","in":{"epic":"trigger.epic","round":"round"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"status","path":"steps[3].repeat.steps[2]","kind":"use","block":"epic.postStatus","about":"Keeps one status comment on the epic up to date.","in":{"epic":"trigger.epic","round":"round","progress":"progress"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"noted","path":"steps[3].repeat.steps[3]","kind":"use","block":"epic.noteWaits","about":"Notes what each task waits on this round, for the run's lanes.","in":{"progress":"progress","tasks":"state.tasks"},"with":{},"branches":[],"failure":{}},{"id":"closed","path":"steps[3].repeat.steps[4]","kind":"use","block":"epic.finished","about":"Whether every task is closed.","in":{"epic":"trigger.epic","round":"round","progress":"progress"},"with":{},"branches":[{"outcome":"finished","as":"summary","steps":[{"id":"steps[3].repeat.steps[4].on.finished.steps[0]","path":"steps[3].repeat.steps[4].on.finished.steps[0]","kind":"end","end":"done","summary":"summary"}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"carried","path":"steps[3].repeat.steps[5]","kind":"use","block":"stack.carryUp","about":"Carries a moved layer's change up its stack, bottom to top. A layer that needs a person holds the ones above it. A refresh whose CI is still pending ends there, recording the layer's pull request awaiting-refresh-ci, and holds the layer and those above it, its review waiting too; a later round takes it up first, from that record,, once CI is green or red, or past ciTimeout (refresh-ci-<round>#<pull request>): it fixes red, asks the reviewer again unless the head only merged the base, and gives the layer to a person past the timeout.","in":{"epic":"trigger.epic","round":"round","progress":"progress","stack":"state.stack"},"with":{},"branches":[{"outcome":"moved","as":"moved","steps":[{"id":"steps[3].repeat.steps[5].on.moved.steps[0]","path":"steps[3].repeat.steps[5].on.moved.steps[0]","kind":"next","next":{"tasks":"noted.tasks","stack":"moved"}}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[3].repeat.steps[6].if","path":"steps[3].repeat.steps[6].if","kind":"if","condition":"ships.value","steps":[{"id":"landed","path":"steps[3].repeat.steps[6]","kind":"use","block":"stack.land","about":"Lands the layers that may, each once those below it have merged.","in":{"round":"round","progress":"progress","stack":"carried.stack"},"with":{},"branches":[{"outcome":"moved","as":"moved","steps":[{"id":"steps[3].repeat.steps[6].on.moved.steps[0]","path":"steps[3].repeat.steps[6].on.moved.steps[0]","kind":"next","next":{"tasks":"noted.tasks","stack":"moved"}}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}}]},{"id":"latest","path":"steps[3].repeat.steps[7]","kind":"first","first":["landed","carried"]},{"id":"settled","path":"steps[3].repeat.steps[8]","kind":"use","block":"epic.settleCi","about":"Takes up the tasks whose lanes ended on their pull request's pending CI, by each task's own record (awaiting-task-ci), once CI is green or red, or past ciTimeout from when that round's wait began (task-ci-<round>#<lane>): in a worktree on the task's branch it waits on from that round, fixing red, and hands the pull request off once CI is green. One still pending after a fix is left again; one past ciTimeout goes to a person. Comes to moved when it took any up, for the round to read the epic again.","in":{"epic":"trigger.epic","round":"round","tasks":"noted.tasks","atOnce":"howMany.value"},"with":{},"branches":[{"outcome":"moved","as":"tookUp","steps":[{"id":"steps[3].repeat.steps[8].on.moved.steps[0]","path":"steps[3].repeat.steps[8].on.moved.steps[0]","kind":"next","next":{"tasks":"tookUp","stack":"latest.stack"}}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"ready","path":"steps[3].repeat.steps[9]","kind":"use","block":"epic.startable","about":"Decides which tasks to start this round: those ready that haven't been attempted, or that a person handed back.","in":{"progress":"progress","tasks":"settled.tasks"},"with":{},"branches":[{"outcome":"none","as":"waiting","steps":[{"id":"kept","path":"steps[3].repeat.steps[9].on.none.steps[0]","kind":"use","block":"epic.recordWaiting","about":"Records that the run waits for a layer to change, with what the round kept (epic-waiting-<round>), on the epic's waiting record, which projects nothing new. The epic organism's park on waiting then joins the record, and the run that takes the epic up carries on from what it kept.","in":{"round":"round","epic":"trigger.epic","progress":"progress","tasks":"waiting","stack":"latest.stack"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[3].repeat.steps[9].on.none.steps[1]","path":"steps[3].repeat.steps[9].on.none.steps[1]","kind":"park","park":"waiting","until":"epic.waitSettled","within":"waitWithin, or 30 days","carry":["ships.value","howMany.value"],"resume":"rounds","claimsAgain":true,"expired":[{"id":"tooLong","path":"steps[3].repeat.steps[9].on.none.steps[1].expired[0]","kind":"use","block":"epic.waitedTooLong","about":"Hands the epic to a person, since it waited the park's within with no layer changing and no task to start: records it with a person and says so on the epic (epic-waited-too-long). A park's expired: its output is the reason to end with, end: needs-human.","in":{"epic":"trigger.epic"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[3].repeat.steps[9].on.none.steps[1].expired[1]","path":"steps[3].repeat.steps[9].on.none.steps[1].expired[1]","kind":"end","end":"needs-human","reason":"tooLong"}]}]}],"failure":{}},{"id":"started","path":"steps[3].repeat.steps[10]","kind":"forEach","forEach":"ready.starts","as":"task","scope":"epic.task","atOnce":"howMany.value","steps":[{"id":"claim","path":"steps[3].repeat.steps[10].steps[0]","kind":"use","block":"issue.claim","about":"Claims the issue, so only this run works on it, and settles its branch and base. With adopt, takes on an open pull request that already closes the issue instead.","in":{"issue":"task.issue","base":"task.base","lane":"task.lane"},"with":{},"branches":[],"failure":{"PersonTold":"told","Skip":"skip","StepFailed":"person"}},{"id":"worktree","path":"steps[3].repeat.steps[10].steps[1]","kind":"use","block":"worktree.prepare","about":"Makes a worktree on the branch. In a repeat's round, as a fix that follows a park needs one, it names the round; the branch's worktree is the same in every round, so a later round's step gives the first's.","in":{"branch":"claim.branch","base":"claim.base","lane":"task.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"person"}},{"id":"agent","path":"steps[3].repeat.steps[10].steps[2]","kind":"use","block":"agent.implement","about":"Has the agent implement the issue in the worktree and commit. It finishes done, or with questions for a person.","in":{"issue":"task.issue","worktree":"worktree","base":"claim.base","lane":"task.lane"},"with":{},"branches":[{"outcome":"needs-clarification","as":"questions","steps":[{"id":"asked","path":"steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[0]","kind":"use","block":"issue.askClarification","about":"Posts the agent's questions as a comment on the issue, where its author sees them. Its output is the reason to end with. On a run's main path, end: needs-human and the run lets the claim go; in a lane, which goes on, follow it with issue.releaseClaim.","in":{"issue":"task.issue","outcome":"questions","lane":"task.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"person"}},{"id":"released","path":"steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[1]","kind":"use","block":"issue.releaseClaim","about":"Lets a task's claim go, as a step of its lane.","in":{"issue":"task.issue","lane":"task.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[2]","path":"steps[3].repeat.steps[10].steps[2].on.needs-clarification.steps[2]","kind":"end","end":"done"}]}],"failure":{"NeedsHuman":"told","NotFound":"skip","Skip":"skip","StepFailed":"person"}},{"id":"gate","path":"steps[3].repeat.steps[10].steps[3]","kind":"use","block":"gate.local","about":"Runs the repo's local gate in the worktree, resuming the agent to fix a failure: this run's session, or its lane's, or the session given, such as the author's that answers a review. A scope names its steps (local-gate-1#review-2), and a pull request given has its description kept up to date by a fix.","in":{"worktree":"worktree","lane":"task.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","Skip":"skip","StepFailed":"person"}},{"id":"published","path":"steps[3].repeat.steps[10].steps[4]","kind":"use","block":"stack.publish","about":"Pushes a task's branch and opens its pull request, on the base it settles: the branch of the layer below, or what that one merged into.","in":{"issue":"task.issue","epic":"trigger.epic","worktree":"worktree","branch":"claim.branch","base":"claim.base","outcome":"agent.outcome","ship":"ships.value","lane":"task.lane","committed":"agent.committed"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NotFound":"skip","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"ci","path":"steps[3].repeat.steps[10].steps[5]","kind":"use","block":"ci.waitAndFix","about":"Waits for CI inside the run, having the agent fix red in the worktree, up to the repo's limit of rounds; CI that stays pending past ciTimeout raises CiTimedOut. It never parks: an organism that parks while CI runs reads it with ci.read and parks itself. Its output, the pull request, is what the steps after it read. In an epic's task lane, CI still pending ends the lane instead, recording the task's issue awaiting-task-ci (ci-left), and epic.settleCi takes the task up once CI settles.","in":{"pr":"published.pr","worktree":"worktree","branch":"claim.branch","base":"published.base","lane":"task.lane"},"with":{},"branches":[],"failure":{"CiTimedOut":"person","NeedsHuman":"person","NothingCommitted":"person","PushRejected":"person","Skip":"skip","StepFailed":"person"}},{"id":"done","path":"steps[3].repeat.steps[10].steps[6]","kind":"use","block":"issue.handOff","about":"Asks a reviewer from the pool for a review, and tells the issue, with the summary. A draft from pr.open asks nobody: the issue is told a person marks it ready for review.","in":{"issue":"task.issue","pr":"published.pr","summary":"agent.outcome.summary","lane":"task.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"person","NotFound":"skip","PullRequestClosed":"person","Skip":"skip","StepFailed":"person"}}]},{"id":"recorded","path":"steps[3].repeat.steps[11]","kind":"use","block":"epic.recordEndings","about":"Records how each lane ended, for the next round to read.","in":{"tasks":"ready.started","endings":"started"},"with":{},"branches":[],"failure":{}},{"id":"steps[3].repeat.steps[12]","path":"steps[3].repeat.steps[12]","kind":"next","next":{"tasks":"recorded.tasks","stack":"latest.stack"}}],"branches":[]}]};
}
