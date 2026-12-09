import { describe, expect } from "bun:test";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";

import { effect } from "../../test/effect-test.ts";
import { gateSlotsAt } from "./gate-slots.ts";

const scratch = FileSystem.FileSystem.use((fs) =>
  fs.makeTempDirectoryScoped({ prefix: "chernabog-gates-" }),
);

// A gate that says it has started and runs until it is let go.
const gateOver = (slots: ReturnType<typeof gateSlotsAt>, waiting: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<string>();
    const letGo = yield* Deferred.make<string>();

    const fiber = yield* Effect.forkScoped(
      slots.hold(
        Deferred.succeed(started, "started").pipe(Effect.andThen(Deferred.await(letGo))),
        waiting,
      ),
    );

    return { started, letGo, fiber };
  });

describe("gate slots", () => {
  effect("one slot holds a second gate back until the first lets go", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = `${yield* scratch}/gates`;
      const slots = gateSlotsAt(fs, dir, 1);
      const first = yield* gateOver(slots, Effect.void);
      yield* Deferred.await(first.started);

      const sawWait = yield* Deferred.make<string>();

      const second = yield* gateOver(
        slots,
        Deferred.succeed(sawWait, "waited").pipe(Effect.asVoid),
      );

      yield* Deferred.await(sawWait);
      expect(yield* Deferred.isDone(second.started)).toBe(false);

      yield* Deferred.succeed(first.letGo, "go");
      yield* Deferred.await(second.started);
      expect(yield* fs.exists(`${dir}/slot-0.lock`)).toBe(true);

      yield* Deferred.succeed(second.letGo, "go");
      yield* Fiber.join(second.fiber);
      expect(yield* fs.exists(`${dir}/slot-0.lock`)).toBe(false);
    }),
  );

  effect("two slots let two gates run at once and hold a third back", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const slots = gateSlotsAt(fs, `${yield* scratch}/gates`, 2);
      const first = yield* gateOver(slots, Effect.void);
      const second = yield* gateOver(slots, Effect.void);
      yield* Deferred.await(first.started);
      yield* Deferred.await(second.started);

      const sawWait = yield* Deferred.make<string>();
      const third = yield* gateOver(slots, Deferred.succeed(sawWait, "waited").pipe(Effect.asVoid));
      yield* Deferred.await(sawWait);
      expect(yield* Deferred.isDone(third.started)).toBe(false);
    }),
  );

  effect("the slot is let go when its gate fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = `${yield* scratch}/gates`;

      yield* gateSlotsAt(fs, dir, 1).hold(Effect.fail("broke"), Effect.void).pipe(Effect.ignore);

      expect(yield* fs.exists(`${dir}/slot-0.lock`)).toBe(false);
    }),
  );

  effect("a slot its holder left when it died is taken over", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = `${yield* scratch}/gates`;
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* fs.writeFileString(
        `${dir}/slot-0.lock`,
        JSON.stringify({ pid: 2 ** 22 + 1, purpose: "a crash", since: "2026-10-23T00:00:00Z" }),
      );

      const ran = yield* gateSlotsAt(fs, dir, 1).hold(Effect.succeed("ran"), Effect.void);

      expect(ran).toBe("ran");
    }),
  );
});
