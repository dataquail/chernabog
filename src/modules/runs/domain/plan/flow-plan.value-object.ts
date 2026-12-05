import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

// A flow's plan: the tree of the flow document it was compiled from, as data,
// which a run is drawn on. The SDK's compiler builds it (Compose.plan) and
// the generated flow file carries it; a flow written in TypeScript has none.
//
// Each node has its step's id, or for a step with none (an end, a next, an
// if) its path in the document, which it also carries
// (`steps[2].on.approve.steps[0]`), and says what it is: the block or stage
// a step runs and its wiring, and what a block does, with its outcome
// branches by outcome; how an end ends; a repeat's state and body, and the
// route of each exit it routes; what a next carries to the next round, and
// what an exit leaves its repeat by and with;
// a forEach's items, what it names each, its scope and its lane's steps; an
// if's condition, over the step it runs; what a first chooses between; and
// which outcome a molecule's `return` comes back to its caller with.
//
// A step that uses a molecule is a `use` of the molecule's name, and the
// plan carries each molecule under `molecules`, by that name, with its steps.

type Wiring = { readonly [input: string]: Schema.Json };

export type PlanBranch = {
  readonly outcome: string;
  readonly as?: string;
  readonly steps: ReadonlyArray<PlanNode>;
};

type Branched = {
  readonly in: Wiring;
  readonly with: Wiring;
  readonly branches: ReadonlyArray<PlanBranch>;
};

// What each error the step can raise means for the flow; absent from a plan
// compiled before plans carried it.
type Failing = { readonly failure?: Wiring };

type NodeOf<Kind extends string, Fields> = {
  readonly id: string;
  readonly path: string;
  readonly kind: Kind;
} & Fields;

export type PlanNode =
  | NodeOf<"use", { readonly block: string; readonly about?: string } & Branched & Failing>
  | NodeOf<"stage", { readonly stage: string } & Branched & Failing>
  | NodeOf<"end", { readonly end: "done"; readonly summary?: string }>
  | NodeOf<"end", { readonly end: "needs-human"; readonly reason: string }>
  | NodeOf<
      "repeat",
      {
        readonly state: Wiring;
        readonly steps: ReadonlyArray<PlanNode>;
        // Absent from a plan compiled before repeats had exits.
        readonly branches?: ReadonlyArray<PlanBranch>;
      }
    >
  | NodeOf<"next", { readonly next: Wiring }>
  | NodeOf<"exit", { readonly exit: string; readonly with: Wiring }>
  | NodeOf<
      "forEach",
      {
        readonly forEach: string;
        readonly as: string;
        readonly scope: string;
        readonly atOnce: string;
        readonly steps: ReadonlyArray<PlanNode>;
      }
    >
  | NodeOf<"if", { readonly condition: string; readonly steps: ReadonlyArray<PlanNode> }>
  | NodeOf<"first", { readonly first: ReadonlyArray<string> }>
  | NodeOf<"return", { readonly return: string; readonly with: Wiring }>
  // An organism's park: the phase it records, what it waits for, how long,
  // what it carries, the node a run that takes it up starts at, whether that
  // run takes its item's claim again first, and what a run past within does.
  | NodeOf<
      "park",
      {
        readonly park: string;
        readonly until: string;
        readonly within: string;
        readonly carry: ReadonlyArray<string>;
        readonly resume: string;
        readonly claimsAgain: boolean;
        readonly expired: ReadonlyArray<PlanNode>;
      }
    >;

const Wiring = Schema.Record(Schema.String, Schema.Json);

const Nodes = Schema.Array(Schema.suspend((): Schema.Codec<PlanNode> => PlanNode));

const PlanBranch = Schema.Struct({
  outcome: Schema.String,
  as: Schema.optionalKey(Schema.String),
  steps: Nodes,
});

const node = <Kind extends string>(kind: Kind) => ({
  id: Schema.String,
  path: Schema.String,
  kind: Schema.Literal(kind),
});

const branched = { in: Wiring, with: Wiring, branches: Schema.Array(PlanBranch) };

