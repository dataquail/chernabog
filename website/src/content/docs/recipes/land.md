---
title: land
description: The land recipe, which merges the persona's own auto:ship pull requests that the team's reviewer App approved.
---

```bash
chernabog recipes add land
```

An [organism](/chernabog/flows/documents/): copying it writes `.chernabog/documents/land.yaml`, which `chernabog recipes compile` turns into `.chernabog/flows/land.ts` and the modules of the [molecules](/chernabog/flows/documents/#molecules) it uses.

The team's reviewer App (`app:reviewer` in `reviewers:`, see [GitHub Apps](/chernabog/reference/configuration/#github-apps)) reviews pull requests but never merges them: it may change nothing but phase records. So the author lands what the App approved. A repo whose pool is only people doesn't need this flow, because their review run merges an approved `auto:ship` pull request, as before.

**Picks up** an open pull request the persona opened that carries `auto:ship`, whose [phase](/chernabog/operate/progress/) is `approved` by a reviewer App on its current head (`PullRequest.approvedToLand`). The work is keyed `land-pr-<n>`. A pull request that another run owns, or that a person has, is left alone. A merge one of its runs held is offered again once CI on the base is no longer red.

**Runs as** the author: the author App, `flows.land.as: author`, in CI, or the persona that opened the pull request.

## Its steps

1. `PullRequest.shipping` reads `auto:ship` once.
2. `PullRequest.waitingOnLayer`: a layer of a stack waits for the layer below, which its epic run lands.
3. `PullRequest.mergeHolding(pr, { method: "squash" })` merges through `PullRequest.merge`'s checks, which wait for pending checks on the head and hold while CI on the base is red (`holdMergesOnBrokenBase`). A merge refused because the pull request conflicts with its base is left for [`resolve-conflicts`](/chernabog/recipes/resolve-conflicts/). Any other refusal goes to a person, labelled `auto:needs-human`.
