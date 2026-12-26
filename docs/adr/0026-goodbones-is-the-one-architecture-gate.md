# 26. goodbones, a released binary, is the one architecture gate

Status: accepted, 2026-12-23. dataquail/goodbones#291. Supersedes, in decision
8 of [ADR 1](0001-ddd-use-cases-and-ports.md), how goodbones runs, and the
consequence of [ADR 9](0009-the-hexagons-remaining-stereotypes.md) that a file
that drifts from its stereotype fails `bun run lint`. That goodbones enforces
the layering stands. Amended 2026-12-26 for goodbones 0.4.0: JavaScript and
declaration files are held to the policy again.

## Context

ADR 1 had goodbones enforce the layering twice: its oxlint plugin in
`bun run lint`, a file at a time, and its `architecture` CLI for the graph
rules and ratchets. goodbones is now one binary, released on GitHub, and its
npm packages and oxlint plugin are gone.

## Decision

1. **`goodbones check`, in `bun run lint:architecture`, is the whole gate** for
   `architecture.yaml`. The pre-commit hook, CI and the local gate run it.
   `bun run lint` knows nothing of the policy.
2. **The version is pinned in `package.json`'s `prepare`**, which installs the
   binary into `node_modules/.bin` with goodbones' own script, committed
   unchanged as `scripts/install-goodbones.sh`.
3. **What the binary doesn't read is a known gap, not worked around here.**

## Consequences

The plugin judged every file oxlint visited. The binary judges what it walks
under the four roots (`src`, `packages`, `test`, `scripts`), as the old CLI
did. So nothing holds these to the policy any more:

- **`.js`, `.jsx`, `.mjs` and `.d.ts` files**, even in a folder that admits
  only named files
  ([goodbones#317](https://github.com/dataquail/goodbones/issues/317)).
  **Amended (goodbones 0.4.0): these are judged again**, as TypeScript is, and
  so are `.cjs`, `.d.mts` and `.d.cts`. One that a committed `.gitignore`
  names is still left out, even if git tracks it
  ([goodbones#335](https://github.com/dataquail/goodbones/issues/335)).
- **Files in a folder named `build`, `.next` or `storybook-static`**, at any
  depth ([goodbones#330](https://github.com/dataquail/goodbones/issues/330)).
  It skips `dist` and `coverage` too, but git ignores those here, so oxlint
  never read them either.
- **Files outside the four roots**: `.chernabog/flows/security.ts` today, and
  any flow written there by hand later. The repo-wide bans reached them. Adding
  the file as a root fails on a clean tree, since no structure or graph rule
  covers it: it takes a policy change, which is a person's to decide.

When this was decided, no tracked file under the four roots was in the first
two groups.
