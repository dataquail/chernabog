// The record of the SDK's atoms and their contracts, packages/sdk/ATOMS.json:
// what each takes (inputs and their kinds), what it gives (output, outcomes),
// the failures it raises and its step names. Atoms only grow within an SDK
// major (docs/adr/0025-recipes-are-atoms-molecules-and-organisms.md, decision
// 8), as core does (ADR 0004): a contract that must break ships as a new atom
// beside the old (`ci.await@2`), and the old goes at the next major.
// `bun scripts/gen-sdk-atoms.ts` writes the file; it refuses a change to an
// atom already recorded, or one that has gone, unless told it is a major.

import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import * as Blocks from "../packages/sdk/src/blocks.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export const sdkAtomsFile = `${ROOT}packages/sdk/ATOMS.json`;

export type AtomContract = Readonly<Record<string, unknown>>;

export type AtomRecord = Readonly<Record<string, AtomContract>>;

// The record as a file holds it.
export const parseAtoms = (text: string): AtomRecord =>
  Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    ),
  )(text);

const contractOf = (block: (typeof Blocks.catalogue)[keyof typeof Blocks.catalogue]) => ({
  inputs: block.inputs,
  inputKinds: block.inputKinds,
  fixed: block.fixed,
  either: block.either,
  output: block.outputKinds,
  outcomes: block.outcomeKinds,
  raises: [...block.raises],
  stepNames: block.stepNames,
  // What it claims, which a run that takes a park up claims again as it says;
  // none for an atom that claims nothing, so its record is as it was.
  ...Option.match(block.claims, {
    onNone: () => ({}),
    onSome: (claims) => ({ claims: { item: claims.item, keepOn: [...claims.keepOn] } }),
  }),
});

const sorted = <A>(entries: Record<string, A>): Record<string, A> =>
  Object.fromEntries(Object.entries(entries).toSorted(([a], [b]) => Order.String(a, b)));

// What the SDK declares now.
export const currentAtoms = (): AtomRecord =>
  sorted(
    Object.fromEntries(
      Object.entries(Blocks.catalogue).map(([name, block]) => [name, contractOf(block)]),
    ),
  );

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

// One atom a line, so a change to one is a one-line diff.
export const renderAtoms = (record: AtomRecord): string =>
  `{\n${Object.entries(sorted({ ...record }))
    .map(([name, contract]) => `  ${encodeJson(name)}: ${encodeJson(contract)}`)
    .join(",\n")}\n}\n`;

// Every way `current` breaks `recorded`: an atom gone, or its contract
// changed. An atom only in `current` is growth.
export const brokenAtoms = (recorded: AtomRecord, current: AtomRecord): ReadonlyArray<string> =>
  Object.entries(recorded).flatMap(([name, contract]) =>
    Option.match(Record.get(current, name), {
      onNone: () => [`atom "${name}" is gone; atoms only grow within a major`],
      onSome: (now) =>
        Arr.filter(
          [
            `atom "${name}"'s contract changed; ship the change as a new atom beside it (${name}@2)`,
          ],
          () => !isDeepStrictEqual(now, contract),
        ),
    }),
  );
