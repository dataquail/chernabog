// Generated from the flow document triage; change the document, not this file.
import { Blocks, type Compose, NeedsHuman, PlanNodes } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { assemble, catalogue, laneScopes: lanes, loopStates, settle, sources, subjects } = Blocks;

export const plan = documentPlan();

export default assemble({
  subject: "ended-runs",
  gate: "usage",
  concurrency: 1,
  schedule: "7,37 * * * *",
  sources: [
    // trigger[0]
    sources["runs.endedBadly"].find({"endings":["failed","needs-human","interrupted"],"within":"2 days","most":10,"logLines":120,"except":["triage"]}),
  ],
  // steps
  blocks: ["triage.diagnose","triage.ownWork","triage.file","triage.requeueStranded","triage.verdict","triage.openFixes","issue.close","triage.addEvidence","triage.written"],
  plan,
  workflow: (item) =>
    Effect.gen(function* () {
      const trigger = yield* subjects["ended-runs"].read(item);

      return yield* subjects["ended-runs"].scope(trigger, { claims: false }, (failureContext) =>
        Effect.gen(function* () {
          // steps[0]
          const diagnosis = yield* settle("triage.diagnose", catalogue["triage.diagnose"].run({ "runs": trigger.runs }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("diagnosis", Option.none()));
          // steps[1]
          const written = yield* Effect.forEach(diagnosis.findings, (finding) =>
            lanes["triage.finding"](finding, (failureContext) =>
              Effect.gen(function* () {
                // steps[1].steps[0]
                const own = yield* settle("triage.ownWork", catalogue["triage.ownWork"].run({ "finding": finding, "lane": finding.lane }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("own", Option.none()));
                const own_own = catalogue["triage.ownWork"].outcomes["own"](own);
                if (Option.isSome(own_own)) {
                  yield* PlanNodes.branched("own", Option.none(), "own");
                  // steps[1].steps[0].on.own.steps[0]
                  const ownFiled = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "person", "labels": ["needsHuman"], "note": "Written for a person: a run here worked on triage's own issue or pull request, so a fix triage asked for failed." }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("ownFiled", Option.none()));
                  // steps[1].steps[0].on.own.steps[1]
                  yield* PlanNodes.ended("steps[1].steps[0].on.own.steps[1]", Option.none());
                  return ownFiled.summary;
                }
                // steps[1].steps[1]
                const requeued = yield* settle("triage.requeueStranded", catalogue["triage.requeueStranded"].run({ "finding": finding, "lane": finding.lane }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("requeued", Option.none()));
                // steps[1].steps[2]
                const verdict = yield* settle("triage.verdict", catalogue["triage.verdict"].run({ "finding": finding }), {}).pipe(PlanNodes.at("verdict", Option.none()));
                const verdict_fix = catalogue["triage.verdict"].outcomes["fix"](verdict);
                if (Option.isSome(verdict_fix)) {
                  yield* PlanNodes.branched("verdict", Option.none(), "fix");
                  // steps[1].steps[2].on.fix.steps[0]
                  const fixes = yield* settle("triage.openFixes", catalogue["triage.openFixes"].run({ "lane": finding.lane, "most": 8 }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("fixes", Option.none()));
                  const fixes_full = catalogue["triage.openFixes"].outcomes["full"](fixes);
                  if (Option.isSome(fixes_full)) {
                    yield* PlanNodes.branched("fixes", Option.none(), "full");
                    // steps[1].steps[2].on.fix.steps[0].on.full.steps[0]
                    const heldBack = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "person", "labels": ["needsHuman"], "note": "Written for a person instead of queued for an agent: as many fixes as triage queues at once are still open, so a bad diagnosis can't snowball. Add auto:ship and take auto:needs-human off to queue it." }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("heldBack", Option.none()));
                    // steps[1].steps[2].on.fix.steps[0].on.full.steps[1]
                    yield* PlanNodes.ended("steps[1].steps[2].on.fix.steps[0].on.full.steps[1]", Option.none());
                    return heldBack.summary;
                  }
                  // steps[1].steps[2].on.fix.steps[1]
                  const queued = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "fix", "labels": ["ship"] }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("queued", Option.none()));
                  // steps[1].steps[2].on.fix.steps[2]
                  yield* PlanNodes.ended("steps[1].steps[2].on.fix.steps[2]", Option.none());
                  return queued.summary;
                }
                const verdict_person = catalogue["triage.verdict"].outcomes["person"](verdict);
                if (Option.isSome(verdict_person)) {
                  yield* PlanNodes.branched("verdict", Option.none(), "person");
                  // steps[1].steps[2].on.person.steps[0]
                  const forPerson = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "person", "labels": ["needsHuman"] }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("forPerson", Option.none()));
                  // steps[1].steps[2].on.person.steps[1]
                  yield* PlanNodes.ended("steps[1].steps[2].on.person.steps[1]", Option.none());
                  return forPerson.summary;
                }
                const verdict_intended = catalogue["triage.verdict"].outcomes["intended"](verdict);
                if (Option.isSome(verdict_intended)) {
                  yield* PlanNodes.branched("verdict", Option.none(), "intended");
                  // steps[1].steps[2].on.intended.steps[0]
                  const explained = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "intended", "labels": [] }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("explained", Option.none()));
                  // steps[1].steps[2].on.intended.steps[1]
                  const notPlanned = yield* settle("issue.close", catalogue["issue.close"].run({ "issue": explained.number, "lane": finding.lane, "reason": "not_planned" }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("notPlanned", Option.none()));
                  // steps[1].steps[2].on.intended.steps[2]
                  yield* PlanNodes.ended("steps[1].steps[2].on.intended.steps[2]", Option.none());
                  return explained.summary;
                }
                const verdict_known = catalogue["triage.verdict"].outcomes["known"](verdict);
                if (Option.isSome(verdict_known)) {
                  yield* PlanNodes.branched("verdict", Option.none(), "known");
                  const known = verdict_known.value;
                  // steps[1].steps[2].on.known.steps[0]
                  const evidence = yield* settle("triage.addEvidence", catalogue["triage.addEvidence"].run({ "finding": finding, "issue": known.existing, "lane": finding.lane }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("evidence", Option.none()));
                  // steps[1].steps[2].on.known.steps[1]
                  const duplicate = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "known", "labels": [] }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("duplicate", Option.none()));
                  // steps[1].steps[2].on.known.steps[2]
                  const closed = yield* settle("issue.close", catalogue["issue.close"].run({ "issue": duplicate.number, "lane": finding.lane, "reason": "duplicate" }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("closed", Option.none()));
                  // steps[1].steps[2].on.known.steps[3]
                  yield* PlanNodes.ended("steps[1].steps[2].on.known.steps[3]", Option.none());
                  return duplicate.summary;
                }
                const verdict_known_unnamed = catalogue["triage.verdict"].outcomes["known-unnamed"](verdict);
                if (Option.isSome(verdict_known_unnamed)) {
                  yield* PlanNodes.branched("verdict", Option.none(), "known-unnamed");
                  // steps[1].steps[2].on.known-unnamed.steps[0]
                  const unnamed = yield* settle("triage.file", catalogue["triage.file"].run({ "finding": finding, "lane": finding.lane, "verdict": "person", "labels": ["needsHuman"], "note": "Written for a person: the diagnosis said known but named no open issue that has the cause." }), {"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}).pipe(PlanNodes.at("unnamed", Option.none()));
                  // steps[1].steps[2].on.known-unnamed.steps[1]
                  yield* PlanNodes.ended("steps[1].steps[2].on.known-unnamed.steps[1]", Option.none());
                  return unnamed.summary;
                }
              }),
            ),
          { concurrency: 1 }).pipe(PlanNodes.at("written", Option.none()));
          // steps[2]
          const report = yield* settle("triage.written", catalogue["triage.written"].run({ "lanes": written, "diagnosis": diagnosis.summary }), {}).pipe(PlanNodes.at("report", Option.none()));
          // steps[3]
          yield* PlanNodes.ended("steps[3]", Option.none());
          return report;
        }),
      );
    }),
});

