// Writes packages/sdk/ATOMS.json: the SDK's atoms and their contracts.
// Run after adding an atom and review the diff: bun scripts/gen-sdk-atoms.ts
// Pass --major at an SDK major, to let atoms change or go.

import { BunRuntime, BunServices } from "@effect/platform-bun";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  type AtomRecord,
  brokenAtoms,
  currentAtoms,
  parseAtoms,
  renderAtoms,
  sdkAtomsFile,
} from "./sdk-atoms.ts";

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const current = currentAtoms();
  const exists = yield* fs.exists(sdkAtomsFile);
  let recorded: AtomRecord = {};

  if (exists) {
    recorded = parseAtoms(yield* fs.readFileString(sdkAtomsFile));
  }

  const broken = brokenAtoms(recorded, current);

  if (broken.length > 0 && !Bun.argv.includes("--major")) {
    return yield* Effect.die(broken.join("\n"));
  }

  yield* fs.writeFileString(sdkAtomsFile, renderAtoms(current));
  yield* Console.log(`wrote ${sdkAtomsFile}`);
});

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)));
