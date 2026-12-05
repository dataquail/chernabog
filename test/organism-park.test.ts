// An organism's park (ADR 25, decision 11): a run records the park's phase
// on its item, with what it carries, and ends there. The document's source
// holds the item while the park's until says it hasn't settled, offers it
// once it has, and offers it expired past within; a new run takes the claim
// again and starts at the park's resume node, with what was carried, or runs
// the park's expired steps.

import { Compose, DEFAULT_LABELS, type Flow, Phases, Resume } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { mayStart } from "../src/modules/runs/domain/run/work-item.value-object.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { compileErrors, documentOf, generated, loadFlow, willCompile } from "./compose-harness.ts";
import { effect } from "./effect-test.ts";
import { PARKING_DOCUMENT } from "./organism-park-harness.ts";
import {
  type Fake,
  flowTriggered,
  ISSUE,
  item,
  makeFake,
  PULL,
  repo,
  runToEnd,
  summaryOf,
} from "./sdk-fakes.ts";

// The engine runs below take milliseconds alone, but under the whole suite's
// load the engine's runner can miss health checks for seconds.
const ENGINE_TIMEOUT = 60_000;

const ISSUE_ITEM = Phases.issueItem(ISSUE);
const POOL = { reviewers: ["zach", "data-quail"] };

const parking = documentOf(PARKING_DOCUMENT);

willCompile(parking);

// The document with `from` in it replaced by `to`.
const edited = (from: string, to: string) => {
  expect(PARKING_DOCUMENT).toContain(from);

  return documentOf(PARKING_DOCUMENT.replace(from, to));
};

const problemsOf = (document: Compose.FlowDocument) =>
  Result.match(Compose.generate(document), {
    onFailure: (problems) => problems.map((problem) => `${problem.path}: ${problem.message}`),
    onSuccess: () => [],
  });

// The record's data on the fake's issue.
const dataOf = (fake: Fake) =>
  Option.getOrThrow(
    Option.flatMap(Option.fromUndefinedOr(fake.records().get(ISSUE_ITEM)), (record) => record.data),
  );

// The items the document's trigger offers from its park.
const takenUp = (fake: Fake, flow: Flow) =>
  flowTriggered(fake, flow).pipe(
    Effect.map((items) => items.filter((found) => Option.isSome(Resume.takenUp(found)))),
    Effect.orDie,
  );

const onlyTakenUp = (fake: Fake, flow: Flow) =>
  Effect.flatMap(takenUp(fake, flow), (items) => Effect.fromOption(Arr.head(items))).pipe(
    Effect.orDie,
  );

describe("an organism that parks", () => {
  const loaded = loadFlow(parking);
  const work = item(`issue-${ISSUE}`, { issue: ISSUE });

  const queued = () => {
    const fake = makeFake("approve", POOL);
    fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);

    return fake;
  };

  // Runs the document on a queued issue until it parks on its pull
  // request's pending CI, and lets go of every claim, as the run's end does.
  const parked = (flow: Flow) =>
    Effect.gen(function* () {
      const fake = queued();
      fake.merge.ci = { state: "pending", waitingOn: ["test"] };
      const run = yield* runToEnd(flowHandle(repo, "implement", flow), fake, work);
      fake.refs.clear();

      return { fake, run };
    });

  effect(
    "compiles",
    () =>
      Effect.gen(function* () {
        expect(yield* compileErrors(parking)).toEqual([]);
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "records its phase on the issue, with what it carries, and ends there",
    () =>
      Effect.gen(function* () {
        const { fake, run } = yield* parked(yield* loaded);

        expect(run.status).toBe("ended-at-park");
        expect(fake.phases()[ISSUE_ITEM]).toBe("awaiting-ci");
        const data = dataOf(fake);
        expect(Object.keys(data)).toEqual(["since", "carried"]);
        expect(data.carried).toEqual({ "opened.number": PULL, round: 1 });
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "is held while its until says CI pends, and offered once it settles",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const { fake } = yield* parked(flow);

        const held = yield* takenUp(fake, flow);
        expect(held.map((found) => [found.key, found.held])).toEqual([
          [`issue-${ISSUE}`, `waits on CI for #${PULL}`],
        ]);

        fake.merge.ci = { state: "green" };
        const ready = yield* onlyTakenUp(fake, flow);

        expect(mayStart(ready)).toBe(true);
        expect(Resume.takenUp(ready)).toEqual(
          Option.some({
            phase: "awaiting-ci",
            carried: { "opened.number": PULL, round: 1 },
            expired: false,
          }),
        );
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "a new run takes the claim again and starts at the reading: it implements, pushes and opens nothing again",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const { fake } = yield* parked(flow);
        const asked = fake.requests.length;
        const pushes = fake.git.pushes;

        fake.merge.ci = { state: "green" };

        const finished = yield* runToEnd(
          flowHandle(repo, "implement", flow),
          fake,
          yield* onlyTakenUp(fake, flow),
        );

        expect(finished.status).toBe("done");
        expect(summaryOf(finished)).toBe(
          `#${PULL}: labelled auto:ready-for-person; CI is green: merge it.`,
        );
        expect(fake.requests).toHaveLength(asked);
        expect(fake.git.pushes).toBe(pushes);
        expect(fake.labelsOf(PULL)).toContain("auto:ready-for-person");
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "a new run that finds CI still pending parks again, keeping when the wait began",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const { fake } = yield* parked(flow);
        const since = dataOf(fake).since;

        fake.merge.ci = { state: "green" };
        const resumed = yield* onlyTakenUp(fake, flow);
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        const again = yield* runToEnd(flowHandle(repo, "implement", flow), fake, resumed);

        expect(again.status).toBe("ended-at-park");
        expect(fake.phases()[ISSUE_ITEM]).toBe("awaiting-ci");
        expect(dataOf(fake).since).toEqual(since);
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "a run that takes up a park in a later round parks again in that round",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const fake = makeFake("approve", POOL);
        fake.setLabels(ISSUE, [DEFAULT_LABELS.inProgress]);
        fake.git.opened = true;
        const now = yield* DateTime.now;
        fake.recordPhase(ISSUE_ITEM, "awaiting-ci-2", {
          at: now,
          data: {
            since: DateTime.formatIso(now),
            carried: { "opened.number": PULL, round: 2 },
          },
        });

        fake.merge.ci = { state: "green" };
        const resumed = yield* onlyTakenUp(fake, flow);
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        const again = yield* runToEnd(flowHandle(repo, "implement", flow), fake, resumed);

        expect(again.status).toBe("ended-at-park");
        expect(fake.phases()[ISSUE_ITEM]).toBe("awaiting-ci-2");
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "past within, the item is offered expired, and a new run runs the expired steps",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const fake = makeFake("approve", POOL);
        fake.setLabels(ISSUE, [DEFAULT_LABELS.inProgress]);
        fake.git.opened = true;
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        fake.recordPhase(ISSUE_ITEM, "awaiting-ci", {
          at: DateTime.makeUnsafe(0),
          data: {
            since: DateTime.formatIso(DateTime.makeUnsafe(0)),
            carried: { "opened.number": PULL, round: 1 },
          },
        });

        const late = yield* onlyTakenUp(fake, flow);
        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));
        expect(Option.fromUndefinedOr(late.held)).toEqual(Option.none());

        const finished = yield* runToEnd(flowHandle(repo, "implement", flow), fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("CI didn't settle within a day.");
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.requests).toEqual([]);
      }),
    ENGINE_TIMEOUT,
  );
});

