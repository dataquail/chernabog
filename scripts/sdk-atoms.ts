// The record of the SDK's atoms and their contracts, packages/sdk/ATOMS.json:
// what each takes (inputs and their kinds), what it gives (output, outcomes),
// the failures it raises and its step names. Atoms only grow within an SDK
// major (docs/adr/0025-recipes-are-atoms-molecules-and-organisms.md, decision
// 8), as core does (ADR 0004): a contract that must break ships as a new atom
// beside the old (`ci.await@2`), and the old goes at the next major.
// `bun scripts/gen-sdk-atoms.ts` writes the file; it refuses a change to an
// atom already recorded, or one that has gone, unless told it is a major.

import { fileURLToPath } from "node:url";

import { Blocks } from "../packages/sdk/src/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export const sdkAtomsFile = `${ROOT}packages/sdk/ATOMS.json`;

export type AtomContract = Readonly<Record<string, unknown>>;

export type AtomRecord = Readonly<Record<string, AtomContract>>;

const contractOf = (block: (typeof Blocks.catalogue)[keyof typeof Blocks.catalogue]) => ({
  inputs: block.inputs,
  inputKinds: block.inputKinds,
  fixed: block.fixed,
  either: block.either,
  output: block.outputKinds,
  outcomes: block.outcomeKinds,
  raises: Object.keys(block.failures).toSorted(),
  stepNames: block.stepNames,
});

const sorted = <A>(entries: Record<string, A>): Record<string, A> =>
  Object.fromEntries(Object.entries(entries).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

// What the SDK declares now.
export const currentAtoms = (): AtomRecord =>
  sorted(
    Object.fromEntries(
      Object.entries(Blocks.catalogue).map(([name, block]) => [name, contractOf(block)]),
    ),
  );

export const renderAtoms = (record: AtomRecord): string =>
  `${JSON.stringify(sorted({ ...record }), null, 2)}\n`;

// Every way `current` breaks `recorded`: an atom gone, or its contract
// changed. An atom only in `current` is growth.
export const brokenAtoms = (recorded: AtomRecord, current: AtomRecord): ReadonlyArray<string> =>
  Object.entries(recorded).flatMap(([name, contract]) => {
    const now = current[name];

    if (now === undefined) {
      return [`atom "${name}" is gone; atoms only grow within a major`];
    }

    return JSON.stringify(now) === JSON.stringify(contract)
      ? []
      : [`atom "${name}"'s contract changed; ship the change as a new atom beside it (${name}@2)`];
  });
