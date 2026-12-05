// A flow's chart, drawn from its plan alone, with each molecule it uses
// expanded in place (the plan carries their plans) or collapsed into one box.
// A node's id is the one a run records it by (PlanNodes, Molecules.at):
// `attempt/published/gate` is the gate inside change.publish inside the
// organism's `attempt` step, so where a run went is a set of nodes on this
// chart, a node inside a collapsed molecule drawn at its call (`shownAt`).

import * as Option from "effect/Option";
import * as Record from "effect/Record";

import { blockNamed, type FlowPlan, NO_MOLECULES, type PlanNode } from "./compose.ts";

// Where a sequence goes when it runs out, where a `next` goes back to, and
// where each `exit` of the loop it is in goes: to its route, or `after` it.
type Exit = {
  readonly next: string;
  readonly loop: Option.Option<string>;
  readonly exits: { readonly [exit: string]: string };
  readonly after: string;
};

type Drawing = {
  readonly lines: Array<string>;
  // The run-recorded id of each node drawn, for mapping a run onto the chart.
  readonly nodes: Set<string>;
  readonly molecules: { readonly [name: string]: ReadonlyArray<PlanNode> };
  readonly failures: boolean;
  // Whether the molecule called at a path is drawn as one box.
  readonly collapsed: (path: string) => boolean;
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

// Whether every way past an atom is one of its routed outcomes, so nothing
// falls through to the next step. A molecule's ways out are its returns.
const allRouted = (block: string, routed: ReadonlyArray<string>) =>
  Option.exists(
    blockNamed(NO_MOLECULES, block),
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
    exits: {},
    after: exit.next,
  });

  drawing.lines.push("  end");

  for (const [id, outcome] of returnsIn(call.body, `${call.path}/`)) {
    drawing.lines.push(`  ${idOf(id)} --> ${targets[outcome] ?? exit.next}`);
  }

  return entry;
};

