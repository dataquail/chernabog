// Generated from the molecule @chernabog/recipes/change.publish@0; change the molecule, not this file.
import { Blocks, Molecules } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import molecule_$40chernabog$2frecipes$2fchange$2echeck$400 from "./@chernabog+recipes+change.check@0.ts";

const { catalogue: atoms } = Blocks;

// Its nodes are the call's own, each under the node the organism ran it at.
const PlanNodes = { at: Molecules.at, branched: Molecules.branched };
const catalogue = { ...atoms, "@chernabog/recipes/change.check@0": molecule_$40chernabog$2frecipes$2fchange$2echeck$400 };

type In<B extends keyof typeof catalogue> = Parameters<(typeof catalogue)[B]["run"]>[0];

const run = (input: { readonly "issue": In<"pr.open">["issue"]; readonly "worktree": In<"@chernabog/recipes/change.check@0">["worktree"]; readonly "branch": In<"@chernabog/recipes/change.check@0">["branch"]; readonly "base": In<"@chernabog/recipes/change.check@0">["base"] & In<"pr.open">["base"]; readonly "committed": In<"@chernabog/recipes/change.check@0">["committed"]; readonly "outcome": In<"pr.open">["outcome"]; readonly "queued": In<"pr.open">["queued"] }) =>
  Effect.gen(function* () {
    // steps[0]
    const check = yield* Blocks.raisedIn("@chernabog/recipes/change.check@0", catalogue["@chernabog/recipes/change.check@0"].run({ "worktree": input.worktree, "branch": input.branch, "base": input.base, "committed": input.committed })).pipe(PlanNodes.at("check", Option.none()));
    if (check.$outcome !== "pushed") {
      return yield* Effect.die("unreachable: check left pushed");
    }
    yield* PlanNodes.branched("check", Option.none(), "pushed");
    // steps[1]
    const opened = yield* Blocks.raisedIn("pr.open", catalogue["pr.open"].run({ "issue": input.issue, "outcome": input.outcome, "queued": input.queued, "base": input.base, "pushed": check.pushed })).pipe(PlanNodes.at("opened", Option.none()));
    // steps[2]
    return { "$outcome": "opened" as const, "pr": opened };
  });

type Out = Effect.Success<ReturnType<typeof run>>;

// Each outcome's reader: the value its return bound, or none.
export default Molecules.define("@chernabog/recipes/change.publish@0", run, {
  "opened": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "opened" }> => each.$outcome === "opened"),
});
