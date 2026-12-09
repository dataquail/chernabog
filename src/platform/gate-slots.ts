// The machine's gate slots: how many local gates may run at once across every
// run and process here, sandboxed or not. A gate runs tsgolint and a parallel
// test suite, and several at once starve the machine until lint is killed and
// the daemon and acceptance tests time out. A slot is a lock file in the
// chernabog home, held by the process that runs the gate on the host (a
// sandbox's commands are containers it starts), so no lock lives in a
// container's own /tmp. A slot a dead process held is taken over.

import { GateSlots } from "@chernabog/core";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { createLock, LockState, lockState, takeOverLock } from "./lock.ts";

const POLL = Duration.millis(500);
const REMIND_EVERY = Duration.seconds(30);

export const gateSlotPath = (dir: string, slot: number) => `${dir}/slot-${slot}.lock`;

// Takes a free slot among `slots`, or none when every one is held by a live process.
const takeFree = (fs: FileSystem.FileSystem, dir: string, slots: number, purpose: string) =>
  Effect.gen(function* () {
    const withFs = Effect.provideService(FileSystem.FileSystem, fs);

    for (let slot = 0; slot < slots; slot++) {
      const path = gateSlotPath(dir, slot);

      for (let attempt = 0; attempt < 3; attempt++) {
        if (yield* createLock(path, purpose).pipe(withFs)) {
          return slot;
        }

        const state = yield* lockState(path).pipe(withFs);

        if (!LockState.$is("Abandoned")(state)) {
          break;
        }

        yield* takeOverLock(path, state.text).pipe(withFs);
      }
    }

    return -1;
  });

const acquire = (
  fs: FileSystem.FileSystem,
  dir: string,
  slots: number,
  waiting: Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    yield* fs.makeDirectory(dir, { recursive: true });
    let reminded = false;
    let since = 0;

    for (;;) {
      // A taken slot is returned, never lost to an interrupt; the wait is not.
      const slot = yield* Effect.uninterruptible(takeFree(fs, dir, slots, "local gate"));

      if (slot >= 0) {
        return slot;
      }

      since += Duration.toMillis(POLL);

      if (!reminded || since >= Duration.toMillis(REMIND_EVERY)) {
        reminded = true;
        since = 0;
        yield* waiting;
      }

      yield* Effect.sleep(POLL);
    }
  }).pipe(Effect.orDie);

export const gateSlotsAt = (fs: FileSystem.FileSystem, dir: string, slots: number) =>
  GateSlots.of({
    // Waiting for a slot can be interrupted, as a cancelled run's is; once
    // taken, the slot is let go however `use` ends.
    hold: (use, waiting) =>
      Effect.uninterruptibleMask((restore) =>
        restore(acquire(fs, dir, Math.max(1, slots), waiting)).pipe(
          Effect.flatMap((slot) =>
            restore(use).pipe(
              Effect.ensuring(
                fs.remove(gateSlotPath(dir, slot), { force: true }).pipe(Effect.ignore),
              ),
            ),
          ),
        ),
      ),
  });

export const GateSlotsLive = (dir: string, slots: number) =>
  Layer.effect(
    GateSlots,
    FileSystem.FileSystem.use((fs) => Effect.succeed(fs)).pipe(
      Effect.map((fs) => gateSlotsAt(fs, dir, slots)),
    ),
  );
