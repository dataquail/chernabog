// A flow's chart, drawn from its plan alone,
// with each molecule it uses expanded in place. A node's id is the one a run
// records it by (PlanNodes, Molecules.at): `attempt/published/gate` is the
// gate inside change.publish inside the organism's `attempt` step, so where
// a run went is a set of nodes on this chart.

import * as Option from "effect/Option";
import * as Record from "effect/Record";

import { blockNamed, type FlowPlan, type PlanNode } from "./compose.ts";

// Where a sequence goes when it runs out, and where a `next` goes back to.
type Exit = { readonly next: string; readonly loop: Option.Option<string> };

type Drawing = {
  readonly lines: Array<string>;
  // The run-recorded id of each node drawn, for mapping a run onto the chart.
  readonly nodes: Set<string>;
  readonly molecules: { readonly [name: string]: ReadonlyArray<PlanNode> };
  readonly failures: boolean;
};

type CallNode = Extract<PlanNode, { readonly kind: "use" | "stage" }>;

// How a sequence of nodes is drawn, passed down so each kind can draw its own.
type DrawSteps = (
  drawing: Drawing,
  nodes: ReadonlyArray<PlanNode>,
  prefix: string,
  exit: Exit,
) => string;

const idOf = (path: string) => path.replaceAll(/\W/g, "_");

const label = (text: string) => `"${text.replaceAll('"', "'")}"`;

const PERSON = "to_a_person";

// Whether every way past a block is one of its routed outcomes, so nothing
// falls through to the next step.
const allRouted = (block: string, routed: ReadonlyArray<string>) =>
  Option.exists(
    blockNamed(block),
    (found) =>
      found.exhaustive && Object.keys(found.outcomes).every((outcome) => routed.includes(outcome)),
  );

// Whether what the flow says of the step's errors sends one to a person. A
// plan from before organisms said failures has none.
const sendsToPerson = (node: CallNode) =>
  Object.values(node.failure ?? {}).some((disposition) => disposition === "person");

// Each return in a molecule's body, with the outcome it returns.
const returnsIn = (
  nodes: ReadonlyArray<PlanNode>,
  prefix: string,
): ReadonlyArray<readonly [string, string]> =>
  nodes.flatMap((node): ReadonlyArray<readonly [string, string]> => {
    if (node.kind === "return") {
      return [[`${prefix}${node.id}`, node.return]];
    }

    if (node.kind === "use" || node.kind === "stage") {
      return node.branches.flatMap((branch) => returnsIn(branch.steps, prefix));
    }

    if (node.kind === "if") {
      return returnsIn(node.steps, prefix);
    }

    return [];
  });

const blockOf = (node: CallNode): Option.Option<string> => {
  if (node.kind === "use") {
    return Option.some(node.block);
  }

  return Option.none();
};

// A molecule: its body in place, under a box, each return going where its
// caller routes that outcome, or on.
const drawMolecule = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  call: { readonly path: string; readonly title: string; readonly body: ReadonlyArray<PlanNode> },
  targets: { readonly [outcome: string]: string },
  exit: Exit,
) => {
  drawing.nodes.add(call.path);
  drawing.lines.push(`  subgraph ${idOf(call.path)}_box [${label(call.title)}]`);

  const entry = drawSteps(drawing, call.body, `${call.path}/`, {
    next: exit.next,
    loop: Option.none(),
  });

  drawing.lines.push("  end");

  for (const [id, outcome] of returnsIn(call.body, `${call.path}/`)) {
    drawing.lines.push(`  ${idOf(id)} --> ${targets[outcome] ?? exit.next}`);
  }

  return entry;
};

const drawCall = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: CallNode,
  prefix: string,
  exit: Exit,
): string => {
  const path = `${prefix}${node.id}`;
  const routed = node.branches.map((branch) => branch.outcome);
  const block = blockOf(node);

  const targets = Record.fromEntries(
    node.branches.map((branch) => [branch.outcome, drawSteps(drawing, branch.steps, prefix, exit)]),
  );

  const molecule = Option.flatMap(block, (name) => Record.get(drawing.molecules, name));

  if (Option.isSome(molecule)) {
    const title = `${Option.getOrElse(block, () => "")} · ${node.id}`;

    const entry = drawMolecule(
      drawSteps,
      drawing,
      { path, title, body: molecule.value },
      targets,
      exit,
    );

    // What the organism says of the molecule's errors is said at its call.
    if (drawing.failures && sendsToPerson(node)) {
      drawing.lines.push(`  ${idOf(path)}_box -.-> ${PERSON}`);
    }

    return entry;
  }

  const name = Option.getOrElse(block, () => `stage ${node.id}`);

  drawing.nodes.add(path);
  drawing.lines.push(`  ${idOf(path)}[${label(`${name}<br/>${node.id}`)}]`);

  for (const [outcome, target] of Object.entries(targets)) {
    drawing.lines.push(`  ${idOf(path)} -->|${outcome}| ${target}`);
  }

  if (!Option.exists(block, (each) => allRouted(each, routed))) {
    drawing.lines.push(`  ${idOf(path)} --> ${exit.next}`);
  }

  if (drawing.failures && sendsToPerson(node)) {
    drawing.lines.push(`  ${idOf(path)} -.-> ${PERSON}`);
  }

  return idOf(path);
};

