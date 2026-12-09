---
title: Trust
description: The rules that keep committed flows from running code you haven't approved.
---

The daemon runs committed flows and steps unattended, so anyone who can change `.chernabog/` can run code on your machine. Four rules contain that.

1. **Default branch only.** Flows, steps and prompts are read from GitHub's default branch, never from the branch or worktree under work, so a pull request can't rewrite the flow that handles it. Every snapshot asks the remote which branch that is, so every machine reads the same one, and changing the default on GitHub moves them all without re-enrolling; no setting names it. The branch a flow's work targets is the flow's own `base` setting, which can be another branch, such as `develop`.
2. **Pinned dependencies.** What they import comes from `.chernabog/package.json` and its lockfile, installed without install scripts into the base branch's snapshot. Trusting the tree trusts those versions. Nothing resolves from the checkout's own `node_modules`.
3. **Explicit trust.** `chernabog trust` records the tree hash of the default branch's `.chernabog/`. When it changes after a pull, that repo starts no new runs until you review the diff and trust it again, as with `direnv allow`. Trusting restarts the daemon on the new config once nothing is executing. A tree restarts it once: if its flows then fail to load, the repo shows as `error` until `.chernabog/` changes again, and the daemon doesn't keep restarting on it.
4. **People decide.** `humanOnly` goes into every agent prompt. An unattended run whose change touches `humanOnlyPaths` goes to `auto:needs-human` instead of a pull request, and chernabog never merges a pull request that touches them, whoever opened it.

## Trusting a new tree automatically

When `.chernabog/package.json` reads packages from the repo's own tree (`chernabog.fromRepo`, as this repo does with `packages/sdk`), the trusted tree includes them, so every merge that changes one leaves the repo untrusted until you click Trust. A machine can opt in to trusting such a tree itself, in the repo's entry in machine config:

```yaml
repos:
  - repo: acme/widgets
    path: ~/code/widgets
    autoTrust:
      fromRepo: true
```

It is off unless set, and the repo entry's alone: a persona has no say in what the machine trusts. With it on, the daemon trusts the default branch's new tree only when **all** of these hold:

1. every changed path, between the commit you last trusted and the new head, is under a package that the **trusted** tree's `.chernabog/package.json` names in `chernabog.fromRepo`. A change to `.chernabog/` itself, or to the `fromRepo` list, waits for you;
2. each commit on the default branch since then (first-parent) was merged through a pull request that GitHub says one of this machine's `github:` personas merged (as `PullRequest.merge` does) and approved on its final head, and that carries `auto:ship`. A direct push, or a merge no persona approved, waits for you;
3. the trust record names the commit it was trusted at. A repo trusted before this setting existed needs one manual trust first; every trust after records it.

Any check that can't be completed (GitHub unreachable, history rewritten, the branch moved while it looked) falls back to waiting for you, never to trusting. The trust record says it was automatic and why, `daemon.log` has a line for it, and you get a desktop notification saying so. The decision is read from GitHub as the machine's implicit persona, and the daemon's `TrustRepoCommand` (the CLI's and the dashboard's trust) is unchanged.

**The threat this accepts:** code that agents wrote and other agents approved runs in spokes on your machine without a person reading it. If an agent's pull request is approved and merged by your own personas, it runs with your credentials. Turn it on only for a repo and personas you'd let ship code to your machine on their own judgment.

`humanOnlyPaths` holds back unattended pushes and merges, not a person's session. On [the hybrid path](/chernabog/recipes/human-initiated/) a person is in the session as the agent writes the change, so it pushes and opens its pull request whatever it touches; so does [`address-review`](/chernabog/recipes/address-review/), and a fix for red CI, on a pull request a person worked on. A person still merges it.

That matters because a pull request from a branch in the same repo runs its own `.github/workflows/`, with the repo's secrets, as soon as it's pushed, before anyone reviews it. A person who watched the change written has seen what will run. An unattended run has no one watching, which is why it keeps the check.

GitHub accepts a push that changes `.github/workflows/` only from a token with the `workflow` scope (Workflows write, for a fine-grained token or a GitHub App). `gh auth login` grants it; a `GH_TOKEN` you made yourself may not. Without it, the run goes to `auto:needs-human` and says the token lacks the scope. Add it with `gh auth refresh --hostname github.com --scopes workflow`, logged in as that account, or push the branch yourself.

Agents keep the permissions their own CLI config grants; Chernabog runs Claude Code in auto mode and doesn't widen them. See [Adapters](/chernabog/agents/adapters/#guarantees).
