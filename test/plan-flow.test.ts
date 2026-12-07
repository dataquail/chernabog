// The plan recipe through the engine, on an in-memory GitHub: a spec queued
// with auto:plan, the plan the agent drafts and the code checks, the wait for
// a person's answer, and the epic of sub-issues it makes once approved. The
// wait is the spec's proposed record, and the park ends the run (ADR 23,
// decision 2); once a person answers, the recipe's trigger (Plan.answered)
// offers the spec from the record, and a new run takes the plan up.

import {
  claimMarker,
  DEFAULT_LABELS,
  type Json,
  type LinkedIssue,
  Plan,
  planNodeMarker,
} from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import implement from "../packages/recipes/flows/implement.ts";
import { mayStart } from "../src/modules/runs/domain/run/work-item.value-object.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { effect } from "./effect-test.ts";
import { organismFlow } from "./organisms.ts";
import {
  type EngineRun,
  type Fake,
  flowTriggered,
  follow,
  ISSUE,
  item,
  makeFake,
  onEngine,
  repo,
  summaryOf,
  takeUp,
  triggered,
} from "./sdk-fakes.ts";

// The plan organism (ADR 25). The TypeScript recipe still ships beside it
// until the recipes ship as organisms (#879), which removes it;
// plan-organism.test.ts runs every scenario through both, so these test the
// organism alone.
const plan = organismFlow("plan");
const work = item(`issue-${ISSUE}`, { issue: ISSUE, label: Plan.LABELS.plan });

const task = (key: string, kind: string, blockedBy: ReadonlyArray<string> = []) => ({
  key,
  title: `Do ${key}`,
  body: `What ${key} is.`,
  kind,
  blockedBy: [...blockedBy],
});

const PLAN: Json = {
  status: "plan",
  summary: "The schema first, then the API on it; the name is a person's.",
  nodes: [
    task("api-schema", "auto"),
    task("api", "hybrid", ["api-schema"]),
    task("pick-name", "human"),
  ],
};

const queuedFake = () => {
  const fake = makeFake("approve");
  fake.setLabels(ISSUE, [Plan.LABELS.plan]);

  return fake;
};

// A person's answer to the posted plan, given once the run parks on it.
type Answer = (fake: Fake) => void;

const approve: Answer = (fake) => {
  fake.setLabels(ISSUE, [...fake.labelsOf(ISSUE), Plan.LABELS.approved]);
};

const askFor =
  (change: string): Answer =>
  (fake) => {
    fake.comment(change, "zach");
  };

// Runs the plan flow, and each time a run ends at its park on a plan, gives
// the next answer, and takes the spec up in a new run from what the recipe's
// own trigger then offers, as a tick would; until a run ends otherwise, or
// no answer is left. The last run, and how each run before it ended.
const planWith = (fake: Fake, answers: ReadonlyArray<Answer>) =>
  Effect.gen(function* () {
    const flow = yield* plan;
    const planning = flowHandle(repo, "plan", flow);

    return yield* onEngine(
      planning,
      fake,
      Effect.gen(function* () {
        let last: EngineRun = yield* follow(planning, work);
        const statuses = [last.status];

        for (const answer of answers) {
          if (last.status !== "ended-at-park") {
            break;
          }

          answer(fake);

          const offered = (yield* flowTriggered(fake, flow).pipe(Effect.orDie)).filter(
            (found) => found.key === work.key,
          );

          last = yield* Effect.flatMap(
            takeUp(planning, offered),
            Option.match({
              onNone: () => Effect.die(`nothing took the plan up after answer ${statuses.length}`),
              onSome: Effect.succeed,
            }),
          );
          statuses.push(last.status);
        }

        return { run: last, before: statuses.slice(0, -1) };
      }),
    );
  });

// An issue already on GitHub, as an earlier run or a person left it.
const madeIssue = (
  number: number,
  body: string,
  state: LinkedIssue["state"] = "open",
): LinkedIssue => ({
  number,
  title: `Issue ${number}`,
  body,
  url: `https://github.com/dataquail/demo/issues/${number}`,
  createdAt: "2026-10-19T00:00:00Z",
  labels: [],
  assignees: [],
  state,
});

const madeIssues = (fake: Fake) =>
  [...fake.graph.made.values()].map((made) => ({
    number: made.number,
    title: made.title,
    key: Option.map(planNodeMarker.read(made.body), (marker) => marker.key),
    labels: fake.labelsOf(made.number),
  }));

