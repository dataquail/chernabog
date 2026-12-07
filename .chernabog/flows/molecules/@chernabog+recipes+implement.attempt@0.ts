// Generated from the molecule @chernabog/recipes/implement.attempt@0; change the molecule, not this file.
import { Blocks, Molecules } from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import molecule_$40chernabog$2frecipes$2fchange$2epublish$400 from "./@chernabog+recipes+change.publish@0.ts";

const { catalogue: atoms } = Blocks;

// Its nodes are the call's own, each under the node the organism ran it at.
const PlanNodes = { at: Molecules.at, branched: Molecules.branched };
const catalogue = { ...atoms, "@chernabog/recipes/change.publish@0": molecule_$40chernabog$2frecipes$2fchange$2epublish$400 };

type In<B extends keyof typeof catalogue> = Parameters<(typeof catalogue)[B]["run"]>[0];

const run = (input: { readonly "issue": In<"agent.implement">["issue"] & In<"@chernabog/recipes/change.publish@0">["issue"]; readonly "queued": In<"@chernabog/recipes/change.publish@0">["queued"]; readonly "branch": In<"worktree.prepare">["branch"] & In<"@chernabog/recipes/change.publish@0">["branch"]; readonly "base": In<"worktree.prepare">["base"] & In<"agent.implement">["base"] & In<"@chernabog/recipes/change.publish@0">["base"] }) =>
  Effect.gen(function* () {
    // steps[0]
    const worktree = yield* Blocks.raisedIn("worktree.prepare", catalogue["worktree.prepare"].run({ "branch": input.branch, "base": input.base })).pipe(PlanNodes.at("worktree", Option.none()));
    // steps[1]
    const agent = yield* Blocks.raisedIn("agent.implement", catalogue["agent.implement"].run({ "issue": input.issue, "worktree": worktree, "base": input.base })).pipe(PlanNodes.at("agent", Option.none()));
    const agent_needs_clarification = catalogue["agent.implement"].outcomes["needs-clarification"](agent);
    if (Option.isSome(agent_needs_clarification)) {
      yield* PlanNodes.branched("agent", Option.none(), "needs-clarification");
      const asked = agent_needs_clarification.value;
      // steps[1].on.needs-clarification.steps[0]
      return { "$outcome": "questions" as const, "outcome": asked };
    }
    // steps[2]
    const published = yield* Blocks.raisedIn("@chernabog/recipes/change.publish@0", catalogue["@chernabog/recipes/change.publish@0"].run({ "issue": input.issue, "worktree": worktree, "branch": input.branch, "base": input.base, "committed": agent.committed, "outcome": agent.outcome, "queued": input.queued })).pipe(PlanNodes.at("published", Option.none()));
    if (published.$outcome !== "opened") {
      return yield* Effect.die("unreachable: published left opened");
    }
    yield* PlanNodes.branched("published", Option.none(), "opened");
    // steps[3]
    return { "$outcome": "opened" as const, "pr": published.pr, "worktree": worktree, "outcome": agent.outcome };
  });

type Out = Effect.Success<ReturnType<typeof run>>;

// Each outcome's reader: the value its return bound, or none.
export default Molecules.define("@chernabog/recipes/implement.attempt@0", run, {
  "questions": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "questions" }> => each.$outcome === "questions"),
  "opened": (output: Out) => Option.liftPredicate(output, (each): each is Extract<Out, { readonly $outcome: "opened" }> => each.$outcome === "opened"),
});
