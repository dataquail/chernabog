// The epic document parked in a CI job (audit W8, ADR 0021 decision 4): a
// run ends at the epic's park between rounds, a phase boundary, and a new
// run starts its rounds from what the waiting record kept. The documents'
// waits for CI wait in their runs now; an organism parks on a park step of
// its own (ADR 25, decision 11, organism-park.test.ts).

import {
  Blocks,
  Claims,
  DEFAULT_LABELS,
  Epic,
  type Flow,
  type LinkedIssue,
  Plan,
  type WorkItem,
} from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { mayStart } from "../src/modules/runs/domain/run/work-item.value-object.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { listRunWaitsHandler } from "../src/modules/runs/queries/list-run-waits.handler.ts";
import { documentOf, EPIC_DOCUMENT, loadFlow } from "./compose-harness.ts";
import { effect } from "./effect-test.ts";
import {
  type EngineRun,
  type Fake,
  flowTriggered,
  item,
  makeFake,
  repo,
  runUntil,
} from "./sdk-fakes.ts";

// The engine runs below take milliseconds alone, but under the whole suite's
// load the engine's runner can miss health checks for seconds.
const ENGINE_TIMEOUT = 60_000;

describe("the epic document", () => {
  const EPIC = 40;
  const EPIC_ITEM = Claims.epic(EPIC);
  const loaded = loadFlow(documentOf(EPIC_DOCUMENT));
  const fresh = item(`issue-${EPIC}`, { issue: EPIC });

  const madeIssue = (number: number, title: string): LinkedIssue => ({
    number,
    title,
    body: "",
    url: `https://github.com/dataquail/demo/issues/${number}`,
    createdAt: "2026-10-21T00:00:00Z",
    labels: [],
    assignees: [],
    state: "open",
  });

  // The epic in a CI job: #10, then #11 on it; and #12 on its own.
  const epicFake = () => {
    const fake = makeFake("approve", { ciJob: true });
    fake.graph.made.set(EPIC, madeIssue(EPIC, "An epic"));
    fake.setLabels(EPIC, [Plan.LABELS.epic]);

    for (const [number, blockedBy] of [
      [10, []],
      [11, [10]],
      [12, []],
    ] as const) {
      fake.graph.made.set(number, madeIssue(number, `Task ${number}`));
      fake.setLabels(number, [DEFAULT_LABELS.eligible]);
      fake.graph.blockedBy.set(number, [...blockedBy]);
      fake.graph.subIssues.set(EPIC, [...(fake.graph.subIssues.get(EPIC) ?? []), number]);
    }

    return fake;
  };

  const parkedAt = (round: number) => (run: EngineRun) =>
    Effect.map(listRunWaitsHandler({ runId: run.id, signal: Epic.LAYER_CHANGED }), ({ waits }) =>
      waits.some((wait) => wait.deferred === `${Epic.LAYER_CHANGED}:epic-${round}`),
    );

  const offered = (fake: Fake, flow: Flow) =>
    Effect.flatMap(flowTriggered(fake, flow), (items) => Effect.fromOption(Arr.head(items))).pipe(
      Effect.orDie,
    );

  test("starts its rounds from what a parked run kept, or afresh", () => {
    const resumed: WorkItem = item(`issue-${EPIC}`, {
      issue: EPIC,
      resumeEpic: {
        fingerprint: "f",
        tasks: { attempts: [[10, 1]], handedBack: [10] },
        layers: { attempts: [[7, 2]], recorded: [], below: [], caughtUp: [7] },
      },
    });

    const tasks = Blocks.loopStates["epic.tasks"](resumed);
    expect([[...tasks.attempts], [...tasks.handedBack], [...tasks.withPerson]]).toEqual([
      [[10, 1]],
      [10],
      [],
    ]);

    const upkeep = Blocks.loopStates["stack.upkeep"](resumed);
    expect([[...upkeep.attempts], [...upkeep.caughtUp]]).toEqual([[[7, 2]], [7]]);

    expect(Blocks.loopStates["epic.tasks"](fresh).attempts.size).toBe(0);
  });

  // Who has a task or a layer is its own record's (with-person), not the
  // epic's: a waiting record from before that still lists one says nothing.
  test("a stale with-person list in the epic's record holds no task or layer", () => {
    const stale: WorkItem = item(`issue-${EPIC}`, {
      issue: EPIC,
      resumeEpic: {
        fingerprint: "f",
        tasks: { attempts: [[12, 1]], handedBack: [], withPerson: [12] },
        layers: { attempts: [], recorded: [], withPerson: [7], below: [], caughtUp: [] },
      },
    });

    expect([...Blocks.loopStates["epic.tasks"](stale).withPerson]).toEqual([]);
    expect([...Blocks.loopStates["stack.upkeep"](stale).withPerson]).toEqual([]);
    expect(Epic.resuming(stale)).toEqual(
      Option.some({
        fingerprint: "f",
        tasks: { attempts: [[12, 1]], handedBack: [] },
        layers: { attempts: [], recorded: [], below: [], caughtUp: [] },
      }),
    );
  });

  effect(
    "a new run carries on with the attempts the parked one kept, rather than starting afresh",
    () =>
      Effect.gen(function* () {
        const flow = yield* loaded;
        const handle = flowHandle(repo, "epic", flow);
        const fake = epicFake();
        // #12's agent answers with questions the first time.
        fake.author.asks.push("/tmp/demo-worktrees/auto/issue-12");

        // #10 and #12 in its first round, #11 once #10 is done in its second, and
        // nothing left to start in its third.
        yield* runUntil(handle, fake, fresh, parkedAt(3));
        fake.refs.clear();
        expect(fake.phases()[EPIC_ITEM]).toBe("waiting");

        // A person answers, and hands #12 back: the epic is offered again,
        // as work a run may start, with its record's data.
        fake.setLabels(12, [DEFAULT_LABELS.eligible]);
        const again = yield* offered(fake, flow);
        expect(mayStart(again)).toBe(true);

        // A new run counts its rounds afresh: #12 in its first, then nothing left to start.
        yield* runUntil(handle, fake, again, parkedAt(2));

        // The new run took #12 up as its second attempt, and started nothing else again.
        const steps = fake.steps.flatMap(Option.toArray);
        expect(steps).toContain("implement#task-12-2");

        for (const once of ["implement#task-10", "implement#task-11", "implement#task-12"]) {
          expect(steps.filter((step) => step === once)).toHaveLength(1);
        }
      }),
    ENGINE_TIMEOUT,
  );
});
