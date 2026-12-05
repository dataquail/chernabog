// A flow's plan as the canvas draws it (plan-canvas.tsx), worked out by walking
// its tree: a document is nested sequences and forks, so it needs no general
// graph layout. The boxes lay themselves out as the tree nests; this says
// which arrows join them.
//
// - A sequence is a chain: an arrow from each step to the next.
// - A block's outcome branches fork from it: an arrow to a label of each
//   outcome, and on from the label to the branch. A branch that doesn't end
//   rejoins the chain at the step after the fork, as the block itself does.
// - An end is terminal: no arrow leaves it, nor from a molecule's return.
// - A step that uses a molecule, opened, is a frame of the molecule's steps,
//   chained inside, before the fork of its outcomes; closed, it is one box.
// - A repeat, an if and a forEach are frames, one box in their chain, with
//   their steps chained inside. A repeat loops back to its start, from the
//   frame and from each `next` in it. The exits it routes fork from its frame
//   as a block's outcomes do; an `exit` inside is terminal, as an end is.
//
// It also finds a node by its id, gives a run's node states (RunOnPlan) by
// node id, and says where each input of a block or a stage comes from.

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  FlowPlans,
  type NodeOnPlan,
  type NodeState,
  type PlanMolecules,
  type PlanNode,
  type RunOnPlan,
} from "#daemon/protocol";

export type PlanEdge = {
  readonly from: string;
  readonly to: string;
  // On along a chain, out of a block to one of its outcomes, back to the
  // start of a repeat, from a park to where a run that takes it up starts,
  // or to what a run past its within does.
  readonly kind: "next" | "branch" | "loop" | "park" | "expired";
};

// Each node's state in a run, by its id.
export type NodeStates = ReadonlyMap<string, NodeState>;

// The id of a block's outcome label, which the arrows to its branch pass through.
export const outcomeNode = (node: string, outcome: string) => `${node}:${outcome}`;

// The exits a repeat's rounds take: in their branches and an if's steps, and
// in the routes of a repeat inside, but not in its own rounds or in lanes.
const exitsIn = (steps: ReadonlyArray<PlanNode>): ReadonlyArray<string> =>
  steps.flatMap((step): ReadonlyArray<string> => {
    switch (step.kind) {
      case "exit":
        return [step.exit];
      case "use":
      case "stage":
        return step.branches.flatMap((branch) => exitsIn(branch.steps));
      case "repeat":
        return (step.branches ?? []).flatMap((branch) => exitsIn(branch.steps));
      case "if":
        return exitsIn(step.steps);
      default:
        return [];
    }
  });

// Whether a repeat goes on to the step after it from its frame: by an exit
// none of its routes takes. Each route goes on by its own steps.
export const leavesUnrouted = (repeat: PlanNode): boolean =>
  repeat.kind === "repeat" &&
  exitsIn(repeat.steps).some(
    (exit) => !(repeat.branches ?? []).some((branch) => branch.outcome === exit),
  );

// A chain of steps: the arrows within it, and the nodes an arrow leaves it
// from for whatever comes after it, none when it ends.
type Chain = { readonly edges: ReadonlyArray<PlanEdge>; readonly exits: ReadonlyArray<string> };

const EMPTY: Chain = { edges: [], exits: [] };

// The repeat a `next` goes back to the start of, if the node is in one.
type Loop = Option.Option<string>;

const loopBack = (from: string, loop: Loop): ReadonlyArray<PlanEdge> =>
  Option.toArray(Option.map(loop, (to): PlanEdge => ({ from, to, kind: "loop" })));

type WalkChain = (steps: ReadonlyArray<PlanNode>, loop: Loop) => Chain;

// The steps a canvas draws inside a node that uses a molecule: the
// molecule's, under the node's id, when the node is open; none when it's
// closed, or uses no molecule.
export type Opened = (node: PlanNode) => ReadonlyArray<PlanNode>;

export const NONE_OPEN: Opened = () => [];

// The molecules of a plan, the calls in `open` drawn open.
export const openedIn =
  (molecules: PlanMolecules, open: ReadonlySet<string>): Opened =>
  (node) =>
    Option.getOrElse(
      Option.filter(FlowPlans.stepsCalled(molecules, node), () => open.has(node.id)),
      () => [],
    );

// A branch forked from a node: an arrow to its label, on to its steps, and
// out of them.
const forked = (
  walkChain: WalkChain,
  from: string,
  branch: { readonly outcome: string; readonly steps: ReadonlyArray<PlanNode> },
  loop: Loop,
): Chain => {
  const label = outcomeNode(from, branch.outcome);
  const inner = walkChain(branch.steps, loop);

  return {
    edges: [
      { from, to: label, kind: "branch" },
      ...Option.toArray(
        Option.map(Arr.head(branch.steps), (first): PlanEdge => ({
          from: label,
          to: first.id,
          kind: "next",
        })),
      ),
      ...inner.edges,
    ],
    // A branch with no steps of its own is the outcome the steps after the
    // node read: the way on is from it.
    exits: Option.getOrElse(
      Option.liftPredicate(inner.exits, () => branch.steps.length > 0),
      () => [label],
    ),
  };
};

