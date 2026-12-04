# 25. Recipes are atoms, molecules and organisms

Status: proposed, 2026-12-04. Epic
[#814](https://github.com/dataquail/chernabog/issues/814) (#815, #816).
Builds on [ADR 5](0005-the-engine-knows-no-workflow.md) (the engine knows no
workflow) and [ADR 21](0021-one-ledger-the-forge-is-input.md) (a park is a
phase boundary, and the record is the only progress). Amends the flow
documents' rules, which so far lived only in the docs
(`website/src/content/docs/flows/documents.md`): branching only on declared
outcomes, no expressions, and blocks as the only unit a document composes.
The spike (#816) answers the open problems at the end, and amends this
record with what it finds.

## Context

A recipe is written two ways today, and neither shows a team the part it
most wants to change.

- **TypeScript recipes** (`packages/recipes/flows/*.ts`) call coarse SDK
  functions. `implement.ts` is 260 lines, about half of which are three
  nested `Effect.gen` scopes, a `toPerson` closure and a mutable
  `pullRequest` that only exist to route failures. Reading the flow means
  reading Effect.
- **Flow documents** (`.chernabog/documents/*.yaml`) are YAML, compiled to
  a flow file, with typed wires and declared outcomes. But a document can
  only compose the SDK's blocks, and the blocks are as coarse as the
  functions under them. `ci.waitAndFix` hides a loop, a
  red/green/pending branch, a round limit, an agent fix, a push, a separate
  mode for an epic's lane (read from an ambient `Epic.LaneCi` service) and
  its own park and take-up, in about 100 lines of TypeScript over
  `waitForCiIn`. The document shows one box.

So the control flow lives below the line a team can edit, and the code a
team can edit is either Effect or a list of opaque boxes. Every change to
how implement reacts to red CI is a change to the SDK.

The parts of a recipe change at very different rates. A port to GitHub or
to an agent changes when a vendor is added. A widget that watches CI
changes when it has a bug. The flow that decides what to do when CI stays
red changes every time a team learns something about its own work. Today
all three are in the same files.

## Decisions

1. **Three layers, by degree of change and span of responsibility.**

   | Layer         | Written in | Changes when              | Shipped as                                                              |
   | ------------- | ---------- | ------------------------- | ----------------------------------------------------------------------- |
   | **Atoms**     | Effect     | a vendor or port is added | `@chernabog/core`'s ports and the SDK's atoms, pinned with a repo's SDK |
   | **Molecules** | YAML       | a widget has a bug        | a package a repo imports and upgrades                                   |
   | **Organisms** | YAML       | the team tunes its flow   | copied into the repo; the team's file                                   |
   - An **atom** does one thing to the world, or reads one thing, or waits
     durably for one thing, and says what happened as typed outcomes. It
     makes no decision a flow would want to tune. Atoms are the only
     Effect code a recipe reaches.
   - A **molecule** composes atoms, and other molecules, into a widget
     with a small, named responsibility: watch a pull request's CI until
     it settles, have the agent fix red CI and push the fix, claim an
     issue. It declares its inputs, outputs and outcomes.
   - An **organism** is a flow's entry point: its trigger, its subject and
     the control flow that composes molecules and atoms into the flow's
     outcome, such as implementing an issue or reviewing a pull request.

2. **Molecules report; organisms decide.** A molecule never parks, ends a
   run, hands work to a person, owns a trigger, or decides what a failure
   means for the flow. It comes back with an outcome, and its caller routes
   it. A failure it can't handle passes through it, typed, to the organism.
   So a CI watcher comes back `green`, `red` with the failed checks, or
   `pending`; whether to fix, how many times, whether to park and when to
   give up are the organism's.

   It follows that **only organisms park**. A park ends the run (ADR 21,
   decision 4; ADR 23), which is a decision about the flow's lifecycle. A
   run that takes a parked item up starts at a node of the organism, never
   inside a molecule, so resuming never has to rebuild a molecule's frame.

3. **A flow is drawable: control is never computed.** A definition compiles
   to a chart, and a running flow is a position on it. So:
   - `use:` names a molecule or an atom literally. Nothing picks a block at
     run time, and there is no goto.
   - A branch is one of a block's declared outcomes, or an `if` whose two
     arms are both drawn.
   - Loops are structured: `repeat` (with `next`, and an exit when its
     rounds run out) and `forEach` (lanes). Each is a back edge or a lane
     group on the chart.
   - Molecules form a DAG. None uses itself, directly or not, so each
     expands into a finite subgraph.
   - The ends are explicit: `end`, `park`, and a hand-off to a person.
   - A failure's edge comes from its block's failure table.

   Data may be computed. A guard (`round > rounds`) or a message
   (`"CI is still red after ${rounds} rounds"`) labels an edge without
   adding one. This replaces the documents' "no expressions" rule with **no
   computed control**. The expression language, if any, is small, typed and
   not Turing-complete; the spike decides whether one is needed yet.

4. **Molecules may use molecules**, as a DAG (decision 3). The layer is
   about responsibility and rate of change, not depth. Decision 2, not
   nesting, keeps policy out of molecules.

5. **A decision moves down a layer only once it stops changing.** A loop
   several organisms share, such as fixing red CI until it is green or the
   rounds run out, is copied into each organism for now. Implement,
   address-review, resolve-conflicts, human-initiated and an epic's lanes
   each have one, and they still differ in whose session fixes and what a
   pending wait does. Once the copies agree, the loop becomes a molecule.
   A molecule that took a decision too early is what `ci.waitAndFix` is
   now.

6. **YAML compiles to Effect, deterministically.** The same definition and
   the same pinned molecules give the same plan, the same plan hash and
   the same code. The compiled flow is an ordinary flow file, so the
   engine, `rehearse` and `tsc` treat it like any other, and Effect's error
   types still hold every failure to a route. The plan includes each
   molecule's subgraph at the version the repo pins, so upgrading a
   molecule package changes the plan hash of every organism that uses it,
   as it should.

7. **The layers are checked, not conventions.** The compiler refuses an
   organism-only construct (`park`, `end`, a hand-off to a person, a
   trigger) in a molecule, a cycle among molecules, and a computed `use:`.

8. **No backwards compatibility.** Chernabog is early, and only this repo
   and goodbones run it. The TypeScript recipes and the coarse blocks are
   removed as organisms and molecules replace them, not kept beside them.

## Open problems

The spike (#816) answers these on implement, and this record is amended
with what it finds.

- **A molecule's contract.** An organism needs to know what a molecule can
  fail with, which subjects it suits, what it leaves to clean up (a
  worktree, a checkout) and which phases it records. Can these be inferred
  from its body, or must a molecule declare them?
- **Functions or expansion.** A molecule could compile to a function the
  organism calls, or be expanded into the organism before it compiles.
  Expansion lets the existing document checks see everything; functions
  keep generated code smaller and errors closer to their source.
- **A claim held across a park.** A claim is released however a run ends,
  but a parked run keeps it for the run that takes the item up. That is
  lifecycle, so it is the organism's, but `release` and `park` need one
  definition between them.
- **Failure context.** A hand-off to a person names the pull request once
  one is open, and nothing before. The TypeScript recipe does this with a
  mutable variable.
- **Charts the size of epic's.** Epic's recipe is 1,115 lines. Its chart is
  only readable with molecules and lanes collapsed.
- **Mapping a run onto its chart.** Log lines carry `CurrentNode`
  (`{id, round, lane}`) today. A position inside a molecule needs a path
  through the expansion.

## Rejected

- **Whole workflows as molecules.** A molecule that hides a loop with a
  decision in it is the problem this record fixes.
- **Control expressions** (a computed block name, a loop with no structure,
  recursion). The chart could no longer be drawn from the definition.
- **A strict depth of three** (organisms use molecules, molecules use only
  atoms). Widgets like "fix red CI" are naturally made of smaller widgets,
  and forbidding it would push those into organisms or into Effect.
- **Keeping TypeScript recipes as the reference.** Two sources of a flow
  drift. The organism is the flow.

## Consequences

- A team changes its flow's control by editing YAML it owns. How it reacts
  to red CI, a question from the agent or a closed pull request is in its
  organism, drawn.
- Bug fixes to a widget reach every repo that imports its molecule package,
  and show up as a plan-hash change.
- The SDK's surface becomes atoms: smaller, more numerous and more stable.
  Coarse functions like `waitForCiIn` and blocks like `ci.waitAndFix`
  split into atoms and organism-level loops.
- Loops are duplicated across organisms until they settle (decision 5).
- The compiler grows: layer checks, molecule resolution and signatures,
  and charts with molecules expanded.
