// An organism's park (ADR 25, decision 11): a run records the park's phase
// on its item, with what it carries, and ends there. The document's source
// holds the item while the park's until says it hasn't settled, offers it
// once it has, and offers it expired past within; a new run takes the claim
// again and starts at the park's resume node, with what was carried, or runs
// the park's expired steps.

import { Compose, DEFAULT_LABELS, type Flow, type Json, Phases, Resume } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Brand from "effect/Brand";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { Pushed } from "../packages/sdk/src/block.ts";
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

// The park's node, which its record names with its flow.
const PARK_NODE = "steps[6].repeat.steps[0].on.pending.steps[0]";
const PARKED_BY = { flow: "implement", node: PARK_NODE };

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
        expect(fake.phases()[ISSUE_ITEM]).toBe("checks-pending");
        const data = dataOf(fake);
        expect(Object.keys(data)).toEqual(["since", "flow", "node", "key", "persona", "carried"]);
        // The run's work item's key, which the item is offered again under,
        // and the persona that parked, who alone takes it up.
        expect(data).toMatchObject({
          ...PARKED_BY,
          key: `issue-${ISSUE}`,
          persona: fake.people.me,
          carried: { "opened.number": PULL, round: 1 },
        });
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
            phase: "checks-pending",
            carried: { "opened.number": PULL, round: 1 },
            expired: false,
            within: "1 day",
          }),
        );
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "offers only what its own park recorded, not another flow's park on the same phase",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const fake = makeFake("approve", POOL);
        fake.setLabels(ISSUE, [DEFAULT_LABELS.inProgress]);
        fake.merge.ci = { state: "green" };
        const now = yield* DateTime.now;

        const recording = (data: { readonly [key: string]: Json }) => {
          fake.recordPhase(ISSUE_ITEM, "checks-pending", {
            at: now,
            data: { since: DateTime.formatIso(now), ...data },
          });
        };

        recording({ flow: "other", node: PARK_NODE, carried: { "opened.number": PULL } });
        expect(yield* takenUp(fake, flow)).toEqual([]);

        recording({ ...PARKED_BY, node: "steps[0]", carried: { "opened.number": PULL } });
        expect(yield* takenUp(fake, flow)).toEqual([]);

        // A record from anything but a park, such as a block's.
        recording({ pr: PULL });
        expect(yield* takenUp(fake, flow)).toEqual([]);

        recording({ ...PARKED_BY, carried: { "opened.number": PULL, round: 1 } });
        expect((yield* takenUp(fake, flow)).map((found) => found.key)).toEqual([`issue-${ISSUE}`]);
      }),
    ENGINE_TIMEOUT,
  );

  effect(
    "is left for the persona that parked it, while that persona is one of the repo's",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const now = yield* DateTime.now;

        const offeredTo = (personas: ReadonlyArray<string>) => {
          const fake = makeFake("approve", { ...POOL, personas });
          fake.setLabels(ISSUE, [DEFAULT_LABELS.inProgress]);
          fake.merge.ci = { state: "green" };
          fake.recordPhase(ISSUE_ITEM, "checks-pending", {
            at: now,
            data: {
              since: DateTime.formatIso(now),
              ...PARKED_BY,
              persona: "zach",
              carried: { "opened.number": PULL, round: 1 },
            },
          });

          return takenUp(fake, flow);
        };

        const [theirs] = yield* offeredTo(["chernabog-bot", "zach"]);
        const [gone] = yield* offeredTo(["chernabog-bot"]);

        expect(theirs.elsewhere).toBe("parked by zach");
        expect(gone.elsewhere).toBeUndefined();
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
        expect(fake.phases()[ISSUE_ITEM]).toBe("checks-pending");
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
        fake.recordPhase(ISSUE_ITEM, "checks-pending-2", {
          at: now,
          data: {
            since: DateTime.formatIso(now),
            ...PARKED_BY,
            carried: { "opened.number": PULL, round: 2 },
          },
        });

        fake.merge.ci = { state: "green" };
        const resumed = yield* onlyTakenUp(fake, flow);
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        const again = yield* runToEnd(flowHandle(repo, "implement", flow), fake, resumed);

        expect(again.status).toBe("ended-at-park");
        expect(fake.phases()[ISSUE_ITEM]).toBe("checks-pending-2");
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
        fake.recordPhase(ISSUE_ITEM, "checks-pending", {
          at: DateTime.makeUnsafe(0),
          data: {
            since: DateTime.formatIso(DateTime.makeUnsafe(0)),
            ...PARKED_BY,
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
        // It recorded the expired phase first, which no source offers again.
        expect(fake.phases()[ISSUE_ITEM]).toBe("checks-pending-expired");
        expect(yield* takenUp(fake, flow)).toEqual([]);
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
      `{ flow: "implement", node: "${PARK_NODE}", phase: "checks-pending", within: "1 day", until: (_item, taken) => catalogue["ci.settled"].run({ "pr": Resume.carriedAt(taken, "opened.number") as never }) }`,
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
  test("a record of ids and scalars, such as an agent session, read back field by field", () => {
    const carried = Resume.carry({
      author: {
        sessionId: Option.some("session-1"),
        adapter: Option.some("claude"),
        withPerson: false,
      },
      round: 2,
    });

    const taken = Option.some({ phase: "awaiting-fix-ci", carried, expired: false });

    expect(Resume.restore(taken, "author")).toEqual({
      sessionId: Option.some("session-1"),
      adapter: Option.some("claude"),
      withPerson: false,
    });
    expect(Resume.restore(taken, "round")).toBe(2);
  });

  // conflict.askApproverAgain requires the push's proof after the park on
  // the merge's CI: resolve-conflicts carries checked.pushed.
  test("and a block's proof that a push came before the park", () => {
    const carried = Resume.carry({ pushed: new Pushed({}) });
    const taken = Option.some({ phase: "awaiting-conflict-ci", carried, expired: false });

    // It reads back as its tag alone, which is all the block it proves to asks.
    expect(Resume.restore(taken, "pushed")).toEqual({ ...new Pushed({}) });
  });

  test("but no record with a field local to the run, such as a worktree", () => {
    // A worktree's path, branded as the SDK brands one.
    const worktree = Brand.nominal<string & Brand.Brand<"WorktreePath">>()("/tmp/worktree");

    // @ts-expect-error -- the type under test: a worktree is the run's own, in a record as alone.
    expect(Resume.carry({ attempt: { worktree, round: 1 } })).toBeDefined();
    // @ts-expect-error -- the type under test, as alone.
    expect(Resume.carry({ worktree })).toBeDefined();
  });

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
      "steps[6].repeat.steps[0].on.pending.steps[0]: checks and the steps after it read opened.number, from before it, and a run that takes up checks-pending starts at checks without it: carry it, or read it again after checks",
    );
    expect(problems).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].until.in.pr: until reads opened.number, and its item's source asks it with only the trigger and what checks-pending carries: carry it",
    );
  });

  test("a run past within records the expired phase before its expired steps, however they end", () => {
    const flow = generated(parking);
    const expire = flow.indexOf('yield* Resume.expire("checks-pending");');

    expect(expire).toBeGreaterThan(flow.indexOf('if (Resume.expired($taken, "checks-pending")) {'));
    expect(expire).toBeLessThan(
      flow.indexOf("// steps[6].repeat.steps[0].on.pending.steps[0].expired[0]"),
    );
  });

  // Another flow's park site: its source would offer the item as its own.
  // The flow's own site is its park's to take: implement's organism parks on
  // awaiting-ci.
  test("a phase another flow's park site records, whose source would offer the item as its own", () => {
    expect(problemsOf(edited("park: checks-pending", "park: proposed"))).toContain(
      `${PARK_NODE}.park: proposed is where plan: a person's answer to the plan (Plan.awaitAnswer; the plan organism's park) parks, whose source would offer the item as its own: name a phase of the park's own`,
    );
    expect(problemsOf(edited("park: checks-pending", "park: awaiting-ci"))).toEqual([]);
  });

  test("a resume node after the step that leads to the park", () => {
    expect(
      problemsOf(
        documentOf(
          PARKING_DOCUMENT.replace(
            "                - exit: red\n    on:",
            "                - exit: red\n        - id: later\n          use: ci.read\n          in: { pr: opened.number }\n    on:",
          ).replace("resume: checks", "resume: later"),
        ),
      ),
    ).toContain(
      `${PARK_NODE}.resume: later comes after the step that leads to checks-pending: a run that takes it up starts at or before it`,
    );
  });

  test("a forEach before the resume node, whose lanes would all run again", () => {
    const lanes = edited(
      "  - id: ci\n    repeat:",
      "  - id: lanes\n    forEach: trigger.issue\n    as: one\n    scope: epic.task\n    atOnce: '1'\n    steps:\n      - end: done\n  - id: ci\n    repeat:",
    );

    expect(problemsOf(lanes)).toContain(
      `steps[7].repeat.steps[0].on.pending.steps[0].resume: a run that takes checks-pending up passes steps[6], whose lanes would all run again: start it after them, or wait inside the run`,
    );
  });

  test("a park in a repeat within a repeat", () => {
    const parkLines = PARKING_DOCUMENT.slice(
      PARKING_DOCUMENT.indexOf("                - park: checks-pending"),
      PARKING_DOCUMENT.indexOf("            clear:"),
    );

    const nested = documentOf(
      PARKING_DOCUMENT.replace(
        parkLines,
        [
          "                - id: inner",
          "                  repeat:",
          "                    state: {}",
          "                    steps:",
          ...parkLines
            .trimEnd()
            .split("\n")
            .map((line) => `        ${line}`),
          "",
        ].join("\n"),
      ),
    );

    expect(problemsOf(nested)).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].repeat.steps[0]: a park in a repeat within a repeat can't be taken up in its round",
    );
  });

  test("an until that isn't an atom saying whether the item settled, or wired to a value", () => {
    expect(problemsOf(edited("until: { use: ci.settled,", "until: { use: ci.read,"))).toContain(
      `${PARK_NODE}.until.use: ci.read doesn't say whether the item has settled: until names an atom whose output is settled and why, such as ci.settled`,
    );
    expect(problemsOf(edited("in: { pr: opened.number } }", "in: { pr: 7 } }"))).toContain(
      `${PARK_NODE}.until.in.pr: must be a reference to what the park carries, or the trigger's, such as opened.number`,
    );
  });

  test("a within that isn't a duration", () => {
    expect(problemsOf(edited("within: 1 day", "within: soon"))).toContain(
      "steps[6].repeat.steps[0].on.pending.steps[0].within: must be how long, such as 1 day or 6 hours",
    );
  });

  test("a within that reads a setting no block of the flow has, or one that isn't a duration", () => {
    const at = "steps[6].repeat.steps[0].on.pending.steps[0]";

    expect(
      problemsOf(edited("within: 1 day", "within: { setting: ciTimeout, default: 1 day }")),
    ).toEqual([]);
    expect(
      problemsOf(edited("within: 1 day", "within: { setting: shipTimeout, default: 1 day }")),
    ).toContain(
      `${at}.within.setting: no block this flow uses has a setting shipTimeout: name one of theirs, such as mergeHoldTimeout`,
    );
    expect(
      problemsOf(edited("within: 1 day", "within: { setting: ciRounds, default: 1 day }")),
    ).toContain(
      `${at}.within.setting: ciRounds isn't a duration setting: name one that says how long, such as mergeHoldTimeout`,
    );
    expect(
      problemsOf(edited("within: 1 day", "within: { setting: ciTimeout, default: soon }")),
    ).toContain(`${at}.within.default: must be how long, such as 1 day or 6 hours`);
  });

  // Every subject's items can be offered again from a park, the epic's last
  // (#825), so a park sits on any of them.
  test("a park on any subject", () => {
    for (const subject of ["epic", "spec", "merged", "conflict", "changes-asked", "pull-request"]) {
      const problems = problemsOf(edited("subject: issue", `subject: ${subject}`));

      expect(problems.filter((problem) => problem.includes("can't park yet"))).toEqual([]);
    }
  });
});
