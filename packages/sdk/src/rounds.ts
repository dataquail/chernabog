// A limit on a repeat's rounds (ADR 25, decision 12). A repeat must be
// bounded: every way through a round to `next` passes a round limit, an atom
// whose round is wired to the repeat's. rounds.within is the one any loop
// can use; ci.withinRounds is CI's, which names the checks still failing.

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { defineAtom } from "./block.ts";

// A repeat went round as many times as its limit allows.
export class RoundsSpent extends Schema.TaggedError<
  RoundsSpent,
  { readonly brand: "RoundsSpent" }
>()("RoundsSpent", { most: Schema.Finite }) {
  override get message() {
    return `went round ${this.most} times without finishing, the most its flow allows`;
  }
}

// Fails with RoundsSpent once `round` passes `most`.
export const within = (round: number, most: number) =>
  Effect.gen(function* () {
    if (round > most) {
      return yield* new RoundsSpent({ most });
    }
  });

export const roundsBlocks = {
  "rounds.within": defineAtom({
    name: "rounds.within",
    about:
      "Fails with RoundsSpent once the round passes `most`. With round wired to its repeat's on every way to next, it bounds the repeat.",
    inputKinds: {
      round: "the round of the loop",
      most: "the most rounds the loop may go: a number under with, or an earlier step's output under in",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    stepNames: [],
    either: ["most"],
    boundsRounds: "round",
    inputs: { round: "required", most: "required" },
    run: (input: { readonly round: number; readonly most: number }) =>
      within(input.round, input.most),
    raises: ["RoundsSpent"],
    contributes: {},
    outcomes: {},
    mustRoute: [],
  }),
};