describe("plan", () => {
  effect(
    "finds specs labelled auto:plan, and offers a parked plan from its record only once a person answers",
    () =>
      Effect.gen(function* () {
        const fake = queuedFake();
        expect((yield* flowTriggered(fake, yield* plan)).map((found) => found.key)).toEqual([
          `issue-${ISSUE}`,
        ]);

        const answered = triggered(fake, Plan.answered("14 days"));

        // The spec's record says its plan, posted now, waits on a person: a
        // comment after the plan's is an answer. The label is only for people.
        fake.setLabels(ISSUE, [DEFAULT_LABELS.inProgress]);
        fake.comment(`## Proposed plan\n\n${'<!-- chernabog-plan {"round":1} -->'}`);
        fake.recordPhase(`issue-${ISSUE}`, "proposed", {
          at: yield* DateTime.now,
          data: { round: 1, after: fake.comments.length },
        });
        expect(yield* answered).toEqual([]);

        fake.comment("Split the API in two.", "zach");
        const changes = yield* answered;
        expect(changes).toEqual([
          expect.objectContaining({
            key: `issue-${ISSUE}`,
            data: { issue: ISSUE, resumePlan: { round: 1, answer: "changes-requested" } },
          }),
        ]);
        // Work a new run may start, not a wake.
        expect(changes.map(mayStart)).toEqual([true]);

        approve(fake);
        expect(
          (yield* answered).map((found) =>
            Option.map(Plan.resuming(found), (taken) => taken.answer),
          ),
        ).toEqual([Option.some("approved")]);
      }),
  );

  effect(
    "posts the plan, and once approved makes each task a sub-issue, linked and labelled by kind",
    () =>
      Effect.gen(function* () {
        const fake = queuedFake();
        fake.plans.push(PLAN);
        const { before, run } = yield* planWith(fake, [approve]);

        expect(run.status).toBe("done");
        expect(before).toEqual(["ended-at-park"]);
        expect(summaryOf(run)).toBe(`#${ISSUE}: an epic of 4 sub-issues`);

        const posted = fake.comments.find((comment) => comment.body.includes("## Proposed plan"));
        expect(posted?.body).toContain("```mermaid");
        expect(posted?.body).toContain("verify: Verify: A queued issue (human)");

        const made = madeIssues(fake);
        expect(made.map((issue) => [issue.key, issue.labels])).toEqual([
          [Option.some("api-schema"), [DEFAULT_LABELS.eligible]],
          [Option.some("api"), []],
          [Option.some("pick-name"), [DEFAULT_LABELS.needsHuman]],
          [Option.some(Plan.VERIFY), [DEFAULT_LABELS.needsHuman]],
        ]);

        const [schema, api, name, verify] = made.map((issue) => issue.number);
        expect(fake.graph.subIssues.get(ISSUE)).toEqual([schema, api, name, verify]);
        expect(fake.graph.blockedBy.get(api)).toEqual([schema]);
        expect(fake.graph.blockedBy.get(verify)).toEqual([schema, api, name]);

        expect(fake.labelsOf(ISSUE)).toEqual([Plan.LABELS.epic]);
        expect(fake.removed).toEqual([Plan.planCheckout(ISSUE)]);
        // Each run took the spec's claim ref, the one that parked and the one
        // that took the plan up, and let it go when it ended.
        expect(fake.commits.size).toBe(2);
        expect(fake.refs.size).toBe(0);
        expect(fake.comments.at(-1)?.body).toContain(`- #${api} \`api\`: Do api`);
      }),
  );

  effect("drafts the plan again with a person's comment, then makes the approved one", () =>
    Effect.gen(function* () {
      const fake = queuedFake();
      fake.plans.push(PLAN, { ...PLAN, nodes: [task("api-schema", "auto")] });
      const { before, run } = yield* planWith(fake, [askFor("Leave the API for later."), approve]);

      expect(run.status).toBe("done");
      expect(before).toEqual(["ended-at-park", "ended-at-park"]);
      expect(fake.steps).toEqual([Option.some("draft-plan-1"), Option.some("draft-plan-2")]);
      expect(fake.requests[1]?.resumePrompt).toEqual(
        Option.some(expect.stringContaining("zach: Leave the API for later.")),
      );
      expect(fake.comments.some((comment) => comment.body.includes("(round 2)"))).toBe(true);
      expect(madeIssues(fake).map((issue) => issue.key)).toEqual([
        Option.some("api-schema"),
        Option.some(Plan.VERIFY),
      ]);
    }),
  );

  effect(
    "takes answers through three rounds with each plan's comment deleted, each round's plan in the record",
    () =>
      Effect.gen(function* () {
        const fake = queuedFake();
        const third = { ...PLAN, nodes: [task("pick-name", "human")] };
        fake.plans.push(PLAN, { ...PLAN, nodes: [task("api-schema", "auto")] }, third);

        // A person deletes the plan's comment, then asks for a change.
        const deleteThenAsk =
          (change: string): Answer =>
          (answered) => {
            const index = answered.comments.findIndex((comment) =>
              comment.body.includes("## Proposed plan"),
            );

            answered.comments.splice(index, 1);
            answered.comment(change, "zach");
          };

        const { before, run } = yield* planWith(fake, [
          deleteThenAsk("Leave the API for later."),
          deleteThenAsk("Only the name."),
          approve,
        ]);

        expect(run.status).toBe("done");
        expect(before).toEqual(["ended-at-park", "ended-at-park", "ended-at-park"]);
        expect(fake.steps).toEqual([
          Option.some("draft-plan-1"),
          Option.some("draft-plan-2"),
          Option.some("draft-plan-3"),
        ]);
        // Each round's asked-for change is the one since that round's plan.
        expect(fake.requests[2]?.resumePrompt).toEqual(
          Option.some(expect.stringContaining("zach: Only the name.")),
        );
        expect(fake.requests[2]?.resumePrompt).toEqual(
          Option.some(expect.not.stringContaining("Leave the API for later.")),
        );
        expect(madeIssues(fake).map((issue) => issue.key)).toEqual([
          Option.some("pick-name"),
          Option.some(Plan.VERIFY),
        ]);
      }),
  );

  effect("sends a plan that fails its checks back to the agent with what is wrong", () =>
    Effect.gen(function* () {
      const fake = queuedFake();
      fake.plans.push(
        { ...PLAN, nodes: [task("a", "auto", ["b"]), task("b", "auto", ["a"])] },
        PLAN,
      );
      const { before, run } = yield* planWith(fake, [approve]);

      expect(run.status).toBe("done");
      expect(before).toEqual(["ended-at-park"]);
      expect(fake.steps.slice(0, 2)).toEqual([
        Option.some("draft-plan-1"),
        Option.some("fix-plan-1-1"),
      ]);
      expect(fake.requests[1]?.resumePrompt).toEqual(
        Option.some(expect.stringContaining("blockedBy forms a cycle among `a`, `b`")),
      );
    }),
  );

  effect(
    "hands a plan that still fails after limits.planRounds to a person, and lets go of it",
    () =>
      Effect.gen(function* () {
        const fake = queuedFake();
        fake.plans.push({ ...PLAN, nodes: [task("verify", "auto")] });
        const { before, run } = yield* planWith(fake, []);

        expect(run.status).toBe("needs-human");
        expect(before).toEqual([]);
        expect(fake.steps).toEqual([
          Option.some("draft-plan-1"),
          Option.some("fix-plan-1-1"),
          Option.some("fix-plan-1-2"),
        ]);
        expect(fake.labelsOf(ISSUE)).toEqual([DEFAULT_LABELS.needsHuman]);
        expect(fake.comments.at(-1)?.body).toContain("still fails its checks after 2 attempts");
        expect(fake.graph.made.size).toBe(0);
        expect(fake.removed).toEqual([Plan.planCheckout(ISSUE)]);
        expect(fake.refs.size).toBe(0);
      }),
  );

  effect("posts the agent's questions instead of a plan, and ends", () =>
    Effect.gen(function* () {
      const fake = queuedFake();
      fake.plans.push({
        status: "needs-clarification",
        summary: "The spec has no acceptance criteria.",
        nodes: [],
        questions: "1. What does done look like?",
      });
      const { before, run } = yield* planWith(fake, []);

      expect(run.status).toBe("needs-human");
      expect(before).toEqual([]);
      expect(fake.labelsOf(ISSUE)).toEqual([DEFAULT_LABELS.needsClarification]);
      expect(fake.comments.at(-1)?.body).toContain("1. What does done look like?");
      expect(fake.comments.at(-1)?.body).toContain("`auto:plan`");
      expect(fake.removed).toContain(Plan.planCheckout(ISSUE));
    }),
  );

  effect(
    "finds the issues a crashed run made by their markers, rather than making them twice",
    () =>
      Effect.gen(function* () {
        const fake = queuedFake();
        fake.plans.push(PLAN);
        // An earlier run of this plan made api-schema, and crashed before it was a sub-issue.
        fake.graph.made.set(
          90,
          madeIssue(
            90,
            `What api-schema is.\n\n${planNodeMarker.write({ spec: ISSUE, key: "api-schema" })}`,
          ),
        );

        const { before, run } = yield* planWith(fake, [approve]);

        expect(run.status).toBe("done");
        expect(before).toEqual(["ended-at-park"]);
        expect(
          madeIssues(fake)
            .filter((issue) => Option.contains(issue.key, "api-schema"))
            .map((issue) => issue.number),
        ).toEqual([90]);
        expect(fake.graph.subIssues.get(ISSUE)?.[0]).toBe(90);
      }),
  );

  effect("claims the spec as implement does", () =>
    Effect.gen(function* () {
      const fake = queuedFake();
      fake.plans.push(PLAN);
      const { before } = yield* planWith(fake, [approve]);
      expect(before).toEqual(["ended-at-park"]);

      expect(fake.comments.some((comment) => Option.isSome(claimMarker.read(comment.body)))).toBe(
        true,
      );
    }),
  );
});

describe("implement, with a plan's tasks", () => {
  effect("holds an issue an open issue blocks, and takes it once its blocker closes", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
      fake.graph.made.set(50, madeIssue(50, ""));
      fake.graph.blockedBy.set(ISSUE, [50]);
      expect(
        (yield* flowTriggered(fake, implement)).map((found) => [found.key, found.held]),
      ).toEqual([[`issue-${ISSUE}`, "waits on #50"]]);

      fake.graph.made.set(50, madeIssue(50, "", "closed"));
      expect(
        (yield* flowTriggered(fake, implement)).map((found) => [
          found.key,
          Option.isNone(Option.fromUndefinedOr(found.held)),
        ]),
      ).toEqual([[`issue-${ISSUE}`, true]]);
    }),
  );
});
