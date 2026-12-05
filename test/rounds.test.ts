// A repeat's round limit (ADR 25, decision 12): rounds.within lets a round
// up to its limit go on, and fails the one past it, typed, for its organism
// to say what that means.

import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import { roundsBlocks, RoundsSpent } from "../packages/sdk/src/rounds.ts";
import { effect } from "./effect-test.ts";

const limit = roundsBlocks["rounds.within"];

describe("rounds.within", () => {
  effect("lets every round up to the limit go on", () =>
    Effect.gen(function* () {
      for (const round of [1, 2, 3]) {
        expect(Exit.isSuccess(yield* Effect.exit(limit.run({ round, most: 3 })))).toBe(true);
      }
    }),
  );

  effect("fails the round past it with RoundsSpent, saying the limit", () =>
    Effect.gen(function* () {
      const spent = yield* Effect.flip(limit.run({ round: 4, most: 3 }));

      expect(spent).toBeInstanceOf(RoundsSpent);
      expect(spent.message).toBe("went round 3 times without finishing, the most its flow allows");
    }),
  );

  effect("bounds a repeat by the round it is given", () =>
    Effect.sync(() => {
      expect(Option.contains(limit.boundsRounds, "round")).toBe(true);
      expect(limit.raises).toEqual(["RoundsSpent"]);
    }),
  );
});
