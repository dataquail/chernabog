---
title: Configuration
description: Every key in the repo and machine config layers.
---

| Layer    | File                              | Committed | Owns                                       |
| -------- | --------------------------------- | --------- | ------------------------------------------ |
| Repo     | `.chernabog/config.yaml`          | yes       | what work gets done, and how               |
| Machine  | `~/.config/chernabog/config.yaml` | —         | accounts, budget, limits, and for each enrolled repo which flows run as each persona, when, and with which account |

Later layers override earlier ones key by key, with three exceptions: a repo can never raise machine limits, the [launcher](/chernabog/agents/launchers/#who-chooses) is a person's choice within the repo's `allowedLaunchers`, and the [sandbox](#sandbox) is a person's choice within the repo's `allowedSandboxes`. `init` writes `config.schema.json` beside the YAML for editor autocomplete, and `rehearsal.schema.json` for [scenarios](/chernabog/flows/rehearsing/). Unknown keys fail the repo.

Durations are `<n> <unit>`: `90 minutes`, `6 hours`, `2 days`. Hours are `HH:MM-HH:MM`, local time, and may wrap midnight.

## Repo

| Key                | Default                    | Meaning                                                                  |
| ------------------ | -------------------------- | ------------------------------------------------------------------------ |
| `baseBranch`       | `main`                     | branch flows are read from and pull requests target                       |
| `settings`         | none                       | settings every flow shares, such as the reviewer pool or the local gate; see [Flow settings](#flow-settings) |
| `schedule`         | spread across the hour     | cron for every flow but [manual ones](/chernabog/flows/flows/#manual-flows) |
| `agent`            | the account's              | adapter that implements                                                   |
| `launcher`         | `headless`                 | the team's default launcher                                               |
| `allowedLaunchers` | any                        | launchers a person may choose                                             |
| `sandbox`          | `none`                     | the team's default [sandbox](#sandbox): `none`, `docker` or `podman`      |
| `allowedSandboxes` | any                        | sandboxes a person may choose                                             |
| `runners`          | anyone                     | GitHub logins `enroll` offers the flows to; see [Runners](#runners)      |
| `announcePhases`   | `true`                     | announce each [phase advance](/chernabog/operate/progress/#announcing-each-advance) with a `repository_dispatch` of `chernabog-phase`, which starts the repo's CI workflow; `false` sends none |
| `flows.<flow>`     | —                          | `enabled` (the default `enroll` offers), `schedule` (an error for a manual flow), `concurrency`, `agent`, `agents`, `runners`, `assignee`, `reviewRequested` for one flow; see [Agents by role](#agents-by-role) and [Routing by assignee and reviewer](#routing-by-assignee-and-reviewer) |
| `flows.<flow>.settings` | —                     | the flow's own settings, over `settings`; see [Flow settings](#flow-settings) |
| `flows.<flow>.as`  | none                       | which of the team's GitHub Apps (`apps`) the flow acts as in CI: `author` or `reviewer`; see [GitHub Apps](#github-apps) |
| `flows.<flow>.from` | —                         | Run this flow from a recipe package installed in `.chernabog/` (in `package.json`'s `dependencies`), as `"<package>/<recipe>"`, instead of a file in `flows/`; see [Copy or import](/chernabog/recipes/#copy-or-import). A flow with both is an error |
| `apps.author`, `apps.reviewer` | none           | the team's GitHub Apps, each as `{ id, slug }`; see [GitHub Apps](#github-apps) |
| `limits.eventTickMin` | `30 seconds`            | the least time between two [event ticks](/chernabog/operate/daemon/#ticks-on-events) of one persona's flow |
| `limits.validityEvery` | `5 minutes`           | how often the daemon asks each run in flight whether its work item is [still valid](/chernabog/flows/flows/#work-that-goes-away) |
| `limits.leaseTtl` | `12 hours`                   | how long a run's [claim](/chernabog/operate/daemon/#leases) lasts unless its daemon renews it, while the run executes |
| `limits.parkedLeaseTtl` | none                   | deprecated, and has no effect: a parked run [ends](/chernabog/operate/daemon/#runs-that-park) at its park |
| `limits.leaseRenewEvery` | `30 minutes`          | how often the daemon renews the leases of its runs in flight: their claim refs, and any [marker that is a lease](/chernabog/flows/sdk/#markers) |
| `ci.flows`         | none                       | the flows that run on GitHub Actions: the plan job, [`chernabog ci plan`](/chernabog/work/commands/#ci-plan), runs their triggers and starts a run job for each item it would start. Flows not named keep running only on a daemon. `chernabog init` and [`chernabog ci workflow --write`](/chernabog/work/commands/#ci-workflow) write the workflow from it |
| `ci.maxParallel`   | `1`                        | the most run jobs at once, across every flow: the run job's `strategy.max-parallel` |
| `ci.schedule`      | `17 */3 * * *`             | when the sweep runs, as cron in UTC: it plans across every item, for what a dropped event missed. Pick an odd minute: GitHub drops scheduled runs under load, most on the hour |

`launchers` is refused here: only machine config defines launcher commands.

### Sandbox

`sandbox` says where agent sessions run: `none` runs them on the host, as the person; `docker` and `podman` are meant to run each one in a container built from the repo's image ([ADR 24](https://github.com/dataquail/chernabog/blob/main/docs/adr/0024-local-sessions-run-in-a-sandbox.md)). It is chosen the way the [launcher](/chernabog/agents/launchers/#who-chooses) is, and independently of it: the repo's entry in machine config (or its persona's), then machine config's own `sandbox`, then the repo's, then `none`. A choice outside the repo's `allowedSandboxes` fails the repo with a config error naming the layer that chose it, and so does a name other than those three. So a team that requires a container writes `allowedSandboxes: [docker, podman]`, and each person picks the runtime they have.

[Sandbox](/chernabog/operate/sandbox/) is the guide: what it protects against and what it doesn't, installing Docker or Podman on macOS and Linux, writing the image, the Claude token and what `doctor` checks. This section is the reference.

The chosen sandbox goes in each interactive session's launch spec. A session whose sandbox can't start is refused, saying why, and never falls back to running on the host.

With `docker` or `podman`, `chernabog __launch` runs Claude with `<runtime> run -it --rm --init` in the foreground of the launcher's terminal, so Orca and tmux show its TUI as before, and closing the terminal removes the container. Each container is labelled with its run and session (`chernabog.run`, `chernabog.session`): `chernabog cancel` removes a run's containers by that label, all but those of the sessions it leaves open, and the daemon removes any a killed `__launch` left behind once its run has ended. Nothing removes a container by name. Only the worktree and the repo's common git dir are mounted, read-write at their host paths (the common dir's `config` and `hooks/` read-only), with a Claude config dir of the session's own; nothing else of your home. The container gets exactly the session's environment, each variable passed by name so no value is on a command line, and reaches chernabog at `host.docker.internal` or `host.containers.internal`. That environment holds two credentials and no others: the account's Claude token, as `CLAUDE_CODE_OAUTH_TOKEN`, and the persona's `GH_TOKEN` (for the implicit persona, `gh`'s own login's). None of your own variables reach it, and neither token goes in the image. A container can't read the macOS Keychain, so each Claude account a sandboxed repo runs needs a token from `claude setup-token`, which [`chernabog accounts set-token <account>`](/chernabog/work/commands/) keeps for it: `claude setup-token | chernabog accounts set-token work`, or paste it when asked. A session whose account has none is refused, saying so. Commits come out as you: rootless Podman runs with `--userns=keep-id`, Docker as your uid and gid.

The image is the repo's own, built from `.chernabog/sandbox/Dockerfile` (which [`chernabog sandbox init`](/chernabog/work/commands/) writes) with the runtime the sandbox names, as the copy on the default branch has it: an agent that edits the Dockerfile in its worktree doesn't change its own sandbox until the change is merged and trusted. Chernabog builds it before a session, passing your uid and gid as `AGENT_UID` and `AGENT_GID`, and tags it `chernabog-sandbox/<owner>-<name>:<hash>`, the hash of every file in `.chernabog/sandbox/` and those ids. So the first session builds it, later ones reuse it, and a change to the directory builds a new one. A build that fails refuses the session, quoting the build's error, with the last 200 lines of its output in the run's log; a repo with a sandbox but no Dockerfile is refused, pointing at `chernabog sandbox init`. Old tags aren't removed: `<runtime> image prune` or `<runtime> rmi` clears them.

For now:

- Claude runs sandboxed only under a launcher (orca, tmux or your own), and headless Claude refuses; opencode and custom adapters refuse too;
- a session is refused when `<runtime> info` fails, the runtime missing or not running.

`chernabog doctor` checks the same things ahead of time, for each repo with a sandbox, and says how to fix each one that fails: that the runtime is installed and `<runtime> info` answers; on macOS, that Podman's machine (or Docker's VM) is running and shares the folders the repo's worktrees and its git dir live in; that `.chernabog/sandbox/Dockerfile` is on the default branch and the image builds (doctor builds it, as a session would, so a later session reuses it); that a container from the image reaches chernabog's session API at `host.docker.internal` or `host.containers.internal` (doctor opens a listener of its own as the daemon does, and asks it from the container with `curl`); and that each Claude account a sandboxed session signs in with has its token.

Codex runs headless, so a sandboxed Codex call is `<runtime> run -i --rm --init` with the prompt on stdin, under any launcher, with the same mounts, labels and user as Claude's, and a `CODEX_HOME` of the session's own in place of Claude's config dir. Codex's own workspace sandbox is off in there (`sandbox_mode="danger-full-access"`): it tends to fail nested in a container, and the container is the sandbox. Its environment holds the persona's `GH_TOKEN` and the account's ChatGPT login, the `auth.json` that `codex login` keeps in the account's `CODEX_HOME` on this machine, passed by name and written into the session's `CODEX_HOME` as the container starts, then removed when the call ends. A login Codex refreshes in the container is written back to the account's, since the old refresh token stops working. An account with no ChatGPT login there (an API key's, or one kept in the keyring) is refused, saying how to make one. The image needs `codex` and `sh` on its `PATH`.

```yaml
# .chernabog/config.yaml
sandbox: podman
allowedSandboxes: [docker, podman]
```

### Flow settings

The engine's settings are the ones above. Everything else is a flow's: each flow declares the settings it reads with a schema (`defineFlow({ settings })`), and the repo sets them under `settings:`, for every flow that declares a key, or under `flows.<flow>.settings`, for one flow. A person can override them for a persona in machine config, under the repo entry's (or the persona's) `flows.<flow>.settings`. The layers merge key by key, in that order, and a key two layers give as an object, such as `labels`, merges one level down. A flow's settings are checked against its schema when the flow loads, and one it refuses fails the repo, like any other config error. `config.schema.json` describes each flow's settings from its schema: `init` and `chernabog recipes add`, `update` and `upgrade` rewrite it.

The SDK's blocks read these shared settings, which the recipes declare:

| Setting            | Default                    | Meaning                                                                  |
| ------------------ | -------------------------- | ------------------------------------------------------------------------ |
| `install`          | none                       | command run in each fresh worktree; `null` for none                       |
| `localGate`        | `[]`                       | commands a change must pass before its pull request opens                |
| `localGateRounds`  | `5`                        | times the agent is sent back for a failing local gate, in one session     |
| `ciRounds`         | `5`                        | times it is sent back for red CI, in one session                          |
| `freshAttempts`    | `1` (a flow setting)       | times the agent starts over in a fresh session, told what failed and what was tried, once those rounds are spent, before a person is asked |
| `ciTimeout`        | `2 hours`                  | wait for CI to finish                                                     |
| `ciGates`          | `required`                 | the checks that must pass: those the base branch requires (every check when it requires none, or GitHub won't say), or `every` check. Check runs and commit statuses alike |
| `ciOptionalFailures` | `hold`                   | whether a failing check that doesn't gate still makes CI red, so a fix starts and nothing merges (`hold`), or is left alone (`ignore`) |
| `reviewers`        | none                       | the reviewer pool, by GitHub login; see [Reviewers](#reviewers). Set it under `settings:`, since the flows that ask for reviews and the ones that review share it |
| `reviewRounds`     | `1`                        | re-reviews of one pull request before `re-review` hands it to a person (`auto:needs-human`) |
| `holdMergesOnBrokenBase` | `false`              | hold the merge of an approved pull request while CI on its base branch is red: the newest completed push run of a workflow there failed. The run parks, its step showing `holding merge: CI failing on main`, and merges once the base is green again, rather than going to a person. A run still in progress changes nothing, and a base with no CI is never red. The fix for a [`post-merge`](/chernabog/recipes/post-merge/) follow-up still merges. With it on, `review` and `re-review` read the comments of every open `auto:ship` pull request on each tick, per persona, to find held runs, which a repo with many open ones may notice in its API use |
| `mergeHoldTimeout` | none                       | how long a held merge may wait, such as `1 day`, before it goes to a person (`auto:needs-human`); none waits as long as the base stays red |
| `humanOnly`        | `[]`                       | decisions the agent must stop for; in every prompt. A flow's add to the repo's and the machine's |
| `humanOnlyPaths`   | `[".github/**"]`           | globs an unattended run's change must not touch, which then goes to `auto:needs-human`; chernabog never merges a change to them. A person's [hybrid](/chernabog/recipes/human-initiated/) session may push one ([Trust](/chernabog/operate/trust/)) |
| `notes`            | `[]`                       | repo facts the agent should know                                          |
| `labels.<key>`     | `auto:*`, and `hybrid`     | rename a [label](/chernabog/work/flows/#labels). Set it under `settings:`, so every flow that shares a label uses one name |
| `board`            | none                       | `{ projectNumber, readyStatus, inProgressStatus }`: queue only issues whose project Status is `readyStatus`. Set it under `settings:` |
| `planNodes`        | `12`                       | tasks one plan may hold, its verify task aside ([`plan`](/chernabog/recipes/plan/)) |
| `planRounds`       | `2`                        | times the agent is sent back for a plan that fails its checks             |
| `stackDepth`       | `4`                        | the most layers one stack of an epic's tasks may hold before the epic waits for its bottom to merge |

```yaml
# .chernabog/config.yaml
settings:
  reviewers: [alice, data-quail]
  localGate: [bun run check, bun test]
flows:
  implement:
    settings: { ciRounds: 5 }
  release:
    settings: { promoteFrom: develop } # a setting of the repo's own release flow
```

A recipe of your own declares its settings beside the SDK's it uses, and reads them typed; see [Settings](/chernabog/flows/sdk/#settings).

The keys these replaced still load until core's next major, and a flow's settings fall back to them: `install`, `localGate`, `humanOnly`, `humanOnlyPaths`, `notes`, `labels`, `board`, `reviewers` and `limits.localGateRounds`, `ciRounds`, `reviewRounds`, `ciTimeout`, `planNodes`, `planRounds` and `stackDepth` at the top of `config.yaml`. `limits.staleAfter` still loads too, but no SDK block reads it. `reviewTrigger` still loads, and does nothing.

### Runners

`runners` names the GitHub logins who run the repo's flows by default; `flows.<flow>.runners` names them for one flow, over the repo's. Like `flows.<flow>.enabled`, it's a default, not a gate: `chernabog enroll` offers a flow among each persona's defaults only when the team doesn't turn it off and its runners, if any, include that [persona](#github-personas)'s login, or, without personas, this machine's `gh` login. What runs is what the repo's entry in machine config [lists](#which-flows-run).

It's coordination, not access control: whoever enrolls the repo can still pick a flow, for instance to cover for a runner who is away. Claims are race-safe without it: two machines never implement the same issue.

```yaml
# .chernabog/config.yaml
runners: [alice]
flows:
  review: { runners: [alice, bob] }
```

### Personas

`personas` names the GitHub logins Chernabog acts as in the repo. It is the only place that says who the repo's personas are: every machine and every CI job checks the writer of an item's [progress record](/chernabog/operate/progress/#records-a-source-wont-act-on) against it, and `chernabog progress backfill` and `progress anomalies` read the repo as these logins. Machine config's [`github:`](#github-personas) only maps a persona to its credentials. Unset, the repo has no personas: a record is trusted from a run or an observer only.

```yaml
# .chernabog/config.yaml
personas: [chernabog-author, chernabog-reviewer]
```

### Reviewers

`reviewers`, a [flow setting](#flow-settings), names the team's reviewer pool: people by GitHub login, and the team's reviewer App as `app:reviewer` (see [GitHub Apps](#github-apps)). Once a pull request's CI is green, `implement` asks one of the people, at random, to review it, never the pull request's author. The `review` flow then runs as that persona, and `re-review` when it's asked again; see [the review loop](/chernabog/work/flows/#the-reviewer-pool). The App is never asked, since GitHub can't ask an App for a review: it reviews through its own `chernabog review` check. With only the App in the pool, no one is asked. Without a pool, or with only the author in it, the pull request is labelled `auto:needs-review` for a person.

On the automated path, an `auto:ship` pull request, the approving reviewer merges, so every login in `reviewers` needs write access to the repo. `chernabog doctor` checks it for each reviewer this machine acts as, from `github:` in machine config.

A review request for a login this machine doesn't act as waits for the machine that does. Nothing fails, so the recipes say so instead, through what a flow can tell chernabog; a flow of your own that tells it nothing gets no warnings:

- `doctor` warns, for each persona that runs a recipe that opens pull requests (`implement`, `human-initiated`, `epic`: they include the SDK's `Review.poolCheck`), when no one in the pool but that persona is a login under `github:` here: `pull requests authored as alice go to data-quail, which this machine doesn't act as; they wait until another machine reviews them`; or when those that are run no flow that reviews here (one that includes `Review.reviewerCheck`, as `review` and `re-review` do, whatever you name them). It also warns when a persona runs `review` without a seat in the pool. These are warnings, since a teammate's machine may serve that login.
- `status` lists, under the `review` flow, the open pull requests its trigger says wait on such a login: `waiting: pr-73 waits on data-quail (not on this machine)`. One drops off once that review is in.

```yaml
# .chernabog/config.yaml
settings:
  reviewers: [alice, data-quail]
```

### GitHub Apps

`apps` names the team's GitHub Apps, which CI acts as instead of a person's token: `author`, which writes the code, and `reviewer`, which reviews it. Each is `{ id, slug }`, and acts on GitHub as its bot, `<slug>[bot]`. [`chernabog ci apps`](/chernabog/work/commands/#ci-apps) makes them. Each flow names the App it acts as with `as`, and a reviewer pool names the reviewer App as `app:reviewer`. Each App's bot must be in [`personas`](#personas) too, since that list is the only place that says who the repo's personas are, and a record a bot writes is trusted only from one of them. An App whose bot `personas` doesn't list, or a flow's `as` or a pool's `app:<role>` that names a role `apps` has no App for, is a config error.

```yaml
# .chernabog/config.yaml
apps:
  author: { id: 5714322, slug: chernabog-author }
  reviewer: { id: 5714350, slug: chernabog-review }
personas:
  - chernabog-author[bot]
  - chernabog-review[bot]
settings:
  reviewers: [app:reviewer, alice]
flows:
  implement: { as: author }
  review: { as: reviewer }
```

A persona in machine config whose login is the reviewer App's bot, `chernabog-review[bot]`, holds a seat in a pool that names `app:reviewer`. A repo without `apps` runs as before, as personas.

The `review` flow, run as the reviewer App, finds its own work, since no pull request can ask it. It reviews an open pull request when either:

- its CI is green and its head has no `chernabog review` check from the App, or
- a person added the `chernabog:review` label (`labels.review` renames it).

It never reviews a pull request the App opened, or one a person has. The run sets its check to in progress and takes the label off. It then posts a real review as a person reviewer's run does, and completes the check: `success` for an approval, `action_required` for changes asked. A review that fails leaves the check failed, and the label asks for the review again. No CI verdict counts the check, so a branch rule may require it to merge.

### Agents by role

`flows.<flow>.agent` sets the adapter for a whole flow. `flows.<flow>.agents` names adapters by role, for a flow whose steps play different parts, such as one that implements with Claude and reviews with Codex:

```yaml
# .chernabog/config.yaml
flows:
  review:
    agents: { reviewer: codex }
  re-review:
    agents: { reviewer: codex }
```

A step given a role, as in `Review.round(pr, 1, { role: "reviewer" })`, runs with that role's adapter. A step with no role, or a role the flow doesn't name, falls back to the flow's `agent` and then the repo's. The repo's entry in machine config can override one role and keep the team's others, with `flows.<flow>.agents`, or with `roles`, which picks an [account](#roles) for the role and so its agent. Each adapter runs under that agent's account in machine config.

### Routing by assignee and reviewer

Routing is a flow's choice, not the engine's: a flow's trigger may leave an item for another persona or machine, saying why, and the engine starts none of those here. Claims, not routing, keep two runs off one item; routing only says who would rather start what. A flow can route by anything it reads (a label, a path, a team, a board column) by setting the item's `elsewhere` to the reason. A flow that routes nothing starts every item its trigger reports.

The bundled recipes route with the SDK's `Routing` block, by the settings `assignee` and `reviewRequested` under `flows.<flow>.settings`. They work like GitHub's `assignee:` and `review-requested:` search qualifiers. Each takes one value or a list:

- `@me`: the GitHub login of the [persona](#github-personas) the flow runs as, or for the implicit persona, whoever its `gh` token belongs to
- a login, such as `alice`
- `none`: nobody

An item starts if anyone on the list matches. When a flow sets both filters, an item must pass both. Logins are compared case-insensitively.

`implement`, `plan` and `epic` route issues by their assignees. `review`, `re-review` and `address-review` route pull requests by their assignees and requested reviewers; their triggers already take only pull requests that request the review of the persona they run as, or, for `address-review`, that it wrote, so they need no filter. Teams requested as reviewers don't count, so a pull request that only requests a team has no requested reviewers. A custom flow routes with `Routing.route(item, { assignees, reviewers })` in its trigger, and declares `...Routing.Settings.fields` in its settings schema.

Items a flow leaves are left for others. `status` lists them with the flow's reason (`left for others: issue-12 (assignee: alice)`) and the live view counts them. When nothing else is queued, the tick's skip reason is `only work for others: …`. A run already going still hears about its item. Naming an item, as in `chernabog run implement --item issue-12`, runs it here whoever it's for.

Whether the flow runs for a persona at all is decided first, by its [flows](#which-flows-run) in machine config. An issue assigned to someone the flow is off for waits until they turn it on. The claim branch still keeps two machines from implementing the same issue.

```yaml
# .chernabog/config.yaml
flows:
  implement:
    settings: { assignee: ["@me", none] }   # my issues, and unassigned ones
  review:
    settings: { reviewRequested: "@me" }    # pull requests requesting my review
```

Both can go in a flow's settings in machine config too. Use them to take only your own work, to cover for a teammate (`assignee: alice`), or set `null` to clear the team's filter. Quote `"@me"` in YAML, since a bare `@` can't start a value. The old `flows.<flow>.assignee` and `flows.<flow>.reviewRequested` keys are deprecated: until core's next major the binary gives them to the flow as these settings, and the flow's own settings win over them.

```yaml
# .chernabog/config.yaml
baseBranch: main
install: pnpm install --frozen-lockfile
localGate: [pnpm lint, pnpm test]
humanOnlyPaths: [.github/**]
flows:
  review: { agent: codex }
limits: { reviewRounds: 2 }
```

## Machine

| Key                     | Default      | Meaning                                                           |
| ----------------------- | ------------ | ----------------------------------------------------------------- |
| `github.<login>`        | —            | a GitHub persona this machine acts as, written by `chernabog setup`; see [GitHub personas](#github-personas) |
| `github.<login>.token`  | gh's login   | where the persona's token comes from: `gh`, `{ env: NAME }` or `{ app: { id, installation, key } }`; see [GitHub personas](#github-personas) |
| `accounts.<name>`       | `work`, on `~/.claude` | `configDir`, `expectedEmail`, `oauthTokenEnv`, `usageGate` (`none` to run ungated), `agent` (default `claude`); `chernabog setup` adds them |
| `usageGate`             | see [the gate](/chernabog/agents/usage-gate/) | all four thresholds, or none            |
| `concurrency`           | `1`          | runs at once on this machine; caps every repo and flow            |
| `quietHours`            | none         | start no runs within these hours                                  |
| `events`                | `{ local: true, notifications: false }` | which [events](/chernabog/operate/daemon/#ticks-on-events) tick flows sooner than cron; `github.<login>.events` overrides it for one persona |
| `humanOnly`             | `[]`         | decisions every repo's agent must stop for                        |
| `agents.<name>`         | —            | `args` for a built-in adapter; `start`, `resume` for [your own](/chernabog/agents/adapters/#your-own-agent); `standIns`, `dir` and `exclusive` for [`rehearsal`](/chernabog/flows/rehearsing/#stand-ins) |
| `launcher`              | —            | your launcher for every repo                                      |
| `sandbox`               | —            | your [sandbox](#sandbox) for every repo, within each repo's `allowedSandboxes` |
| `launchers.<name>`      | —            | `start`, `close`, `alive`, `attach`: [your own](/chernabog/agents/launchers/#your-own-launcher) |
| `repos[]`               | —            | the enrolled repos, written by `enroll`; see [Enrolled repos](#enrolled-repos) |
| `spokes`                | see [Spoke bounds](/chernabog/operate/daemon/#spoke-bounds) | `telemetry` (`256 MB`), `runLog` (`32 MB`), `phaseTime` (`4 hours`), `idle` (`30 minutes`), `memory` (`2 GB`): what the daemon ends a run's spoke past; `silentExits` (`3`): how many spokes of one item in a row may exit without saying how their run ended before the next such run ends `failed` |

```yaml
# ~/.config/chernabog/config.yaml
accounts:
  work: {}
  personal: { configDir: ~/.claude-personal, expectedEmail: you@example.com }
  # A host with no Claude login of its own, such as CI: the token from `claude setup-token`, in this variable.
  # The usage gate reads its usage from a short session under the launcher; usageGate: none runs it ungated.
  ci: { oauthTokenEnv: CLAUDE_CODE_OAUTH_TOKEN }
concurrency: 1
quietHours: "23:00-07:00"
# The defaults, written out: a run's spoke past one of these ends, and its run fails.
spokes:
  telemetry: 256 MB
  runLog: 32 MB
  phaseTime: 4 hours
  idle: 30 minutes
  memory: 2 GB
  silentExits: 3
repos:
  - repo: you/my-app
    path: ~/code/my-app
    account: personal
    baseBranch: main
    flows:
      implement: {}
      review: {}
```

### Enrolled repos

Each entry in `repos` is one repo this machine runs, with each person's choices for it. It's keyed by `repo`, so settings follow the repo rather than the folder: a worktree or a moved checkout doesn't lose them.

| Key            | Default         | Meaning                                                        |
| -------------- | --------------- | -------------------------------------------------------------- |
| `repo`         | —               | `owner/name` on GitHub: the key its settings follow            |
| `path`         | —               | where its checkout is now                                      |
| `name`         | the repo's name | a short name; keeps two clones of one repo apart (`enroll --name`) |
| `baseBranch`   | `main`          | the branch `.chernabog/` is trusted from, unless the repo sets its own |
| `account`      | the first account | whose budget its runs spend, from `accounts`                 |
| `agent`        | the repo's, else the account's | adapter that implements, over the repo's        |
| `accounts`     | each agent's first account | other accounts its runs use, at most one per agent, each on another agent than `account`'s; see [Roles](#roles) |
| `roles.<role>` | —               | an account for one role; see [Roles](#roles)                   |
| `flows.<flow>` | —               | the flows that run, and no others; see [Which flows run](#which-flows-run) |
| `schedule`     | —               | cron for every flow but manual ones, over every schedule the repo sets |
| `activeHours`  | —               | start runs only within these hours                             |
| `launcher`     | —               | your launcher for this repo; wins over every other layer       |
| `sandbox`      | —               | your [sandbox](#sandbox) for this repo, within its `allowedSandboxes`; wins over every other layer |
| `enabled`      | `true`          | `false` stops every flow in this repo                          |
| `personas.<login>` | —           | each persona's own choices; see [GitHub personas](#github-personas) |

`chernabog init` and `enroll` write `flows`, `account`, `accounts` and `personas` from what you [choose](/chernabog/start/set-up-a-repo/#enroll); the rest you edit by hand. `account` through `enabled` are the defaults every persona inherits. A persona's entry under `personas` takes the same keys, and each one it sets replaces the repo entry's whole: a persona with its own `flows` runs those, not the repo entry's plus its own.

When the checkout is gone, the daemon shows the repo as `missing` (`checkout missing at <path>`) and starts no runs; its settings stay. When the checkout comes back, the daemon picks it up again. `chernabog init` at a checkout's new place finds the entry for the same `repo` whose path is gone and, in a terminal, offers to point it there, keeping its settings. `chernabog unenroll <name|owner/name>` removes an entry and its settings.

### Which flows run

A flow runs for a persona only when its `flows` lists it, its own or the repo entry's it inherits. Every flow not listed is off, whatever the team's `config.yaml` says, and `status` says `flow turned off`. A listed flow with `enabled: false` is off too, but keeps its settings for when it's turned back on.

`chernabog init` and `enroll` write the list for each chosen persona, asking in a terminal or taking `--flows implement,review` or `--defaults`; piped, a persona keeps what it lists, and one with nothing listed gets the team's defaults, from `flows.<flow>.enabled` and [runners](#runners). A flow whose agent has no account in machine config can't be chosen. Re-enrolling keeps the settings of each flow still listed. `e` in the [live view](/chernabog/work/live-view/) turns one flow off or on for a persona.

A flow's settings take the keys of the repo's `flows.<flow>`, except `runners`: `schedule`, `concurrency`, `agent`, `agents`, `assignee`, `reviewRequested` and `enabled`. Each overrides the team's for that flow. A `schedule` for a manual flow is an error, here as in `config.yaml`.

### Roles

`roles` picks an account by role, such as `{ reviewer: codex-personal }`, for a role that needs another account than the persona's own. A step given that role runs with the account's agent, under that account, over the team's `flows.<flow>.agents`. Accounts are chosen by agent, so a role's account must run a different agent than the persona's own account; one on the same agent fails the repo.

`accounts` does the same for every step on an agent, rather than for one role: `accounts: [codex-personal]` runs every codex step under `codex-personal`. It lists at most one account per agent, none on the persona's own account's agent; a list that breaks either rule fails the repo. Unset, each agent uses its first account in machine config. Enrolling asks for one where the chosen flows need an agent with several accounts, and writes the answer here. Where `roles` names an account on the same agent, the role's account wins.

### Moving from local.yaml

Before, each person's choices lived in a gitignored `.chernabog/local.yaml` in the checkout, and `personas` was a list of logins. The first command you run after upgrading rewrites machine config, keeping its comments, and prints what it changed on stderr:

- a `personas: [a, b]` list becomes `personas: { a: {}, b: {} }`;
- for each repo entry that lists no flows anywhere, it lists the flows that ran there before (`local.yaml`'s choice, else the team's `flows.<flow>.enabled`, else its runners), on the repo entry, or per persona where they differ;
- `local.yaml`'s flow settings, and its `enabled`, `schedule`, `activeHours`, `agent` and `launcher`, move onto the repo entry, so every persona inherits them, as they applied to the whole checkout before.

It leaves `local.yaml` in place; nothing reads it any more, so delete it once you've checked the result.

### GitHub personas

Without `github:`, the daemon acts on GitHub as one account: `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh`'s active account. `github:` lists GitHub logins it acts as instead, each logged in to `gh` side by side (`gh auth login`, then `gh auth switch` back to your usual account). A persona's token comes from `gh auth token --user <login>` unless its `token` says otherwise; Chernabog never stores a token itself:

- `token: gh`, the default, says so explicitly.
- `token: { env: NAME }` takes it from the variable `NAME`, such as a CI job's.
- `token: { app: { id, installation, key } }` acts as a GitHub App: Chernabog signs a JWT with the App's private key, the PEM file at `key` (`~` is your home), and trades it for an installation token, which lasts an hour and is made again a few minutes before it runs out. The key file is read each time, so a rotated key is picked up. The token reaches only the repos the persona runs on this machine (those whose `personas:` names it, or every repo when it's the only login), even when the App's installation covers more of the owner's repos. The persona's login is the App's bot, `<slug>[bot]`. [`chernabog ci apps`](/chernabog/work/commands/#ci-apps) makes the App and writes this entry for you.

```yaml
# ~/.config/chernabog/config.yaml
github:
  chernabog-author[bot]:
    token: { app: { id: 123456, installation: 7890123, key: ~/.config/chernabog/author.pem } }
```

A repo's `personas` maps each login that runs its flows to that persona's own choices. With one login under `github:`, that one is the default; with several, the repo must name them. Without `github:` there are no persona entries, and the repo entry's own settings run the one implicit account, so a `GH_TOKEN`-only host such as CI still works. Each persona then runs each flow on its own schedule, as itself: its trigger, its API calls, its pushes, its agent sessions and its steps all act as that login, and `@me` and `runners` mean it. `status` shows the flow as `review as bob`, and its runs as `demo/review pr-12 as bob`.

A flow several personas run should set `assignee` or `reviewRequested` to `@me`, so each persona takes only its own work; the daemon warns about one that sets neither, unless the flow says `ownWork: true` in `defineFlow`, as `review`, `re-review` and `address-review` do: their triggers take only the pull requests that request their own persona's review, or, for `address-review`, that it wrote. A [`human-initiated`](/chernabog/recipes/human-initiated/) flow says it too, since a person starts each of its runs. Pushes authenticate with the persona's token only over https; `doctor` checks each login and each origin.

```yaml
# ~/.config/chernabog/config.yaml
github:
  you: {}
  your-reviewer: { events: { notifications: true } }   # its review requests tick it within a minute
accounts:
  personal: { configDir: ~/.claude-personal, expectedEmail: you@example.com }
  codex-personal: { agent: codex, configDir: ~/.codex }
repos:
  - repo: you/my-app                    # the key; settings follow the repo, not the folder
    path: ~/code/my-app                 # where its checkout is now
    account: personal                   # defaults every persona inherits
    activeHours: "09:00-18:00"
    personas:
      you:
        flows:
          implement: { assignee: ["@me", none] }
          address-review: { schedule: "*/20 * * * *" }
      your-reviewer:
        roles: { reviewer: codex-personal }   # only where a role needs another account
        flows:
          review: {}
          re-review: {}
```

`chernabog run` and `trigger` take `--as <login>` for a flow that runs as several personas.