// The document's tree as data, which a run is drawn on.
function documentPlan(): Compose.FlowPlan {
  return {"flow":"triage","subject":"ended-runs","hash":"462f5275e6da4baacd52534b12a78e5723d518fcd3c0d4c4d2b667e065d346a1","steps":[{"id":"diagnosis","path":"steps[0]","kind":"use","block":"triage.diagnose","about":"Has the agent find the root cause of each run, in one session over all of them, in a read-only checkout of the flow's base branch, with the triage prompt (diagnose). Each cause comes with a verdict: fix (a flaw an agent can fix), person (the setup, or a decision a person makes), intended (the run ended as its flow means) or known (an open issue has it, as existing). Runs an issue labelled triage names since the trigger looked are left out, with no session when none is left; so is a run the agent names that it wasn't given, or names twice. Each finding is a lane of its own, for a forEach.","in":{"runs":"trigger.runs"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"written","path":"steps[1]","kind":"forEach","forEach":"diagnosis.findings","as":"finding","scope":"triage.finding","atOnce":"1","steps":[{"id":"own","path":"steps[1].steps[0]","kind":"use","block":"triage.ownWork","about":"Reads whether any of the finding's runs worked on triage's own work: an issue labelled triage, or a pull request that is or that closes one (own-work). Comes to own when one did, so a fix triage asked for failed: a valve against a diagnosis that feeds itself. A pull request it can't read is taken as not triage's, and the run log says so.","in":{"finding":"finding","lane":"finding.lane"},"with":{},"branches":[{"outcome":"own","steps":[{"id":"ownFiled","path":"steps[1].steps[0].on.own.steps[0]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"person","labels":["needsHuman"],"note":"Written for a person: a run here worked on triage's own issue or pull request, so a fix triage asked for failed."},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[0].on.own.steps[1]","path":"steps[1].steps[0].on.own.steps[1]","kind":"end","end":"done","summary":"ownFiled.summary"}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"requeued","path":"steps[1].steps[1]","kind":"use","block":"triage.requeueStranded","about":"Puts back in the queue the issues that runs of the finding left with a person because of this machine's setup (requeue-stranded). It acts only when the diagnosis says the runs ended on a failure of the setup, such as the sandbox or the launcher, shown in their logs; only for a run that ended needs-human on an issue that is still open; and only when the machine is healthy now (a run of any flow ended done after it) and no run has taken the issue up since. It takes auto:needs-human off, puts auto:eligible back, and comments why. A person's own hand-off, or any other ending, is left alone. Its output is the issues it requeued.","in":{"finding":"finding","lane":"finding.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"verdict","path":"steps[1].steps[2]","kind":"use","block":"triage.verdict","about":"Says the verdict the diagnosis gave the finding, as an outcome to route: fix, person, intended, known with the open issue that has the cause, or known-unnamed when the diagnosis said known but named no issue. It reads only the finding, and runs no step.","in":{"finding":"finding"},"with":{},"branches":[{"outcome":"fix","steps":[{"id":"fixes","path":"steps[1].steps[2].on.fix.steps[0]","kind":"use","block":"triage.openFixes","about":"Counts the open issues labelled triage that were written as fixes, by their hidden verdict marker, so one the implement flow took auto:ship off still counts (open-fixes). Comes to full once as many are open as most allows: the flow's openFixes setting, or else the document's most. A valve, so a bad diagnosis can't queue fix after fix.","in":{"lane":"finding.lane"},"with":{"most":8},"branches":[{"outcome":"full","steps":[{"id":"heldBack","path":"steps[1].steps[2].on.fix.steps[0].on.full.steps[0]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"person","labels":["needsHuman"],"note":"Written for a person instead of queued for an agent: as many fixes as triage queues at once are still open, so a bad diagnosis can't snowball. Add auto:ship and take auto:needs-human off to queue it."},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[2].on.fix.steps[0].on.full.steps[1]","path":"steps[1].steps[2].on.fix.steps[0].on.full.steps[1]","kind":"end","end":"done","summary":"heldBack.summary"}]}],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"queued","path":"steps[1].steps[2].on.fix.steps[1]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"fix","labels":["ship"]},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[2].on.fix.steps[2]","path":"steps[1].steps[2].on.fix.steps[2]","kind":"end","end":"done","summary":"queued.summary"}]},{"outcome":"person","steps":[{"id":"forPerson","path":"steps[1].steps[2].on.person.steps[0]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"person","labels":["needsHuman"]},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[2].on.person.steps[1]","path":"steps[1].steps[2].on.person.steps[1]","kind":"end","end":"done","summary":"forPerson.summary"}]},{"outcome":"intended","steps":[{"id":"explained","path":"steps[1].steps[2].on.intended.steps[0]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"intended","labels":[]},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"notPlanned","path":"steps[1].steps[2].on.intended.steps[1]","kind":"use","block":"issue.close","about":"Closes the issue for the reason the document gives: completed, not_planned or duplicate, which falls back to not_planned where GitHub has no such reason (close-issue-<n>). Closing a closed issue changes nothing.","in":{"issue":"explained.number","lane":"finding.lane"},"with":{"reason":"not_planned"},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[2].on.intended.steps[2]","path":"steps[1].steps[2].on.intended.steps[2]","kind":"end","end":"done","summary":"explained.summary"}]},{"outcome":"known","as":"known","steps":[{"id":"evidence","path":"steps[1].steps[2].on.known.steps[0]","kind":"use","block":"triage.addEvidence","about":"Comments the finding's evidence, its body and the runs it names, on the open issue that already has its cause (evidence). Tokens are redacted once more. An issue that is still open and carries none of auto:eligible, auto:ship, auto:needs-human or auto:epic is queued for an agent in the same step: it gets auto:eligible and auto:ship, and the comment says so. One that carries any of them, or is closed, is only commented on.","in":{"finding":"finding","issue":"known.existing","lane":"finding.lane"},"with":{},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"duplicate","path":"steps[1].steps[2].on.known.steps[1]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"known","labels":[]},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"closed","path":"steps[1].steps[2].on.known.steps[2]","kind":"use","block":"issue.close","about":"Closes the issue for the reason the document gives: completed, not_planned or duplicate, which falls back to not_planned where GitHub has no such reason (close-issue-<n>). Closing a closed issue changes nothing.","in":{"issue":"duplicate.number","lane":"finding.lane"},"with":{"reason":"duplicate"},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[2].on.known.steps[3]","path":"steps[1].steps[2].on.known.steps[3]","kind":"end","end":"done","summary":"duplicate.summary"}]},{"outcome":"known-unnamed","steps":[{"id":"unnamed","path":"steps[1].steps[2].on.known-unnamed.steps[0]","kind":"use","block":"triage.file","about":"Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.","in":{"finding":"finding","lane":"finding.lane"},"with":{"verdict":"person","labels":["needsHuman"],"note":"Written for a person: the diagnosis said known but named no open issue that has the cause."},"branches":[],"failure":{"NeedsHuman":"told","Skip":"skip","StepFailed":"fail"}},{"id":"steps[1].steps[2].on.known-unnamed.steps[1]","path":"steps[1].steps[2].on.known-unnamed.steps[1]","kind":"end","end":"done","summary":"unnamed.summary"}]}],"failure":{}}]},{"id":"report","path":"steps[2]","kind":"use","block":"triage.written","about":"Says what a triage run wrote, from what each finding's lane ended saying, for end's summary. It runs no step.","in":{"lanes":"written","diagnosis":"diagnosis.summary"},"with":{},"branches":[],"failure":{}},{"id":"steps[3]","path":"steps[3]","kind":"end","end":"done","summary":"report"}]};
}