export const PlanNode: Schema.Codec<PlanNode> = Schema.Union([
  Schema.Struct({
    ...node("use"),
    block: Schema.String,
    // What the block does, for a person reading the plan; absent from a plan
    // compiled before plans carried it.
    about: Schema.optionalKey(Schema.String),
    ...branched,
    failure: Schema.optionalKey(Wiring),
  }),
  Schema.Struct({
    ...node("stage"),
    stage: Schema.String,
    ...branched,
    failure: Schema.optionalKey(Wiring),
  }),
  Schema.Struct({
    ...node("end"),
    end: Schema.Literal("done"),
    summary: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ ...node("end"), end: Schema.Literal("needs-human"), reason: Schema.String }),
  Schema.Struct({
    ...node("repeat"),
    state: Wiring,
    steps: Nodes,
    branches: Schema.optionalKey(Schema.Array(PlanBranch)),
  }),
  Schema.Struct({ ...node("next"), next: Wiring }),
  Schema.Struct({ ...node("exit"), exit: Schema.String, with: Wiring }),
  Schema.Struct({
    ...node("forEach"),
    forEach: Schema.String,
    as: Schema.String,
    scope: Schema.String,
    atOnce: Schema.String,
    steps: Nodes,
  }),
  Schema.Struct({ ...node("if"), condition: Schema.String, steps: Nodes }),
  Schema.Struct({ ...node("first"), first: Schema.Array(Schema.String) }),
  Schema.Struct({ ...node("return"), return: Schema.String, with: Wiring }),
  Schema.Struct({
    ...node("park"),
    park: Schema.String,
    until: Schema.String,
    within: Schema.String,
    carry: Schema.Array(Schema.String),
    resume: Schema.String,
    claimsAgain: Schema.Boolean,
    expired: Nodes,
  }),
]);

// A molecule as a plan records it (ADR 25, decision 7): the version it
// resolved to ("local" for the repo's own), the hashes of its contract and
// its body, and its steps.
export const MoleculePlan = Schema.Struct({
  version: Schema.String,
  contract: Schema.String,
  body: Schema.String,
  steps: Nodes,
});

export type MoleculePlan = typeof MoleculePlan.Type;

// A flow's plan, and the hash of its content, which two compiles of one
// document share, so runs of the same plan can share one copy of it.
export class FlowPlan extends Schema.Class<FlowPlan, { readonly brand: "FlowPlan" }>("FlowPlan")({
  flow: Schema.String,
  subject: Schema.String,
  hash: Schema.String,
  steps: Nodes,
  // Each molecule the plan's steps reach, by the name a flow uses it by
  // (`acme-ci/change.publish@2`); absent when it uses none.
  molecules: Schema.optionalKey(Schema.Record(Schema.String, MoleculePlan)),
}) {}

// The molecules of a plan, by name.
export type PlanMolecules = { readonly [name: string]: MoleculePlan };

// A node, and the nodes it holds, with `call/` before each id, as a run
// records the steps of a molecule it ran at the node `call`.
const under = (call: string, step: PlanNode): PlanNode => {
  const id = `${call}/${step.id}`;

  switch (step.kind) {
    case "use":
    case "stage":
      return {
        ...step,
        id,
        branches: step.branches.map((branch) => ({
          ...branch,
          steps: branch.steps.map((each) => under(call, each)),
        })),
      };
    case "repeat":
      return {
        ...step,
        id,
        steps: step.steps.map((each) => under(call, each)),
        ...Option.match(Option.fromUndefinedOr(step.branches), {
          onNone: () => ({}),
          onSome: (branches) => ({
            branches: branches.map((branch) => ({
              ...branch,
              steps: branch.steps.map((each) => under(call, each)),
            })),
          }),
        }),
      };
    case "forEach":
    case "if":
      return { ...step, id, steps: step.steps.map((each) => under(call, each)) };
    case "park":
      return { ...step, id, expired: step.expired.map((each) => under(call, each)) };
    case "end":
    case "next":
    case "exit":
    case "first":
    case "return":
      return { ...step, id };
  }
};

// The steps of the molecule a node runs, under the node's id, as the run
// records them (`attempt/worktree`); none for a node that runs no molecule.
// A molecule's own call to another is expanded the same way, from its id.
const stepsCalled = (molecules: PlanMolecules, step: PlanNode) =>
  Option.flatMap(
    Option.liftPredicate(step, (each) => each.kind === "use"),
    (call) =>
      Option.map(Record.get(molecules, call.block), (molecule) =>
        molecule.steps.map((each) => under(call.id, each)),
      ),
  );

export const FlowPlans = { stepsCalled } as const;

// A plan by its hash, if a run started with it.
export class FoundPlan extends Schema.Class<FoundPlan, { readonly brand: "FoundPlan" }>(
  "FoundPlan",
)({
  plan: Schema.Option(FlowPlan),
}) {}