const drawEnd = (
  drawing: Drawing,
  node: Extract<PlanNode, { readonly kind: "end" }>,
  path: string,
) => {
  const text = Option.match(
    Option.liftPredicate(node, (end) => end.end === "needs-human"),
    { onNone: () => "ends: done", onSome: () => "ends: needs a person" },
  );

  drawing.lines.push(`  ${idOf(path)}([${label(text)}])`);

  return idOf(path);
};

const drawRepeat = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: Extract<PlanNode, { readonly kind: "repeat" }>,
  prefix: string,
  exit: Exit,
) => {
  const path = `${prefix}${node.id}`;

  drawing.nodes.add(path);
  drawing.lines.push(`  subgraph ${idOf(path)}_box [${label(`repeat · ${node.id}`)}]`);
  drawing.lines.push(`  ${idOf(path)}{{${label("round")}}}`);

  const entry = drawSteps(drawing, node.steps, prefix, { ...exit, loop: Option.some(idOf(path)) });

  drawing.lines.push("  end");
  drawing.lines.push(`  ${idOf(path)} --> ${entry}`);

  return idOf(path);
};

const drawLanes = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: Extract<PlanNode, { readonly kind: "forEach" }>,
  prefix: string,
  exit: Exit,
) => {
  const path = `${prefix}${node.id}`;

  drawing.nodes.add(path);
  drawing.lines.push(
    `  subgraph ${idOf(path)}_box [${label(`each of ${node.forEach} · ${node.id}`)}]`,
  );

  const entry = drawSteps(drawing, node.steps, prefix, { ...exit, next: `${idOf(path)}_done` });

  drawing.lines.push("  end");
  drawing.lines.push(`  ${idOf(path)}_done((${label("lanes done")})) --> ${exit.next}`);

  return entry;
};

// A step that runs only on a condition: a diamond that runs it on yes and
// goes on past it on no.
const drawIf = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: Extract<PlanNode, { readonly kind: "if" }>,
  prefix: string,
  exit: Exit,
) => {
  const id = idOf(`${prefix}${node.id}`);
  const entry = drawSteps(drawing, node.steps, prefix, exit);

  drawing.lines.push(`  ${id}{${label(`if ${node.condition}`)}}`);
  drawing.lines.push(`  ${id} -->|yes| ${entry}`);
  drawing.lines.push(`  ${id} -->|no| ${exit.next}`);

  return id;
};

const drawNode = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: PlanNode,
  prefix: string,
  exit: Exit,
): string => {
  const path = `${prefix}${node.id}`;

  switch (node.kind) {
    case "end":
      return drawEnd(drawing, node, path);

    case "return":
      drawing.lines.push(`  ${idOf(path)}((${label(`returns ${node.return}`)}))`);

      return idOf(path);

    case "next":
      return Option.getOrElse(exit.loop, () => exit.next);

    case "repeat":
      return drawRepeat(drawSteps, drawing, node, prefix, exit);

    case "forEach":
      return drawLanes(drawSteps, drawing, node, prefix, exit);

    case "use":
    case "stage":
      return drawCall(drawSteps, drawing, node, prefix, exit);

    case "if":
      return drawIf(drawSteps, drawing, node, prefix, exit);

    default:
      drawing.lines.push(`  ${idOf(path)}[${label(node.kind)}] --> ${exit.next}`);

      return idOf(path);
  }
};

const drawSteps: DrawSteps = (drawing, nodes, prefix, exit) =>
  nodes
    .toReversed()
    .reduce(
      (next, node) => drawNode(drawSteps, drawing, node, prefix, { ...exit, next }),
      exit.next,
    );

// The flow's chart in Mermaid, with the molecules it uses, by name, expanded;
// with `failures`, each block that can send the run to a person has a dotted
// edge there. `nodes` are the ids a run records, each of which is drawn.
export const mermaid = (
  plan: FlowPlan,
  molecules: { readonly [name: string]: ReadonlyArray<PlanNode> },
  failures = false,
) => {
  const drawing: Drawing = { lines: [], nodes: new Set(), molecules, failures };

  drawing.lines.push(`  finished([${label("run finished")}])`);

  const entry = drawSteps(drawing, plan.steps, "", { next: "finished", loop: Option.none() });

  const person = Option.match(
    Option.liftPredicate(PERSON, () => failures),
    { onNone: () => [], onSome: (id) => [`  ${id}{{${label("to a person")}}}`] },
  );

  return {
    text: [
      "flowchart TD",
      `  start([${label(`${plan.flow} · ${plan.subject}`)}]) --> ${entry}`,
      ...person,
      ...drawing.lines,
    ].join("\n"),
    nodes: drawing.nodes,
  };
};
