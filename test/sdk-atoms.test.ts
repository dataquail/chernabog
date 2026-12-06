import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  type AtomContract,
  brokenAtoms,
  currentAtoms,
  parseAtoms,
  renderAtoms,
  sdkAtomsFile,
} from "../scripts/sdk-atoms.ts";
import { effect } from "./effect-test.ts";

const recorded = { "ci.await": { inputs: { pr: "required" }, output: "nothing" } };

// gate.local as ATOMS.json records it before it takes a session.
const gate = {
  "gate.local": {
    inputs: { worktree: "required", lane: "optional" },
    inputKinds: { worktree: "WorktreePath", lane: "LaneId" },
    fixed: [],
    either: [],
    output: "nothing",
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    stepNames: ["local-gate"],
  },
};

const BROKEN = (name: string) =>
  `atom "${name}"'s contract changed other than by an optional input; ship the change as a new atom beside it (${name}@2)`;

// gate.local, with `change` made to its contract.
const gateWith = (change: (contract: (typeof gate)["gate.local"]) => AtomContract) => ({
  "gate.local": change(gate["gate.local"]),
});

describe("atoms only grow within an SDK major", () => {
  test("a new required input breaks an atom", () => {
    const changed = {
      "ci.await": { inputs: { pr: "required", within: "required" }, output: "nothing" },
    };

    expect(brokenAtoms(recorded, changed)).toEqual([BROKEN("ci.await")]);
  });

  test("a new optional input grows it, with its kind and as a fixed value or either way", () => {
    const grown = gateWith((was) => ({
      ...was,
      inputs: { ...was.inputs, session: "optional", scope: "optional" },
      inputKinds: { ...was.inputKinds, session: "AgentSession", scope: "a step-name scope" },
      either: ["scope"],
    }));

    expect(brokenAtoms(gate, grown)).toEqual([]);
  });

  test("an input it no longer requires grows it", () => {
    const grown = gateWith((was) => ({
      ...was,
      inputs: { ...was.inputs, worktree: "optional" },
    }));

    expect(brokenAtoms(gate, grown)).toEqual([]);
  });

  test("an input it now requires, gone, or retyped breaks it", () => {
    const required = gateWith((was) => ({
      ...was,
      inputs: { ...was.inputs, lane: "required" },
    }));

    const gone = gateWith((was) => ({
      ...was,
      inputs: { worktree: "required" },
      inputKinds: { worktree: "WorktreePath" },
    }));

    const retyped = gateWith((was) => ({
      ...was,
      inputKinds: { ...was.inputKinds, worktree: "BranchName" },
    }));

    const fixedNow = gateWith((was) => ({ ...was, fixed: ["worktree"] }));

    for (const changed of [required, gone, retyped, fixedNow]) {
      expect(brokenAtoms(gate, changed)).toEqual([BROKEN("gate.local")]);
    }
  });

  test("an optional input beside a change to its output, failures or step names breaks it", () => {
    for (const change of [
      { output: "the gate's result" },
      { raises: ["NeedsHuman", "StepFailed"] },
      { stepNames: ["local-gate", "gate"] },
    ]) {
      const changed = gateWith((was) => ({
        ...was,
        ...change,
        inputs: { ...was.inputs, session: "optional" },
        inputKinds: { ...was.inputKinds, session: "AgentSession" },
      }));

      expect(brokenAtoms(gate, changed)).toEqual([BROKEN("gate.local")]);
    }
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
