// Generated from the molecule @chernabog/recipes/change.check@0; change the molecule, not this file.
import { Blocks, Molecules } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const { catalogue } = Blocks;

// Its nodes are the call's own, each under the node the organism ran it at.
const PlanNodes = { at: Molecules.at, branched: Molecules.branched };

type In<B extends keyof typeof catalogue> = Parameters<(typeof catalogue)[B]["run"]>[0];

const run = (input: { readonly "worktree": In<"gate.local">["worktree"] & In<"branch.push">["worktree"]; readonly "branch": In<"branch.push">["branch"]; readonly "base": In<"branch.push">["base"]; readonly "committed": In<"branch.push">["committed"]; readonly "session"?: In<"gate.local">["session"] & In<"branch.push">["session"]; readonly "scope"?: In<"gate.local">["scope"] & In<"branch.push">["scope"]; readonly "pr"?: In<"gate.local">["pr"] }) =>
  Effect.gen(function* () {
    // steps[0]
    const gate = yield* Blocks.raisedIn("gate.local", catalogue["gate.local"].run({ "worktree": input.worktree, "session": input.session, "scope": input.scope, "pr": input.pr })).pipe(PlanNodes.at("gate", Option.none()));
    // steps[1]
    const push = yield* Blocks.raisedIn("branch.push", catalogue["branch.push"].run({ "worktree": input.worktree, "branch": input.branch, "base": input.base, "committed": input.committed, "session": input.session, "scope": input.scope })).pipe(PlanNodes.at("push", Option.none()));
    // steps[2]
    return { "$outcome": "pushed" as const, "pushed": push.pushed };
  });

type Out = Effect.Success<ReturnType<typeof run>>;

// Each outcome's reader: the value its return bound, or none.
export default Molecules.define("@chernabog/recipes/change.check@0", run, {
  "pushed": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "pushed" }> => each.$outcome === "pushed"),
});
