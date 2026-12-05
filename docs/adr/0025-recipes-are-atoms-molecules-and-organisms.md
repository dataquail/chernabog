# 25. Recipes are atoms, molecules and organisms

Status: accepted, 2026-12-04. Epic
[#814](https://github.com/dataquail/chernabog/issues/814) (#815, #816).
Builds on [ADR 5](0005-the-engine-knows-no-workflow.md) (the engine knows no
workflow) and [ADR 21](0021-one-ledger-the-forge-is-input.md) (a park is a
phase boundary, and the record is the only progress). Amends the flow
documents' rules, which so far lived only in the docs
(`website/src/content/docs/flows/documents.md`): branching only on declared
outcomes, no expressions, and blocks as the only unit a document composes.
The spike (#816) answered most of the open problems below, and this record
is amended with what it found ([its
findings](https://github.com/dataquail/chernabog/issues/816#issuecomment-7425031156)).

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

   **What a failure means is the organism's.** An atom fails with typed
   errors and settles none of them; a molecule passes them through typed.
   The organism says what each one means for the flow (a person, a skip, a
   failed run), for a step or for a scope of steps. The spike found each
   block carrying that table, and a molecule handing its caller failures
   already settled, so an organism couldn't change what `CiTimedOut` inside
   a molecule meant. The tables moved (#826): an atom declares what it
   `raises`; an organism says `failure:` on a step, a branch, a repeat, a
   `forEach` or the whole flow, the innermost winning; and the compiler
   refuses an error nothing says, with no default. Telling a person is
   the organism's, like the rest of the flow's lifecycle. Some atoms tell a
   person themselves, since only they know what to say: a claim that won't
   take an issue on, a spec guard, a refused merge. Such an atom raises the
   SDK's `PersonTold`, never `NeedsHuman`, so an organism can say `told` of
   the one and `person` of the other, and `NeedsHuman` always means nobody
   has been told.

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
   - A failure's edge comes from what the organism says of it, at the step
     or a scope around it.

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
   types still hold every failure to a route. A molecule compiles to a
   function (a generated module the organism calls), not an expansion,
   so every check a document has applies to a molecule's call unchanged.

7. **Molecules are versioned as GitHub Actions are.** Anyone may publish
   molecules, in a package, and release fixes with semver; a team mixes
   the official ones with others it trusts.
   - A molecule's name is scoped by its package, and `use:` names its
     major: `use: acme-ci/change.publish@2`. The YAML is the only place a
     major is written. A major is a whole number, and `@0` is everything
     before `1.0.0` (`^0`), whose breaks the contract check below still
     catches. A repo's own molecules, in `.chernabog/molecules/`, are
     `./<name>` and have no major: the trust gate already shows a person
     each change to them. Inside a package's molecule, `./<name>` is a
     molecule of the same package at the same version. A block's name
     never holds a `/`, so a `use:` with one names a molecule, and an
     atom's `@2` (decision 8) never reads as one.
   - One flow may use several majors of a molecule, so a team moves call
     sites to a new major one at a time. Chernabog writes an npm alias for
     each major a flow names into `.chernabog/package.json`
     (`"acme-ci@2": "npm:acme-ci@^2"`) and drops one nothing names;
     `bun.lock` pins each to an exact version and its integrity. The alias
     is the package's name and its major (`@chernabog/recipes@0` for a
     scoped one), which bun installs to `node_modules/<alias>`.
   - The plan records, for each molecule at each major, its resolved
     version, its subgraph, a hash of its contract (inputs and their types,
     outcomes, what each leaves to do, subjects, failures, step names) and
     a hash of its body (its normalized steps and the body hashes of what
     it uses). The plan hash covers the organism and the body hashes it
     uses, so a fix to a molecule changes the plan hash of exactly the
     flows that use it, and a run is drawn on the plan it ran. The resolved
     version and the contract hash are recorded beside the hash, not in it,
     so a release that changes no body is the same plan.
   - The compiler checks the author's claim: a contract that broke within
     a major is refused, naming the change, against the contract the last
     compile recorded beside the generated modules
     (`.chernabog/flows/molecules/contracts.json`). As an atom's may
     (decision 8), a contract may grow within a major: a new outcome a
     caller needn't route, an error no longer raised, a new description.
     The compiler accepts that and says it, as `recipes update` does. A body that changed is a new hash, which
     the trust gate shows a person before the daemon runs it, since an
     upgrade changes `bun.lock` and so the `.chernabog/` tree.
   - Two majors of a molecule on one path would take the same step names,
     which the existing rule refuses; on different branches they coexist.

8. **Atoms only grow within an SDK major**, as core's ports do (ADR 4).
   An atom whose contract must break ships as a new atom beside the old
   (`ci.await@2` next to `ci.await`), and the old one goes only at the
   SDK's next major. So molecules of different majors, built on different
   atoms, still compile against the one SDK a repo pins. A recorded list
   of atoms and their contracts, reviewed in its diff as `API.md` is,
   may only gain entries.

9. **The layers are checked, not conventions.** The compiler refuses an
   organism-only construct (`park`, `end`, a hand-off to a person, a
   trigger, a `failure:`) in a molecule, a `return` in an organism, a cycle among
   molecules, and a computed `use:`.

10. **No backwards compatibility.** Chernabog is early, and only this repo
    and goodbones run it. The TypeScript recipes and the coarse blocks are
    removed as organisms and molecules replace them, not kept beside them.

## What the spike settled

The spike (#816) wrote implement as an organism over two molecules
(`implement.attempt`, which nests `change.publish`) and three CI atoms, and
ran it against all 15 of the TypeScript recipe's scenarios with the same
result.

- **Functions, not expansion** (decision 6). A `return` mid-molecule is a
  jump out of it, which expansion would need labelled breaks for.
- **A molecule's contract is inferred from its body**: its inputs' types
  from where they are wired, what each outcome leaves to do (path by path),
  the outcomes that must be routed, the subjects it suits, its step names
  and its atoms. It declares only names and descriptions.
- **Failure context** works across the boundary: an organism names the
  pull request from a molecule's outcome. A failure inside a molecule after
  it opens one still needs a way to say so.
- **Mapping a run onto its chart.** A node inside a molecule records a path
  (`attempt/published/gate`), which the chart, drawn from the plan with
  molecules expanded, uses as its id.

## Open problems

- **Parks in an organism.** A park belongs to a block today, which carries
  what the next run needs out of sight. An organism-level park must name
  what it carries and the node the next run starts at. The spike polled
  instead and did not reach a park.
- **A way out of a loop** other than `end` or `next`: a `break`, or a
  repeat that exits with a value. The spike marked `issue.handOff` as
  running only on a run's way out to hand off from inside the CI loop.
- **Narrowing a molecule's output.** Its output is a union of its outcomes,
  so an organism nests the rest of the flow under the outcome it wants; it
  should read that outcome's fields once the others have ended.
- **A claim held across a park.** A claim is released however a run ends,
  but a parked run keeps it for the run that takes the item up. That is
  lifecycle, so it is the organism's, but `release` and `park` need one
  definition between them.
- **Charts the size of epic's.** Epic's recipe is 1,115 lines. Its chart is
  only readable with molecules and lanes collapsed.

## Rejected

- **Whole workflows as molecules.** A molecule that hides a loop with a
  decision in it is the problem this record fixes.
- **Control expressions** (a computed block name, a loop with no structure,
  recursion). The chart could no longer be drawn from the definition.
- **Expanding molecules into the organism** before it compiles. See
  decision 6.
- **Hashes without versions.** A hash says that a molecule changed, not
  whether its author meant the change to break anything, and a team can't
  hold one molecule back while taking another's fixes.
- **One major per flow, or per repo.** Simpler, but a new major would have
  to reach every call site in one change.
- **A strict depth of three** (organisms use molecules, molecules use only
  atoms). Widgets like "fix red CI" are naturally made of smaller widgets,
  and forbidding it would push those into organisms or into Effect.
- **Keeping TypeScript recipes as the reference.** Two sources of a flow
  drift. The organism is the flow.

## Consequences

- A team changes its flow's control by editing YAML it owns. How it reacts
  to red CI, a question from the agent or a closed pull request is in its
  organism, drawn.
- Bug fixes to a widget reach every repo that imports its molecule's major,
  after a person trusts the upgrade, and show up as a plan-hash change.
- Molecules are an ecosystem: a team can use another author's, at the
  majors it chooses, and move between majors one call site at a time.
- The SDK's surface becomes atoms: smaller, more numerous and more stable.
  Coarse functions like `waitForCiIn` and blocks like `ci.waitAndFix`
  split into atoms and organism-level loops.
- Loops are duplicated across organisms until they settle (decision 5).
- The compiler grows: layer checks, molecule resolution, contracts and
  hashes, the aliases it keeps, and charts with molecules expanded.
- The SDK keeps superseded atoms until its next major.
