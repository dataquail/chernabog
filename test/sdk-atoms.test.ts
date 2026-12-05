import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  brokenAtoms,
  currentAtoms,
  parseAtoms,
  renderAtoms,
  sdkAtomsFile,
} from "../scripts/sdk-atoms.ts";
import { effect } from "./effect-test.ts";

const recorded = { "ci.await": { inputs: { pr: "required" }, output: "nothing" } };

describe("atoms only grow within an SDK major", () => {
  test("changing an atom's input in place is broken", () => {
    const changed = {
      "ci.await": { inputs: { pr: "required", within: "required" }, output: "nothing" },
    };

    expect(brokenAtoms(recorded, changed)).toEqual([
      `atom "ci.await"'s contract changed; ship the change as a new atom beside it (ci.await@2)`,
    ]);
  });

  test("an atom that has gone is broken", () => {
    expect(brokenAtoms(recorded, {})).toEqual([
      `atom "ci.await" is gone; atoms only grow within a major`,
    ]);
  });

  test("adding ci.await@2 beside the old passes", () => {
    const grown = {
      ...recorded,
      "ci.await@2": { inputs: { pr: "required", within: "required" }, output: "nothing" },
    };

    expect(brokenAtoms(recorded, grown)).toEqual([]);
  });
});

effect("packages/sdk/ATOMS.json is what the SDK declares, and breaks no recorded atom", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(sdkAtomsFile);

    expect(brokenAtoms(parseAtoms(text), currentAtoms())).toEqual([]);
    expect(text).toBe(renderAtoms(currentAtoms()));
  }),
);