// A molecule collapsed: one box at its call, an edge for each outcome it
// returns, to where its caller routes that outcome, or on.
const drawCollapsed = (
  drawing: Drawing,
  call: { readonly path: string; readonly title: string; readonly body: ReadonlyArray<PlanNode> },
  targets: { readonly [outcome: string]: string },
  exit: Exit,
) => {
  drawing.nodes.add(call.path);
  drawing.lines.push(`  ${idOf(call.path)}_box[[${label(call.title)}]]`);

  const outcomes = [...new Set(returnsIn(call.body, "").map(([, outcome]) => outcome))];

  for (const outcome of outcomes) {
    drawing.lines.push(`  ${idOf(call.path)}_box -->|${outcome}| ${targets[outcome] ?? exit.next}`);
  }

  return `${idOf(call.path)}_box`;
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

    const call = { path, title, body: molecule.value };

    const entry = Option.match(
      Option.liftPredicate(call, () => drawing.collapsed(path)),
      {
        onNone: () => drawMolecule(drawSteps, drawing, call, targets, exit),
        onSome: (shut) => drawCollapsed(drawing, shut, targets, exit),
      },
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

// A repeat's rounds in a box, and each exit's route after it: an exit inside
// is an edge out of the box, labelled with its name, to its route, or on.
const drawRepeat = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: Extract<PlanNode, { readonly kind: "repeat" }>,
  prefix: string,
  exit: Exit,
) => {
  const path = `${prefix}${node.id}`;

  const routes = Record.fromEntries(
    node.branches.map((branch) => [branch.outcome, drawSteps(drawing, branch.steps, prefix, exit)]),
  );

  drawing.nodes.add(path);
  drawing.lines.push(`  subgraph ${idOf(path)}_box [${label(`repeat · ${node.id}`)}]`);
  drawing.lines.push(`  ${idOf(path)}{{${label("round")}}}`);

  const entry = drawSteps(drawing, node.steps, prefix, {
    ...exit,
    loop: Option.some(idOf(path)),
    exits: routes,
    after: exit.next,
  });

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
// A park (ADR 25, decision 11) ends the run: a dashed arrow, labelled by its
// phase, goes to where a run that takes it up starts, through the claim it
// takes again first when the organism claims; past within, its expired
// steps run.
const drawPark = (
  drawSteps: DrawSteps,
  drawing: Drawing,
  node: Extract<PlanNode, { readonly kind: "park" }>,
  prefix: string,
  exit: Exit,
) => {
  const id = idOf(`${prefix}${node.id}`);
  const resume = idOf(`${prefix}${node.resume}`);
  const expired = drawSteps(drawing, node.expired, prefix, exit);

  drawing.nodes.add(`${prefix}${node.id}`);
  drawing.lines.push(`  ${id}[/${label(`park ${node.park} until ${node.until}`)}/]`);

  if (node.claimsAgain) {
    const claim = `${id}_claim`;

    drawing.lines.push(`  ${claim}[${label("claim again")}]`);
    drawing.lines.push(`  ${id} -.->|${node.park}| ${claim}`);
    drawing.lines.push(`  ${claim} -.-> ${resume}`);
  } else {
    drawing.lines.push(`  ${id} -.->|${node.park}| ${resume}`);
  }

  drawing.lines.push(`  ${id} -->|${label(`past ${node.within}`)}| ${expired}`);

  return id;
};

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

    case "exit":
      drawing.nodes.add(path);
      drawing.lines.push(`  ${idOf(path)}((${label(`exit ${node.exit}`)}))`);
      drawing.lines.push(
        `  ${idOf(path)} -->|${node.exit}| ${exit.exits[node.exit] ?? exit.after}`,
      );

      return idOf(path);

    case "repeat":
      return drawRepeat(drawSteps, drawing, node, prefix, exit);

    case "forEach":
      return drawLanes(drawSteps, drawing, node, prefix, exit);

    case "use":
    case "stage":
      return drawCall(drawSteps, drawing, node, prefix, exit);

    case "if":
      return drawIf(drawSteps, drawing, node, prefix, exit);

    case "park":
      return drawPark(drawSteps, drawing, node, prefix, exit);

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

// How a chart is drawn: with `failures`, each block that can send the run to
// a person has a dotted edge there; `collapsed` names the molecule calls drawn
// as one box, by the path a run records them at (`attempt`,
// `attempt/published`), or "all" of them.
export type ChartOptions = {
  readonly failures?: boolean;
  readonly collapsed?: ReadonlyArray<string> | "all";
};

const collapsing = (collapsed: ReadonlyArray<string> | "all") => (path: string) =>
  collapsed === "all" || collapsed.includes(path);

// The flow's chart in Mermaid, with the molecules it uses expanded but for
// those collapsed. `nodes` are the ids drawn, each as a run records it.
export const mermaid = (plan: FlowPlan, options: ChartOptions = {}) => {
  const failures = options.failures ?? false;

  const drawing: Drawing = {
    lines: [],
    nodes: new Set(),
    molecules: Record.map(plan.molecules ?? {}, (molecule) => molecule.steps),
    failures,
    collapsed: collapsing(options.collapsed ?? []),
  };

  drawing.lines.push(`  finished([${label("run finished")}])`);

  const entry = drawSteps(drawing, plan.steps, "", {
    next: "finished",
    loop: Option.none(),
    exits: {},
    after: "finished",
  });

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

// Where a node a run recorded is drawn on a chart: itself, or, inside a
// collapsed molecule, the nearest call around it that is drawn.
export const shownAt = (nodes: ReadonlySet<string>, id: string): Option.Option<string> => {
  const parts = id.split("/");

  return Option.fromUndefinedOr(
    parts
      .map((_, index) => parts.slice(0, parts.length - index).join("/"))
      .find((path) => nodes.has(path)),
  );
};
