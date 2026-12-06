// A molecule's contract as a compile records it (ADR 25, decision 7): what
// its callers rely on, as plain data, so that the next compile can compare a
// molecule of the same major with it and refuse a change its author didn't
// release as a new major. The same rule atoms follow (decision 8,
// scripts/sdk-atoms.ts): a contract may grow within a major, never break.

import { createHash } from "node:crypto";

import { printJson } from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";

import type { Claims, Contract } from "./block.ts";
import type { PlanNode } from "./compose.ts";

export type RecordedContract = {
  readonly about: string;
  // Each input: what it takes, in words, and its type, as the molecule's
  // module declares it from the blocks it is wired into; `optional` for one
  // a caller needn't wire, absent for one it must, so a record from before
  // molecules had optional inputs, and its hash, are as they were.
  readonly inputs: {
    readonly [input: string]: {
      readonly kind: string;
      readonly type: string;
      readonly optional?: true;
    };
  };
  // Each outcome, and what it binds, in words.
  readonly outcomes: { readonly [outcome: string]: string };
  readonly mustRoute: ReadonlyArray<string>;
  readonly raises: ReadonlyArray<string>;
  readonly stepNames: ReadonlyArray<string>;
  readonly before: ReadonlyArray<string>;
  readonly needs: ReadonlyArray<string>;
  readonly opens: ReadonlyArray<string>;
  readonly opensOn: { readonly [outcome: string]: ReadonlyArray<string> };
  readonly closes: ReadonlyArray<string>;
  readonly closesOn: { readonly [outcome: string]: ReadonlyArray<string> };
  readonly suits: ReadonlyArray<string>;
  readonly waits: boolean;
  // The phases it records, as `item:phase`, or `item:phase on outcome`.
  readonly records: ReadonlyArray<string>;
  // What it claims, as `item` or `item keeps on ending, …`; absent for one
  // that claims nothing, as from a record from before claims were in it.
  readonly claims?: string;
};

const sorted = (names: ReadonlyArray<string>) => [...new Set(names)].toSorted();

// An input a caller needn't wire says so; one it must says nothing.
const optionalOf = (need: Option.Option<string>): { readonly optional?: true } =>
  Option.match(
    Option.filter(need, (each) => each === "optional"),
    {
      onNone: () => ({}),
      onSome: () => ({ optional: true as const }),
    },
  );

const isOptional = (input: RecordedContract["inputs"][string]) => input.optional === true;

// A claim as a record writes it: the item, and the endings its markers are
// kept on; nothing for a molecule that claims nothing, so its record and its
// hash are as they were.
const claimsText = (claims: Option.Option<Claims>) =>
  Option.match(claims, {
    onNone: () => ({}),
    onSome: (claim) => ({
      claims: Arr.match(claim.keepOn, {
        onEmpty: () => claim.item,
        onNonEmpty: (keepOn) => `${claim.item} keeps on ${sorted(keepOn).join(", ")}`,
      }),
    }),
  });

const recordedClaims = (contract: RecordedContract) =>
  Option.getOrElse(Option.fromUndefinedOr(contract.claims), () => "none");

const sortedTable = (table: { readonly [key: string]: ReadonlyArray<string> }) =>
  Record.fromEntries(
    Object.entries(table)
      .filter(([, names]) => names.length > 0)
      .toSorted(([one], [other]) => Order.String(one, other))
      .map(([key, names]) => [key, sorted(names)]),
  );

// The contract a molecule's body adds up to, as plain data: `types` is each
// input's type in its module.
// An input's recorded type as the set of block inputs it must fit, `In<"gate.local">["worktree"]`
// and the like, in any order: two records of it are the same type when they
// name the same set, however a body wires them.
const typeParts = (type: string) =>
  [...new Set(type.split(" & ").map((part) => part.trim()))].toSorted();

const sameType = (before: string, after: string) =>
  typeParts(before).join(" & ") === typeParts(after).join(" & ");