// One node: the arrows within it, and those it leaves from for the step after.
const walkNode = (walkChain: WalkChain, node: PlanNode, loop: Loop, opened: Opened): Chain => {
  switch (node.kind) {
    case "use":
    case "stage": {
      // An open molecule's steps chain inside it, and no repeat goes on
      // through them: a molecule loops in none.
      const inside = walkChain(opened(node), Option.none()).edges;

      const branches = node.branches.map((branch) => forked(walkChain, node.id, branch, loop));

      // Once that outcome is drawn, the node goes on only by its outcomes.
      const goesOn = Arr.filter([node.id], () =>
        node.branches.every((branch) => branch.steps.length > 0),
      );

      return {
        edges: [...inside, ...branches.flatMap((branch) => branch.edges)],
        exits: [...goesOn, ...branches.flatMap((branch) => branch.exits)],
      };
    }

    case "end":
    case "exit":
    case "return":
      return EMPTY;
    // A park ends the run: a run that takes it up starts at its resume node,
    // and one past its within runs its expired steps.
    case "park":
      return {
        edges: [
          { from: node.id, to: node.resume, kind: "park" },
          ...Option.toArray(
            Option.map(Arr.head(node.expired), (first): PlanEdge => ({
              from: node.id,
              to: first.id,
              kind: "expired",
            })),
          ),
          ...walkChain(node.expired, Option.none()).edges,
        ],
        exits: [],
      };
    case "next":
      return { edges: loopBack(node.id, loop), exits: [] };
    case "first":
      return { edges: [], exits: [node.id] };
    case "if":
      return { edges: walkChain(node.steps, loop).edges, exits: [node.id] };
    case "forEach":
      return { edges: walkChain(node.steps, Option.none()).edges, exits: [node.id] };
    case "repeat": {
      const routes = (node.branches ?? []).map((branch) =>
        forked(walkChain, node.id, branch, loop),
      );

      return {
        edges: [
          ...walkChain(node.steps, Option.some(node.id)).edges,
          { from: node.id, to: node.id, kind: "loop" },
          ...routes.flatMap((route) => route.edges),
        ],
        exits: [
          ...Arr.filter([node.id], () => leavesUnrouted(node)),
          ...routes.flatMap((route) => route.exits),
        ],
      };
    }
  }
};

const chainWith =
  (opened: Opened): WalkChain =>
  (steps, loop) => {
    const walkChain = chainWith(opened);

    return Arr.reduce(steps, EMPTY, (sofar, node) => {
      const walked = walkNode(walkChain, node, loop, opened);
      const into = sofar.exits.map((from): PlanEdge => ({ from, to: node.id, kind: "next" }));

      return { edges: [...sofar.edges, ...into, ...walked.edges], exits: walked.exits };
    });
  };

// Every arrow of a plan, inside the molecules' calls it opens.
export const planEdges = (
  steps: ReadonlyArray<PlanNode>,
  opened: Opened = NONE_OPEN,
): ReadonlyArray<PlanEdge> => chainWith(opened)(steps, Option.none()).edges;

// The nodes a node holds: a block's branches' steps, a frame's steps, and the
// steps of the molecule a step uses.
export const childrenOf = (
  node: PlanNode,
  molecules: PlanMolecules = {},
): ReadonlyArray<PlanNode> => {
  switch (node.kind) {
    case "use":
    case "stage":
      return [
        ...Option.getOrElse(FlowPlans.stepsCalled(molecules, node), () => []),
        ...node.branches.flatMap((branch) => branch.steps),
      ];
    case "repeat":
      return [...node.steps, ...(node.branches ?? []).flatMap((branch) => branch.steps)];
    case "forEach":
    case "if":
      return node.steps;
    case "park":
      return node.expired;
    case "end":
    case "next":
    case "exit":
    case "first":
    case "return":
      return [];
  }
};

const everyNode = (
  steps: ReadonlyArray<PlanNode>,
  molecules: PlanMolecules,
): ReadonlyArray<PlanNode> =>
  steps.flatMap((node) => [node, ...everyNode(childrenOf(node, molecules), molecules)]);

// A node of the plan, by its id, a molecule's step under its call included.
export const nodeById = (
  steps: ReadonlyArray<PlanNode>,
  id: string,
  molecules: PlanMolecules = {},
): Option.Option<PlanNode> => Arr.findFirst(everyNode(steps, molecules), (node) => node.id === id);

// A node on the run and what it holds: its branches' steps, and what a view
// draws inside it (an if's steps, a repeat's latest round, a forEach's body).
const onPlanNodes = (nodes: ReadonlyArray<NodeOnPlan>): ReadonlyArray<NodeOnPlan> =>
  nodes.flatMap((node) => [
    node,
    ...onPlanNodes(node.branches.flatMap((branch) => branch.steps)),
    ...onPlanNodes(node.body),
  ]);

// A run's node states, as the runs module puts its history on its plan, by
// node id: a repeat's nodes as its latest round has them.
export const nodeStates = (run: RunOnPlan): NodeStates =>
  new Map(onPlanNodes(run.steps).map((node) => [node.node.id, node.state]));

// An input of a block or a stage: its name, whether a wire (`in`) or a
// value (`with`) gives it, and that wire or value.
export type PlanInput = {
  readonly name: string;
  readonly under: "in" | "with";
  readonly from: string;
};

type Wiring = { readonly [input: string]: Schema.Json };

const JsonText = Schema.fromJsonString(Schema.Json);

// A wire or a value as the document wrote it: a string as it is, anything
// else as JSON.
const shown = (value: Schema.Json): string =>
  Option.getOrElse(Schema.decodeUnknownOption(Schema.String)(value), () =>
    Schema.encodeSync(JsonText)(value),
  );

const inputsUnder = (wiring: Wiring, under: PlanInput["under"]): ReadonlyArray<PlanInput> =>
  Object.entries(wiring).map(([name, value]) => ({ name, under, from: shown(value) }));

// Where each input of a block or a stage comes from, and each value a
// molecule's return comes back with; none for another node.
export const inputsOf = (node: PlanNode): ReadonlyArray<PlanInput> => {
  if (node.kind === "use" || node.kind === "stage") {
    return [...inputsUnder(node.in, "in"), ...inputsUnder(node.with, "with")];
  }

  if (node.kind === "return") {
    return inputsUnder(node.with, "in");
  }

  return [];
};
