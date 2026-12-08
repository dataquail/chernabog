---
title: Recipes
description: Complete flows from recipe packages, which a repo copies into its .chernabog/ as a flow document it owns and compiles, or, for a package's TypeScript flow, imports and runs from the package.
---

A recipe is a complete flow: its trigger, its steps in order and its endings, along with the prompts it renders. Every recipe in `@chernabog/recipes` is an **organism**: a [flow document](/chernabog/flows/documents/) written over the SDK's atoms and the package's [molecules](/chernabog/flows/documents/#molecules), which a repo copies and compiles. A recipe package may also ship a TypeScript flow, written from the [SDK's blocks](/chernabog/flows/sdk/). Recipes come in **recipe packages**, npm packages a repo installs in its `.chernabog/`. Chernabog's own are [`@chernabog/recipes`](https://www.npmjs.com/package/@chernabog/recipes). A company can publish its own package and share it across its teams. It works exactly the same way, and [Writing a recipe package](/chernabog/recipes/packages/) says how.

| Recipe | What it does |
| ------ | ------------ |
| [`implement`](/chernabog/recipes/implement/) | Implements the oldest `auto:eligible` or `auto:ship` issue unattended, and asks a reviewer from the pool once its pull request is green |
| [`review`](/chernabog/recipes/review/) | Reviews a pull request whose review is requested of the persona; an approval merges an `auto:ship` pull request |
| [`re-review`](/chernabog/recipes/re-review/) | Reviews again when asked, in its own review session; approves, or hands the pull request to a person |
| [`address-review`](/chernabog/recipes/address-review/) | Answers a review that requests changes on the persona's own pull request, in the session that wrote it |
| [`resolve-conflicts`](/chernabog/recipes/resolve-conflicts/) | Merges the base into the persona's own pull request when it conflicts, resolves the conflicts, and asks an approving reviewer to look again |
| [`land`](/chernabog/recipes/land/) | Merges the persona's own `auto:ship` pull requests that the team's reviewer App approved, since the App never merges |
| [`plan`](/chernabog/recipes/plan/) | Turns an `auto:plan` spec issue into an epic of sub-issues, linked by what blocks what, once a person approves the agent's plan |
| [`epic`](/chernabog/recipes/epic/) | Works through an `auto:epic` issue's tasks as pull requests, each stacked on the branch of the task it builds on, and parks between changes to its layers |
| [`human-initiated`](/chernabog/recipes/human-initiated/) | The hybrid path: `chernabog start <issue>` opens a session with a person, then opens the pull request and asks for a review |
| [`post-merge`](/chernabog/recipes/post-merge/) | Watches CI on the merge commit of the persona's merged pull request, and files an `auto:eligible` follow-up issue when it goes red |
| [`triage`](/chernabog/recipes/triage/) | Diagnoses the repo's runs that ended badly on the daemon, and writes an issue per root cause: queued for `implement`, for a person, or closed as intended or known |

The first five are the [review loop](/chernabog/work/flows/): together, they take an issue to a reviewed pull request through GitHub's own review requests.

## Copy or import

A repo chooses, flow by flow, who owns each one:

- **Copy** a recipe, and the repo owns it. An organism is written to `.chernabog/documents/<name>.yaml`, with its prompts beside it, and compiled to `.chernabog/flows/<name>.ts`: edit the document and `chernabog recipes compile` it again. A TypeScript recipe is written to `.chernabog/flows/<name>.ts`, which is then the repo's code. This is the default, and it needs no config.
- **Import** a TypeScript recipe, and the team that publishes the package owns it. An organism can't be imported: it is the team's file, whose molecules a package update reaches instead (`recipes update`). `config.yaml` names it with `flows.<name>.from`, there's no file in `flows/`, and the flow runs straight from the package, on the repo's SDK and the binary's core. A new version of the package reaches every repo that imports from it.

```yaml
# .chernabog/config.yaml
flows:
  deploy:
    from: "@acme/chernabog-recipes/deploy"
```

A flow that has both a `from` and a file in `flows/` is an error, not a quiet pick of one.

Recipes are named `<package>/<recipe>`, such as `@acme/chernabog-recipes/deploy`. A bare name, such as `review`, means `@chernabog/recipes`.

## Choosing recipes

`chernabog init` adds `@chernabog/recipes` to `.chernabog/package.json`, at the newest version that supports the repo's SDK, and installs it. It then lists the recipes, each with its description and a link to its page here, and copies the ones you pick. Piped, it copies only the ones `--recipes` names:

```bash
chernabog init --recipes implement,review,re-review,address-review,resolve-conflicts
```

`init` and `recipes add` need the package installed, and the binary keeps no copy of the recipes. Without network access, `init` fails and says what to install.

Later, in a repo that's already set up:

```bash
chernabog recipes list                       # each installed package's recipes: ✓ copied, → imported
chernabog recipes add human-initiated        # copy one more; with none named, asks which
chernabog recipes add @acme/chernabog-recipes/deploy
chernabog recipes add --import @acme/chernabog-recipes/deploy   # import a TypeScript one instead
```

Copying writes the recipe's document, or its flow, and the prompts it renders when the repo doesn't have them, then compiles the documents. It never overwrites a file: a flow already there under the recipe's name is kept, an organism's document isn't copied beside it to compile over it, and the command says so. It also records, in `.chernabog/package.json` under `chernabog.copied`, which package and version each file came from.

Importing writes `flows.<name>.from` and moves the package to `dependencies` in `.chernabog/package.json`, since a snapshot installs only those. A package you only copy from can stay in `devDependencies`.

Commit the changes, `.chernabog/bun.lock` included, merge them, and `chernabog trust` the repo. Then `chernabog enroll` chooses which personas run the flows.

A repo with no flows isn't enrolled: `init` says so, and enrolls it once a recipe or a flow of your own is there.

## A company's package, from a private registry

A company's recipe package is installed like any other: `bun add -d @acme/chernabog-recipes` in `.chernabog/`. Registries and auth come from `.chernabog/.npmrc`, so a private registry needs nothing of chernabog's:

```ini
# .chernabog/.npmrc
@acme:registry=https://npm.acme.example/
//npm.acme.example/:_authToken=${ACME_NPM_TOKEN}
```

`recipes list` then shows its recipes beside `@chernabog/recipes`'.

## Keeping up with a recipe

A copied recipe doesn't change on its own. Two commands bring over what the package changed:

- **`chernabog recipes diff`** shows how each copied file differs from the version of the recipe it came from: the repo's own edits. A file from before versions were recorded is compared with the version installed. Name recipes, as in `chernabog recipes diff review re-review`, to compare only those.
- **`chernabog recipes update`** moves each recipe package to its newest version that supports the repo's SDK, then brings each copied file along. A file you haven't edited is replaced. An edited one is merged 3-way, from the version it was copied from, so your edits stay. Where you and the package changed the same lines, the file gets conflict markers and the command says so. It writes to the working tree only and commits nothing. Review the changes, resolve any conflicts, and merge them.

An imported flow needs no update of its own: it runs whatever version of the package `.chernabog/bun.lock` pins. `recipes update` moves that pin too, and each major of a package whose [molecules](/chernabog/flows/documents/#majors) your flow documents use, within the major, then compiles the documents again.

`chernabog recipes upgrade` is for a new SDK. It moves the repo to the SDK released with this binary and pins its core, then updates the copied recipes to the newest versions for that SDK. See [Versions](/chernabog/operate/versions/).

### A repo baked before recipes were packages

Before `@chernabog/recipes`, the binary baked the recipes itself, so such a repo's `.chernabog/` has no recipe package installed, and `recipes diff`, `update` and `upgrade` can't tell its flows from hand-written ones; `diff` and `upgrade` say so. Its flows are TypeScript, and the recipes are organisms now, so there is nothing to compare them with: they keep running as the repo's own. Run `chernabog init` once in its checkout. It installs `@chernabog/recipes` in `.chernabog/` and overwrites nothing; when it asks which recipes to copy, pick none. Then move each flow to its organism as [Moving from the TypeScript recipes](#moving-from-the-typescript-recipes) says, when you choose to. Commit `.chernabog/`, `bun.lock` included, merge it, and `chernabog trust` the repo.

## Overriding a prompt of an imported flow

An imported flow's prompts are looked up in layers: the repo's `.chernabog/prompts/<name>.md` first, then the package's, then the SDK's default. Its steps are found the same way, in `.chernabog/stages/` before the package's. To change one prompt, write your own `.chernabog/prompts/<name>.md` and the flow keeps running from the package.

### Moving from the TypeScript recipes

`@chernabog/recipes` shipped its recipes as TypeScript flows before they were organisms. A repo that copied one keeps running its copy: chernabog doesn't touch it, and the SDK keeps what it calls. To move to an organism, delete `.chernabog/flows/<name>.ts` and `chernabog recipes add <name>`, which copies the document and compiles it, then move your edits into the document. A repo that imported one (`flows.<name>.from`) no longer loads once the package it pins is updated past them: copy the organism instead, and remove the `from`.

## Ejecting an imported flow

To diverge from the central version, eject the flow:

```bash
chernabog recipes eject deploy
```

This copies the flow into `.chernabog/flows/deploy.ts`, along with its prompts and steps (a prompt you overrode is kept). It records the version they came from and removes the `from`. The flow keeps running under the same name and settings, and from then on it's a copy: `recipes diff` shows your edits, and `recipes update` merges the package's later changes into them.

## Changing a copied recipe

A copied organism is the repo's [flow document](/chernabog/flows/documents/): change its steps in `.chernabog/documents/<name>.yaml` and compile it again. A copied TypeScript recipe is a flow like any other, so [Writing flows](/chernabog/flows/flows/) and [Composing flows](/chernabog/flows/composing/) apply. Two things to keep in mind:

- **Step names are journal keys.** A run in flight resumes by the names of the steps it finished, such as `claim`, `local-gate-1` or `review-2`. Renaming a step, or passing it a different `id`, makes a resumed run do that step again. Upgrading the SDK never renames them.
- **The trigger is policy too.** Each recipe's trigger is written out in the file: which labels queue an issue, which pull requests a persona reviews, what a person has (`auto:needs-human`). Change it there.
