// The local gate runs its commands holding a gate slot (machine config's
// `gates:`), so gates on one machine take turns, sandboxed or not.

import { defineFlow, GateSlots, Implement, NeedsHuman } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { Exec } from "../src/platform/exec.ts";
import { bunExecutable } from "../src/platform/self.ts";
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

// A process holding the machine's one slot for a moment, logging when it
// starts and ends: a sandboxed gate is a process on the host like this.
const holderSource = (dir: string, log: string, tag: string) => `
import { BunServices } from "@effect/platform-bun";
import { appendFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as FileSystem from "effect/FileSystem";
import { gateSlotsAt } from "./src/platform/gate-slots.ts";

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* gateSlotsAt(fs, "${dir}", 1).hold(
      Effect.sync(() => appendFileSync("${log}", "start ${tag}\\n")).pipe(
        Effect.andThen(Effect.sleep("1 second")),
        Effect.andThen(Effect.sync(() => appendFileSync("${log}", "end ${tag}\\n"))),
      ),
      Effect.void,
    );
  }).pipe(Effect.provide(BunServices.layer)),
);
`;

describe("gate slots across processes", () => {
  effect("two gates started at once take turns and never overlap", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-gates-" });
      const root = yield* (yield* Path.Path).fromFileUrl(new URL("..", import.meta.url));
      const log = `${dir}/gate.log`;

      const exits = yield* Effect.forEach(
        ["a", "b"],
        (tag) =>
          Exec.use((exec) =>
            exec.run(bunExecutable(), ["-e", holderSource(`${dir}/gates`, log, tag)], {
              cwd: root,
            }),
          ),
        { concurrency: 2 },
      );

      expect(exits.map((exit) => [exit.exitCode, exit.stderr])).toEqual([
        [0, ""],
        [0, ""],
      ]);

      const lines = (yield* fs.readFileString(log)).split("\n").filter((line) => line !== "");
      const first = (lines[0] ?? "").slice("start ".length);
      const second = ["a", "b"].filter((tag) => tag !== first)[0] ?? "";

      expect(lines).toEqual([`start ${first}`, `end ${first}`, `start ${second}`, `end ${second}`]);
    }).pipe(Effect.provide(Exec.layer)),
  );
});
