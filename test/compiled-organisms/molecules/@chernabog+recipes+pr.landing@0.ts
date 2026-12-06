// Generated from the molecule @chernabog/recipes/pr.landing@0; change the molecule, not this file.
import { Blocks, Molecules } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { catalogue } = Blocks;

// Its nodes are the call's own, each under the node the organism ran it at.
const PlanNodes = { at: Molecules.at, branched: Molecules.branched };

type In<B extends keyof typeof catalogue> = Parameters<(typeof catalogue)[B]["run"]>[0];

const run = (input: { readonly "pr": In<"pr.ships">["pr"] & In<"pr.waitingOnLayer">["pr"] & In<"pr.baseRed">["pr"] & In<"pr.merge">["pr"] }) =>
  Effect.gen(function* () {
    // steps[0]
    const ships = yield* Blocks.raisedIn("pr.ships", catalogue["pr.ships"].run({ "pr": input.pr })).pipe(PlanNodes.at("ships", Option.none()));
    const ships_unshipped = catalogue["pr.ships"].outcomes["unshipped"](ships);
    if (Option.isSome(ships_unshipped)) {
      yield* PlanNodes.branched("ships", Option.none(), "unshipped");
      const person = ships_unshipped.value;
      // steps[0].on.unshipped.steps[0]
      return { "$outcome": "unshipped" as const, "summary": person.summary };
    }
    // steps[1]
    const layer = yield* Blocks.raisedIn("pr.waitingOnLayer", catalogue["pr.waitingOnLayer"].run({ "pr": input.pr })).pipe(PlanNodes.at("layer", Option.none()));
    const layer_stacked = catalogue["pr.waitingOnLayer"].outcomes["stacked"](layer);
    if (Option.isSome(layer_stacked)) {
      yield* PlanNodes.branched("layer", Option.none(), "stacked");
      const below = layer_stacked.value;
      // steps[1].on.stacked.steps[0]
      return { "$outcome": "stacked" as const, "summary": below.summary };
    }
    // steps[2]
    const base = yield* Blocks.raisedIn("pr.baseRed", catalogue["pr.baseRed"].run({ "pr": input.pr })).pipe(PlanNodes.at("base", Option.none()));
    const base_red = catalogue["pr.baseRed"].outcomes["red"](base);
    if (Option.isSome(base_red)) {
      yield* PlanNodes.branched("base", Option.none(), "red");
      const red = base_red.value;
      // steps[2].on.red.steps[0]
      return { "$outcome": "held" as const, "base": red.base };
    }
    // steps[3]
    const merge = yield* Blocks.raisedIn("pr.merge", catalogue["pr.merge"].run({ "pr": input.pr, "method": "squash" })).pipe(PlanNodes.at("merge", Option.none()));
    const merge_held = catalogue["pr.merge"].outcomes["held"](merge);
    if (Option.isSome(merge_held)) {
      yield* PlanNodes.branched("merge", Option.none(), "held");
      const turned = merge_held.value;
      // steps[3].on.held.steps[0]
      return { "$outcome": "held" as const, "base": turned.base };
    }
    const merge_conflicts = catalogue["pr.merge"].outcomes["conflicts"](merge);
    if (Option.isSome(merge_conflicts)) {
      yield* PlanNodes.branched("merge", Option.none(), "conflicts");
      const conflicting = merge_conflicts.value;
      // steps[3].on.conflicts.steps[0]
      return { "$outcome": "conflicts" as const, "summary": conflicting.summary };
    }
    const merge_pending = catalogue["pr.merge"].outcomes["pending"](merge);
    if (Option.isSome(merge_pending)) {
      yield* PlanNodes.branched("merge", Option.none(), "pending");
      const running = merge_pending.value;
      // steps[3].on.pending.steps[0]
      return { "$outcome": "pending" as const, "summary": running.summary };
    }
    // steps[4]
    return { "$outcome": "merged" as const, "summary": merge.summary };
  });

type Out = Effect.Success<ReturnType<typeof run>>;

// Each outcome's reader: the value its return bound, or none.
export default Molecules.define("@chernabog/recipes/pr.landing@0", run, {
  "unshipped": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "unshipped" }> => each.$outcome === "unshipped"),
  "stacked": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "stacked" }> => each.$outcome === "stacked"),
  "held": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "held" }> => each.$outcome === "held"),
  "pending": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "pending" }> => each.$outcome === "pending"),
  "conflicts": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "conflicts" }> => each.$outcome === "conflicts"),
  "merged": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "merged" }> => each.$outcome === "merged"),
});
