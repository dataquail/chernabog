// The record of the SDK's atoms and their contracts, packages/sdk/ATOMS.json:
// what each takes (inputs and their kinds), what it gives (output, outcomes),
// the failures it raises and its step names. Atoms only grow within an SDK
// major (docs/adr/0025-recipes-are-atoms-molecules-and-organisms.md, decision
// 8), as core does (ADR 0004): a new atom, or an optional input on one, is
// growth; a contract that must break ships as a new atom beside the old
// (`ci.await@2`), and the old goes at the next major.
// `bun scripts/gen-sdk-atoms.ts` writes the file; it refuses a change that
// breaks an atom already recorded, or one that has gone, unless told it is a
// major.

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

// What a contract says of its inputs: whether each is required, what each
// takes, and which may be given as a fixed value.
const InputParts = Schema.Struct({
  inputs: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  inputKinds: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  fixed: Schema.optionalKey(Schema.Array(Schema.String)),
  either: Schema.optionalKey(Schema.Array(Schema.String)),
});

const partsOf = (contract: AtomContract): typeof InputParts.Type =>
  Option.getOrElse(Schema.decodeOption(InputParts)(contract), () => ({}));

// An input `was` required and `now` takes optionally still has every caller
// that wires it, so it reads as it was.
const needAsBefore = (was: Option.Option<string>, need: string) => {
  if (Option.contains(was, "required") && need === "optional") {
    return "required";
  }

  return need;
};

// `now` as `was` would read it, if `now` only grew it (ADR 25, decision 8, as
// amended): an input `now` adds that a caller needn't wire, with its kind and
// where it may be given, is left out, and an input `was` required that `now`
// takes optionally is read as required. What's left must be `was` exactly.
const asBefore = (was: AtomContract, now: AtomContract): AtomContract => {
  const before = partsOf(was).inputs ?? {};
  const after = partsOf(now);
  const inputs = after.inputs ?? {};

  const added = Object.keys(inputs).filter(
    (input) => !Record.has(before, input) && inputs[input] === "optional",
  );

  const kept = (input: string) => !added.includes(input);
  const read: Record<string, unknown> = { ...now };

  read.inputs = Record.fromEntries(
    Object.entries(inputs)
      .filter(([input]) => kept(input))
      .map(([input, need]) => [input, needAsBefore(Record.get(before, input), need)]),
  );

  if ("inputKinds" in now) {
    read.inputKinds = Record.filter(after.inputKinds ?? {}, (_, input) => kept(input));
  }

  if ("fixed" in now) {
    read.fixed = (after.fixed ?? []).filter(kept);
  }

  if ("either" in now) {
    read.either = (after.either ?? []).filter(kept);
  }

  return read;
};

// Every way `current` breaks `recorded`: an atom gone, or its contract
// changed other than by growing. An atom only in `current` is growth, and so
// is an optional input an atom gains, or one it no longer requires; a new
// required input, an input gone or retyped, and any change to its output,
// outcomes, failures, step names or claims break it.
export const brokenAtoms = (recorded: AtomRecord, current: AtomRecord): ReadonlyArray<string> =>
  Object.entries(recorded).flatMap(([name, contract]) =>
    Option.match(Record.get(current, name), {
      onNone: () => [`atom "${name}" is gone; atoms only grow within a major`],
      onSome: (now) =>
        Arr.filter(
          [
            `atom "${name}"'s contract changed other than by an optional input; ship the change as a new atom beside it (${name}@2)`,
          ],
          () => !isDeepStrictEqual(asBefore(contract, now), contract),
        ),
    }),
  );
