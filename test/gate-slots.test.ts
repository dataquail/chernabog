// The local gate runs its commands holding a gate slot (machine config's
// `gates:`), so gates on one machine take turns, sandboxed or not.

import { defineFlow, GateSlots, Implement, NeedsHuman } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { effect } from "./effect-test.ts";
import { item, makeFake, repoAs, runToEnd, settings, summaryOf } from "./sdk-fakes.ts";

const gated = (events: Array<string>, commands: ReadonlyArray<string>) => {
  const fake = makeFake("approve", { localGate: commands });

  const held = GateSlots.of({
    hold: (use) =>
      Effect.gen(function* () {
        events.push("slot taken");
        const result = yield* Effect.exit(use);
        events.push("slot let go");

        return yield* result;
      }),
  });

  const handle = flowHandle(
    repoAs({ ...settings, localGate: commands }),
    "gate",
    defineFlow({
      trigger: Effect.succeed([]),
      workflow: () =>
        Implement.localGate("/tmp/demo-worktrees/auto/issue-3", { id: "g" }).pipe(
          Effect.provideService(GateSlots, held),
          Effect.as("gated"),
          Effect.catchTags({ NeedsHuman: (human) => Effect.fail(new NeedsHuman(human)) }),
        ),
    }),
  );

  return { fake, handle };
};

describe("the local gate's slot", () => {
  effect("is held around the gate's commands and let go once they pass", () =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const { fake, handle } = gated(events, ["true"]);
      const run = yield* runToEnd(handle, fake, item("gate"));

      expect(summaryOf(run)).not.toContain("failed");
      expect(events).toEqual(["slot taken", "slot let go"]);
    }),
  );
});
