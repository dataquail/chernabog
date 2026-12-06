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
Amended by #823 with decisions 11 to 13: an organism's park, a way out of a
loop, and a claim across a park. Amended by #861: a new optional input is
growth, for an atom and a molecule alike (decisions 7 and 8).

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
   - **As shipped (#825).** A recipe package lists an organism as a recipe
     with `document:` in place of `flow:`. It is only ever copied: `recipes
add` writes it to `.chernabog/documents/` and compiles it, and `recipes
add --import`, or a `flows.<name>.from` that names it, is refused with
     how to copy it. Molecules stay imported, at their majors.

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
   - Loops are structured: `repeat` (with `next` and named exits, and
     bounded by a round-limit atom; decision 12) and `forEach` (lanes).
     Each is a back edge or a lane group on the chart.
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
   - **Amended (#861): an optional input is growth.** A caller that wires
     none of an atom's or a molecule's new optional inputs compiles and
     runs as before, so adding one breaks nothing, and the guard and the
     compiler accept it within a major, as they do a new outcome. So does
     an input that was required becoming optional. Everything else about
     an input still breaks: a new required input, one gone, one retyped,
     one fixed or one of an `either` changed, and one that was optional
     becoming required. The rest of the contract is compared whole, as
     before: an optional input added beside a changed output, failure or
     step name is still a break. A molecule declares an optional input as
     `name?:` in its `input:`, and may pass it only to an input of a block
     that is optional too.
   - **As shipped (#861).** `scripts/sdk-atoms.ts` compares an atom's
     contract with its new optional inputs taken out, and requires its
     other inputs as they were or made optional;
     `Molecules.contractChanges` (`molecule-contract.ts`) says
     `optional input X added` and `input X is now optional` as growth and
     `input X is now required` as a break. `gate.local`, `branch.push` and
     `ci.fix` gained an optional `session`, the agent session the change
     was made in, and `scope`, which names their steps apart
     (`local-gate-1#review-2`, `push-review-2`, `fix-ci-1#review-2`);
     `gate.local` gained `pr`, whose description a gate fix keeps. With
     neither, their step names are as before. The `change.check` molecule
     (the gate, then the push) is what `change.publish` and the
     address-review organism share, and the address-review organism's CI
     loop uses `ci.fix` with the author's session, which its park carries:
     a park may now carry a record of ids and scalars, such as a session.
     `author.fixCi`, which no SDK release shipped, went. `author.localGate`
     and `author.push`, which sdk 0.15.0 shipped, stay, deprecated, beside
     the atoms that replace them, until the SDK's next major removes them,
     as this decision says. A molecule's contract records each input's
     type as the block inputs it reaches through the molecules it is wired
     into, compared as a set, so a body that moves its blocks into a
     molecule of its own, as `change.publish` did into `change.check`,
     keeps its contract. Steps given both a scope and a lane carry both
     (`local-gate-1#review-2-task-1`), and a scope or session a park
     didn't carry, from a document that carried less, is none.

9. **The layers are checked, not conventions.** The compiler refuses an
   organism-only construct (`park`, `end`, a hand-off to a person, a
   trigger, a `failure:`) in a molecule, a `return` in an organism, a cycle among
   molecules, and a computed `use:`.

10. **No backwards compatibility.** Chernabog is early, and only this repo
    and goodbones run it. The TypeScript recipes and the coarse blocks are
    removed as organisms and molecules replace them, not kept beside them.

11. **A park is a step of the organism, with its continuation written
    out.** Today a park belongs to a block (`Block.parks`): the block says
    which phase it parks on, when its item may be taken up (`offers`), and
    what its output is for the run that takes it up (`takeUp`), which it
    rebuilds from the record and the world out of sight. `ci.waitAndFix`'s
    take-up makes the worktree again and tells the issue a stock sentence
    in place of what the agent said. The compiler then emits a second copy
    of the rest of the flow, starting at the block. All of that moves into
    a terminal step, `park`, which only an organism has (decision 9):

    ```yaml
    - park: awaiting-ci
      until: { use: ci.settled, in: { pr: work.pr.number } }
      within: settings.ci.timeout
      carry: [round, work.pr.number, claim.branch, claim.base]
      resume: checks
      expired:
        - end: needs-human
          reason: "CI on #${work.pr.number} didn't settle in time"
    ```

    - **`park:` names the phase.** The run records it with what it carries
      as the record's `data` (ADR 21, decision 4), and ends `ended-at-park`.
      In a repeat's round the phase is recorded for its round, as
      `Phases.inRound` does now.
    - **`carry:` lists what the record holds, and the run that takes the
      item up has each value bound at the same name.** The steps from the
      resume node on read what they read in a run that never parked, so
      one body of code serves both, and the second copy goes. The compiler
      checks what is carried against what is read: every reference from
      the resume node on (its branches, the rest of the sequences around
      it, and the later rounds of its repeat) to a binding made before the
      resume node must be the trigger's or carried. A carried path binds
      only itself: with `work.pr` carried, a read of `work.worktree` after
      the resume node is refused. `round` and `state` are bindings like any
      other, so a park in a round that resumes in it carries `round` and
      whatever of `state` the rounds read.
    - **Only what crosses runs is carried, and only ids and scalars.** A
      carried value's type encodes to JSON and isn't local to the run: a
      worktree path or an agent session is refused, and the organism makes
      the worktree again with a drawn `worktree.prepare` where it needs
      one, which is what the take-up hid. What is large or free text (an
      agent's summary, a pull request's title and body) isn't carried
      either: a reader atom after the resume node reads it back from the
      world, by the id carried, on both paths. The record's 4 KB limit is
      checked when the park records, and a breach fails the step for a
      person; carrying ids and scalars keeps a park clear of it.
    - **`resume:` names the node a run that takes the item up starts at**:
      a step of the organism in the park's own sequence, one around it, or
      its repeat's round. Never inside a molecule (decision 2), a
      `forEach`'s lanes, a repeat within a repeat, or a flow a person
      starts (`start: true`), which no trigger offers again. Where no run
      can take a park up, the compiler refuses it, and the organism uses
      the wait's polling form instead: whether a wait parks or polls is the
      organism's choice, no longer the block's (`polls`).
    - **`until:` says when the item may be taken up**: a reader atom, wired
      only from what the park carries and the trigger. The flow's source
      of parked items offers the item once it says settled, and holds it,
      with why, while it doesn't. The events that settle it come from the
      atom's contribution, as a block's wake events do now.
    - **`within:` and `expired:` are required.** `within` is a duration or
      a setting, measured from the first time the item parked on the phase
      (in its round, for a park in a repeat). The record keeps that time
      across a run that takes the item up and parks again on the same
      phase, so parking again doesn't restart the clock. Past it, the item
      is offered anyway, and the run that takes it up runs `expired`'s
      steps instead of resuming, reading only what the park carries; they
      end the run, explicitly, as every terminal in a flow is (decision
      3). A park with neither is refused.
    - **`expired:` leaves the parked phase.** Each of its paths records a
      phase other than the park's, or its item would be offered again
      forever; the compiler refuses one that doesn't. `end: needs-human`
      does, since it records the hand-off to a person
      (`Phases.handToPerson`).
    - **One phase, one continuation.** Two parks on one phase name the same
      `until`, `within`, `carry`, `resume` and `expired`, since the phase
      alone says where a run starts.
    - **Drawn**, the park is a terminal node with a dashed edge, labelled
      with its phase, to the resume node, and an `expired` edge to its
      steps.
    - **As shipped (#852, #855).** `within` is a literal duration, such as
      `2 hours`; no setting is read for it yet. An `end`'s reason must be
      a reference, not text, so an `expired` path hands the item to a
      person with a step and ends on that step:
      `pr.handToPerson` with its reason, then `end: needs-human`,
      `reason: late`. The implement organism parks on `awaiting-ci` and
      `awaiting-adopted-ci` this way. `plan.awaitAnswer` and `pr.land`'s
      merge hold wait inside the run, polling, until #824 and #825 park
      them in their organisms.

    `Block.parks` (`site`, `offers`, `takeUp`, `round`, `pullRequest`,
    `polls`) goes, and so does `Implement.resumedOutcome`: the run that
    hands off tells the issue the pull request's body, read back by
    `pr.read` after the loop on both paths, rather than a stock sentence.
    A failure's context (`failureContext`) reads carried values like any
    other, so the run that takes a park up names the pull request with no
    `Resume.pullRequestOf`.

    The implement organism's CI loop, with decision 12's exit.
    `ci.read` waits for CI inside the run for a bounded time, then says
    `red`, `green` or `pending`; `ci.settled` is the reader the source
    asks; `ci.withinRounds` fails with a typed `CiRoundsSpent` once red
    has had every round the settings allow, which the organism routes to
    a person (decision 2). The red path is nested under its outcome; once
    a molecule's remaining outcome can be read without nesting (#822), it
    needn't be.

    ```yaml
    - id: ci
      repeat:
        state: {}
        steps:
          - id: checks
            use: ci.read
            in: { pr: work.pr.number, round: round }
            on:
              green: { steps: [{ exit: green }] }
              pending:
                steps:
                  - park: awaiting-ci
                    until: { use: ci.settled, in: { pr: work.pr.number } }
                    within: settings.ci.timeout
                    carry: [round, work.pr.number, claim.branch, claim.base]
                    resume: checks
                    expired:
                      - end: needs-human
                        reason: "CI on #${work.pr.number} didn't settle in time"
              red:
                as: failing
                steps:
                  - id: limit
                    use: ci.withinRounds
                    in: { round: round, failedChecks: failing.failedChecks }
                    failure: { CiRoundsSpent: person }
                  - id: tree
                    use: worktree.prepare
                    in: { branch: claim.branch, base: claim.base }
                  - id: fixed
                    use: ci.fix
                    in:
                      pr: work.pr.number
                      round: round
                      failedChecks: failing.failedChecks
                      worktree: tree
                      branch: claim.branch
                      base: claim.base
                  - next: {}
      on:
        green:
          steps:
            - id: opened
              use: pr.read
              in: { pr: work.pr.number }
            - id: handedOff
              use: issue.handOff
              in: { issue: trigger.issue, pr: opened, summary: opened.body }
            - end: done
              summary: handedOff
    ```

12. **A repeat exits with a named value, and is routed as a block is.**
    A round leaves its repeat by `next` (the next round), by a terminal
    (`end`, `park`, a hand-off), or by `exit: <name>`, with an optional
    `with:` in the shape of a molecule's `return`. The repeat's `on:`
    routes each exit, binding its value with `as:`; an exit it doesn't
    route goes on to the step after the repeat. The compiler infers a
    repeat's exits from its `exit` steps, as it infers a molecule's
    outcomes, and draws each as an edge out of the loop, labelled with its
    name. An `exit` leaves only the innermost repeat: there are no
    labelled exits, so an outer repeat routes an inner one's exit as it
    would a block's outcome. An `exit` outside a repeat is refused.

    A repeat must be bounded. One whose rounds can leave it only by `next`
    is refused unless a round-limit atom bounds it. That is checked from
    the atoms' contracts: an atom declares that it bounds rounds (as
    `ci.withinRounds` does, failing for a person once `round` passes the
    settings' limit), and the repeat is bounded when such an atom, with
    its round wired to the repeat's `round`, is on every path through a
    round that reaches a `next`. A park's continuation to a node in its
    round doesn't start a round, since the round is carried, not
    advanced: the bound counts rounds, and parking again within one is
    bounded by the park's `within`, measured from its first park
    (decision 11).

    Blocks no longer say where they may sit: `last: true` goes from the
    plan blocks that carry it, which move after an exit. The spike's use
    of it on `issue.handOff` doesn't come to main.

13. **A claim lasts a run, and a park ends the run.** A claim's ref is let
    go however the run ends, park included: the subject's scope releases
    it, as `RunMarkerRootOps.keptOn` already says for `ended-at-park`.
    Between runs the item's record holds it (ADR 21), and its sources skip
    it by its phase. What the claim put on the item for people, the
    persona's assignment and the board Status, is the item's, not the
    run's: kept at a park, and held again by the run that takes the item
    up, so its ending lets them go.

    The claiming atom says so in its contract, `claims: <the subject's
item>`, with its form for taking the claim again. That one
    definition gives the rest: wherever a parking path ran under a claim,
    the compiler starts the park's continuation by taking the claim again,
    before the resume node or `expired`'s steps, and no organism writes it
    or can leave it out. Taking the claim again re-takes only the ref
    and the markers, and binds nothing: what the run carried from the
    claim (`claim.branch`, `claim.base`) stands as carried. Drawn, it is a
    "claim again" node on the dashed continuation edge. If another run holds the claim, the run that took
    the item up ends `skipped`, naming the holder, as `issue.claim` and
    `hybrid.claim` skip today; that is an edge too. The compiler's list of
    claiming blocks (`CLAIMING`) and `Resume.claimAgain` go, into the
    contract.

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

- **Narrowing a molecule's output.** Its output is a union of its outcomes,
  so an organism nests the rest of the flow under the outcome it wants; it
  should read that outcome's fields once the others have ended.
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
- **A park on an atom** (a wait atom with a park setting). Lifecycle
  inside an atom, against decision 2, and its continuation out of sight.
- **A continuation the compiler works out**, carrying whatever the steps
  after a park read. What the record holds would be out of sight again,
  worktree paths included.
- **Carried values under a namespace of their own** (`parked.pr`). The
  steps after the resume node would read other names in a run that took a
  park up, so the flow after it would be written, or emitted, twice.
- **A default for a park that expires.** Every terminal is written.
- **`break`**, with no value. Nothing bound in a round could be read after
  it, and a repeat with two ways out couldn't tell them apart.
- **`last: true`** on a block. It says where a block may sit, not where the
  flow goes.
- **Keeping the claim ref across a park** for the run that takes the item
  up. Nobody renews a lease an ended run holds (#709, #738), and the record
  already holds the item.
- **A claim-again step the team writes** at each resume node. Every park
  would repeat it, and one left out would run unclaimed.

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
- What a run that takes a park up does is in the organism, drawn: what the
  record carries, where the run starts, the worktree it makes again, when
  it gives up, and the claim it takes again. Blocks lose `parks` and
  `last`, and the compiler stops emitting a second copy of a flow for each
  park.
- Implement's hand-off tells the issue the pull request's body, read back
  by `pr.read`, whether or not its run parked, in place of the agent's
  summary on one path and "CI passed after the job that opened it ended"
  on the other. The implement scenarios, the one that reaches a second
  reading included, pin the new comment.