export const recordOf = (
  contract: Contract,
  types: { readonly [input: string]: string },
): RecordedContract => ({
  about: contract.about,
  inputs: Record.fromEntries(
    Object.keys(contract.inputKinds)
      .toSorted()
      .map((input) => [
        input,
        {
          kind: contract.inputKinds[input] ?? "",
          type: types[input] ?? "",
          ...optionalOf(Record.get(contract.inputs, input)),
        },
      ]),
  ),
  outcomes: Record.fromEntries(
    Object.keys(contract.outcomeKinds)
      .toSorted()
      .map((outcome) => [outcome, contract.outcomeKinds[outcome] ?? ""]),
  ),
  mustRoute: sorted(contract.mustRoute),
  raises: sorted(contract.raises),
  stepNames: sorted(contract.stepNames),
  before: sorted(contract.before),
  needs: sorted(contract.needs),
  opens: sorted(contract.opens),
  opensOn: sortedTable(contract.opensOn),
  closes: sorted(contract.closes),
  closesOn: sortedTable(contract.closesOn),
  suits: sorted(Option.getOrElse(contract.suits, (): ReadonlyArray<string> => [])),
  waits: contract.waits,
  records: sorted(
    contract.records.map((each) =>
      Option.match(Option.fromUndefinedOr(each.on), {
        onNone: () => `${each.item}:${each.phase}`,
        onSome: (on) => `${each.item}:${each.phase} on ${on}`,
      }),
    ),
  ),
  ...claimsText(contract.claims),
});

const sha256 = (value: Parameters<typeof printJson>[0]) =>
  createHash("sha256").update(printJson(value)).digest("hex");

// The hash of a recorded contract, which the plan carries.
export const contractHash = (contract: RecordedContract) => sha256(contract);

// The hash of a molecule's body: its steps as planned, and the body hash of
// each molecule it uses, so a fix deep down is a new body all the way up.
export const bodyHash = (
  steps: ReadonlyArray<PlanNode>,
  uses: { readonly [key: string]: string },
) =>
  sha256({
    steps,
    uses: Record.fromEntries(
      Object.entries(uses).toSorted(([one], [other]) => Order.String(one, other)),
    ),
  });

// How a contract changed: what breaks a caller, which a major must say, and
// what only grows it, which a compile accepts and says.
export type ContractChanges = {
  readonly breaking: ReadonlyArray<string>;
  readonly growth: ReadonlyArray<string>;
};

// The message, when the condition holds.
const when = (holds: boolean, message: string): ReadonlyArray<string> =>
  Arr.filter([message], () => holds);

const merge = (all: ReadonlyArray<ContractChanges>): ContractChanges => ({
  breaking: all.flatMap((each) => each.breaking),
  growth: all.flatMap((each) => each.growth),
});

const gained = (was: ReadonlyArray<string>, now: ReadonlyArray<string>) =>
  now.filter((each) => !was.includes(each));

// A list that may only grow, or only shrink, without breaking a caller: what
// it gained is `onGain`'s kind of change and what it lost the other kind.
const listChanges = (
  was: ReadonlyArray<string>,
  now: ReadonlyArray<string>,
  growing: "gain" | "loss",
  said: { readonly gain: (name: string) => string; readonly loss: (name: string) => string },
): ContractChanges => {
  const gains = gained(was, now).map(said.gain);
  const losses = gained(now, was).map(said.loss);

  switch (growing) {
    case "gain":
      return { breaking: losses, growth: gains };
    case "loss":
      return { breaking: gains, growth: losses };
  }
};

const tableChanges = (
  was: { readonly [key: string]: ReadonlyArray<string> },
  now: { readonly [key: string]: ReadonlyArray<string> },
  growing: "gain" | "loss",
  said: (key: string) => {
    readonly gain: (name: string) => string;
    readonly loss: (name: string) => string;
  },
) =>
  merge(
    sorted([...Object.keys(was), ...Object.keys(now)]).map((key) =>
      listChanges(was[key] ?? [], now[key] ?? [], growing, said(key)),
    ),
  );

// An input a caller needn't wire grows a contract, and so does one it no
// longer must; one it must now wire, one gone or one retyped breaks it.
const inputChanges = (
  was: RecordedContract["inputs"],
  now: RecordedContract["inputs"],
): ContractChanges =>
  merge(
    sorted([...Object.keys(was), ...Object.keys(now)]).map((input) =>
      Option.match(
        Option.zipWith(Record.get(was, input), Record.get(now, input), (a, b) => [a, b]),
        {
          onNone: () =>
            Option.match(Record.get(was, input), {
              onNone: () =>
                Option.match(Option.filter(Record.get(now, input), isOptional), {
                  onNone: () => ({ breaking: [`input ${input} added`], growth: [] }),
                  onSome: () => ({ breaking: [], growth: [`optional input ${input} added`] }),
                }),
              onSome: () => ({ breaking: [`input ${input} removed`], growth: [] }),
            }),
          onSome: ([before, after]) => ({
            breaking: [
              ...when(!sameType(before.type, after.type), `input ${input}'s type changed`),
              ...when(isOptional(before) && !isOptional(after), `input ${input} is now required`),
            ],
            growth: [
              ...when(before.kind !== after.kind, `input ${input} is described differently`),
              ...when(!isOptional(before) && isOptional(after), `input ${input} is now optional`),
            ],
          }),
        },
      ),
    ),
  );