describe("the flow a parking organism compiles to", () => {
  test("takes its item's claim again, as issue.claim's contract says, before any step", () => {
    const flow = generated(parking);
    const again = flow.indexOf("yield* Resume.claimAgainKeeping([]);");

    expect(again).toBeGreaterThan(flow.indexOf("if (Option.isSome($taken)) {"));
    expect(again).toBeLessThan(flow.indexOf("// steps[0]"));
  });

  test("offers its parked items again through the park's until, with what was carried", () => {
    expect(generated(parking)).toContain(
      `{ phase: "awaiting-ci", within: "1 day", until: (_item, taken) => catalogue["ci.settled"].run({ "pr": Resume.carriedAt(taken, "opened.number") as never }) }`,
    );
  });
});

// Declared as the file is collected, so it type-checks with the others.
const carryingWorktree = edited(
  "carry: [opened.number, round]",
  "carry: [opened.number, round, worktree]",
);

willCompile(carryingWorktree);

describe("what a park may carry", () => {
  effect(
    "nothing local to the run, such as its worktree",
    () =>
      Effect.gen(function* () {
        expect(yield* compileErrors(carryingWorktree)).toEqual([
          "Type 'WorktreePath' is not assignable to type 'never'.",
        ]);
      }),
    ENGINE_TIMEOUT,
  );
});

describe("what a park says", () => {
  test("a park whose resume node isn't a step of the flow", () => {
    expect(problemsOf(edited("resume: checks", "resume: nowhere"))).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].resume: no step of the flow is named nowhere",
    );
  });

  test("a resume node in a round, when the park doesn't carry round", () => {
    expect(problemsOf(edited("carry: [opened.number, round]", "carry: [opened.number]"))).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].carry: checks is in a repeat's round, so the park carries round, which the run that takes it up goes on in",
    );
  });

  test("what the steps from the resume node read, from before it, uncarried", () => {
    const problems = problemsOf(edited("carry: [opened.number, round]", "carry: [round]"));

    expect(problems).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0]: checks and the steps after it read opened.number, from before it, and a run that takes up awaiting-ci starts at checks without it: carry it, or read it again after checks",
    );
    expect(problems).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].until.in.pr: until reads opened.number, and its item's source asks it with only the trigger and what awaiting-ci carries: carry it",
    );
  });

  test("expired steps that end done recording no other phase", () => {
    const problems = problemsOf(
      edited(
        `                    - id: late
                      use: pr.handToPerson
                      in: { pr: opened.number }
                      with: { reason: "CI didn't settle within a day." }
                    - end: needs-human
                      reason: late`,
        `                    - end: done`,
      ),
    );

    expect(problems.some((problem) => problem.includes("would be offered again forever"))).toBe(
      true,
    );
  });

  test("a within that isn't a duration", () => {
    expect(problemsOf(edited("within: 1 day", "within: soon"))).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].within: must be how long, such as 1 day or 6 hours",
    );
  });

  test("a park on a subject whose items can't be offered again", () => {
    const problems = problemsOf(edited("subject: issue", "subject: pull-request"));

    expect(problems.some((problem) => problem.includes("can't park yet"))).toBe(true);
  });
});