const outcomeChanges = (was: RecordedContract, now: RecordedContract): ContractChanges => {
  const before = Object.keys(was.outcomes);
  const after = Object.keys(now.outcomes);

  return {
    breaking: gained(after, before).map((outcome) => `outcome ${outcome} removed`),
    growth: [
      ...gained(before, after)
        .filter((outcome) => !now.mustRoute.includes(outcome))
        .map(
          (outcome) =>
            `outcome ${outcome} added, which falls through where a caller doesn't route it`,
        ),
      ...after
        .filter(
          (outcome) => before.includes(outcome) && was.outcomes[outcome] !== now.outcomes[outcome],
        )
        .map((outcome) => `outcome ${outcome} is described differently`),
    ],
  };
};

const flagChanges = (was: RecordedContract, now: RecordedContract): ContractChanges => ({
  breaking: [
    ...when(!was.waits && now.waits, "it now waits"),
    ...when(printJson(was.records) !== printJson(now.records), "the phases it records changed"),
    // A run that takes a park up after it claims again as it says.
    ...when(
      recordedClaims(was) !== recordedClaims(now),
      `what it claims changed, from ${recordedClaims(was)} to ${recordedClaims(now)}`,
    ),
    ...when(
      printJson(was.stepNames) !== printJson(now.stepNames),
      `its step names changed, from ${was.stepNames.join(", ")} to ${now.stepNames.join(", ")}`,
    ),
  ],
  growth: [
    ...when(was.waits && !now.waits, "it no longer waits"),
    ...when(was.about !== now.about, "it is described differently"),
  ],
});

// Every way `now` differs from `was`, as what breaks its callers and what
// only grows it.
export const contractChanges = (was: RecordedContract, now: RecordedContract): ContractChanges =>
  merge([
    inputChanges(was.inputs, now.inputs),
    outcomeChanges(was, now),
    listChanges(was.mustRoute, now.mustRoute, "loss", {
      gain: (outcome) => `outcome ${outcome} must now be routed`,
      loss: (outcome) => `outcome ${outcome} need no longer be routed`,
    }),
    listChanges(was.raises, now.raises, "loss", {
      gain: (error) => `it raises ${error}, which its callers must say the meaning of`,
      loss: (error) => `it no longer raises ${error}`,
    }),
    listChanges(was.before, now.before, "loss", {
      gain: (name) => `it must now come before ${name}`,
      loss: (name) => `it need no longer come before ${name}`,
    }),
    listChanges(was.needs, now.needs, "loss", {
      gain: (name) => `it now needs ${name} first`,
      loss: (name) => `it no longer needs ${name} first`,
    }),
    listChanges(was.opens, now.opens, "loss", {
      gain: (name) => `it now leaves ${name} to do`,
      loss: (name) => `it no longer leaves ${name} to do`,
    }),
    tableChanges(was.opensOn, now.opensOn, "loss", (outcome) => ({
      gain: (name) => `it now leaves ${name} to do on ${outcome}`,
      loss: (name) => `it no longer leaves ${name} to do on ${outcome}`,
    })),
    listChanges(was.closes, now.closes, "gain", {
      gain: (name) => `it now does ${name}`,
      loss: (name) => `it no longer does ${name}`,
    }),
    tableChanges(was.closesOn, now.closesOn, "gain", (outcome) => ({
      gain: (name) => `it now does ${name} on ${outcome}`,
      loss: (name) => `it no longer does ${name} on ${outcome}`,
    })),
    listChanges(was.suits, now.suits, "gain", {
      gain: (subject) => `it now suits ${subject}`,
      loss: (subject) => `it no longer suits ${subject}`,
    }),
    flagChanges(was, now),
  ]);
