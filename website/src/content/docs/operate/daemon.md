---
title: The daemon
description: Scheduling, limits, the workflow engine and where it logs.
---

One daemon per machine schedules every enrolled repo, runs the workflow engine, and serves the CLI over a local socket. `chernabog install` runs [`chernabog setup`](/chernabog/start/installation/#set-up-the-machine), then registers it as a launchd agent (macOS) or systemd user service (Linux) that restarts on exit.

## Ticks

Each flow's trigger runs on a cron schedule. When it runs is the person's call, so the repo's entry in machine config comes first (its persona's, where it has one): its `flows.<flow>.schedule`, then its `schedule`. Then the team's: `config.yaml`'s `flows.<flow>.schedule`, the flow module's own `schedule`, and `config.yaml`'s `schedule`. Without any of them it runs hourly, at a minute that spreads repos across the hour. Before a tick starts a run, the daemon checks, in order:

| Check              | Set by                       | Skip reason                         |
| ------------------ | ---------------------------- | ----------------------------------- |
| repo enabled       | repo entry's `enabled`       | `disabled in machine config`        |
| flow listed        | repo entry's `flows`         | `flow turned off`                   |
| pause              | `chernabog pause <repo>`     | `paused`                            |
| quiet hours        | machine `quietHours`         | `quiet hours (22:00-07:00)`         |
| active hours       | repo entry's `activeHours`   | `outside active hours (…)`          |
| routing | the flow's trigger, such as `Routing`'s `assignee` / `reviewRequested` settings | `only work for others: …` |
| concurrency        | machine, repo and flow `concurrency` | no free slot                |
| the flow's gate    | `defineFlow({ gate })`       | e.g. `usage gate: …`                |

Hours are `HH:MM-HH:MM` in local time, and may wrap midnight. Every skipped tick is recorded with its reason; `status` shows the latest. A repo can lower `concurrency`, never raise it past the machine's.

A run waiting on a signal holds no slot.

### Ticks on events

Cron is the backstop; two kinds of event tick a flow sooner. Each runs the same tick as cron and `t` do, every check above included, so an event never starts what a scheduled tick wouldn't. An event decides nothing itself: the trigger reads the real state.

- **A change a run here makes.** When a run on this machine opens or pushes to a pull request, requests or submits a review, merges, labels, comments, or ends, every flow of that repo is due, for each persona whose `events.local` is on (the default). This is how one persona's pull request reaches another's `review` on the same machine within seconds. A run that ends without finishing its work (failed, skipped, handed to a person) leaves its own flow to cron, so an item that fails fast is retried no more often than before.
- **A persona's GitHub notifications.** With `events.notifications` on, the daemon polls each persona's `GET /notifications` at the interval GitHub asks for (about a minute), with `If-Modified-Since`, so an answer that nothing changed is a 304 that costs no rate limit. A notification about an enrolled repo makes that persona's flows there due. This covers handoffs between machines: a review requested of you, a review on your pull request. The daemon never marks a notification read. A token that can't read notifications (fine-grained tokens can't) shows in `status` with the fix, and that persona's flows go on ticking on cron.

Several events within a few seconds make one tick, and the repo's `limits.eventTickMin` (default `30 seconds`) caps how often events tick one persona's flow. `status` shows what made each flow's last tick (`cron`, `manual`, `local: #73 review requested`, `notification: review_requested on #73`), and `next due now` while an event's tick waits to run.

### Runs whose work goes away

Every `limits.validityEvery` (default `5 minutes`), and within seconds of a notification about its issue or pull request (closed, merged, reopened, a label or review request removed), the daemon asks each run in flight whose flow has a [`stillValid`](/chernabog/flows/flows/#work-that-goes-away) whether its issue or pull request is still there to work on. A run whose item went (closed, merged, claimed by another run) ends as `superseded`, with why, and is released as `chernabog cancel` releases a run; an agent step in progress stops, leaving its session open. A check that fails leaves the run running: the log says so, and `status` shows `stillValid failed N time(s) in a row` under the run until one succeeds. Notifications only make the check sooner: several about one item make one check, no more often than `limits.eventTickMin`, and the interval still checks every run whether a notification came or not.

### Runs that park

A run that parks on a signal, waiting on review, CI or a person, ends there, as a CI job's run does at its [phase boundary](/chernabog/work/commands/#ci-run): its spoke says so and exits, and the daemon ends the run as **`ended-at-park`**. Its phase record says what it waits on, and the flow's trigger offers the item again once that settles, to a run on this machine, another one or in CI. The run keeps every marker on the item (labels, assignee, comments), its worktrees and its agent sessions, for that run; it lets go of its claim ref, so that run may be anywhere. `status`, the live view and `chernabog logs <run>` show the ending and why. A durable sleep, such as between CI polls, is not a park: the run stays in flight.

A wait no trigger takes up from a record, such as a [flow document](/chernabog/flows/documents/)'s own wait, ends too, so on a daemon as in CI the item waits until its trigger offers it again. An [epic](/chernabog/recipes/epic/)'s wait is taken up from its `waiting` record: the trigger offers it once a layer changes or a day passes, and the new run carries on from what the parked one kept.

### Leases

A run's claim on its issue or pull request (`refs/chernabog/claims/<item>`) is a lease: its claim commit says when it expires. The daemon renews the leases of its runs in flight every `limits.leaseRenewEvery` (default `30 minutes`), for `limits.leaseTtl` (default `12 hours`) from then. A [parked run](#runs-that-park) ends within half a minute and lets its claim go, so it holds no lease while it waits; `limits.parkedLeaseTtl`, which set a longer lease for one, is deprecated and has no effect. A paused or draining daemon keeps renewing: its runs in flight still hold their work. `status` shows each run's lease, when it runs out and when it was last renewed, and a lease whose last renewal failed as `at risk`.

A claim whose lease ran out, because the machine that held it is closed for the weekend, wiped or gone, can be taken over: a run whose trigger finds the item claims it with a commit on top of the expired one. Renewing and taking over each replace the claim commit through a ref only one writer can create (`refs/chernabog/leases/<item>/<sha>`), so of a holder renewing late and a run taking over, exactly one wins. The run that takes over adopts the work branch and any pull request, and says on the issue or pull request whose run it took over and when that run's lease expired.

A run that loses its lease stops. Before each comment, label, assignment, review, merge, pull request or push, it checks that its claim still names it, and the daemon checks too, with each validity check and renewal. A run that finds its claim another run's ends as **`lost`**, with who took over, and leaves everything it put on the item, worktree included, to the run that took it over. A small window between the check and the write remains. A claim from before leases has no expiry and is never taken over.

The daemon reads machine config's enrolled repos when it starts, and checks them every ten seconds. When they change — a repo `chernabog enroll` adds, one dropped or moved, a flow turned on or off for a persona — the daemon starts no new runs and restarts on them once none is in flight, as it does on newly trusted config; `status` says a restart is pending. A new repo shows in `status` as `untrusted` until you run `chernabog trust` on it.

A repo whose checkout is gone shows as `missing`, with `checkout missing at <path>`, and starts no runs. Its settings stay in machine config. When the checkout comes back, or `chernabog init` at its new place points the entry there, the daemon restarts on it.

## The dashboard

The daemon also serves a [dashboard](/chernabog/operate/dashboard/) for a browser, on `127.0.0.1` only, behind a token, and only while you've asked for it with `chernabog ui`. It stays up across the daemon's restarts until `chernabog ui stop`.

## The engine

The daemon runs no flow itself. Each run it starts executes in a **spoke**: a process of its own, the same `chernabog` binary (`chernabog ci run --run <id>`), leading a process group of its own, against a journal of the run's own (`~/.config/chernabog/journals/<run>.db`) and the `.chernabog/` the daemon trusted. `daemon.log` says which process each run's spoke is (`spawned spoke <pid> for <run>`) and how it exited. A spoke runs its item to its next phase boundary, reports how its run ended in its journal and exits; the daemon then ends the run with that, releases what the ending lets go of and deletes the journal. A spoke that exits without saying (a crash, a `SIGKILL` from outside) ends its run **`interrupted`**, with how it exited, so its phase repeats in a new run; once three runs of one item in a row have ended that way (`spokes: silentExits`), the next ends `failed` instead, and the item isn't offered again until a person looks. The machine's and each flow's `concurrency` count live spokes. A run the daemon ends while its spoke still runs (lost, superseded, cancelled) stops the spoke: `SIGTERM` to its process group, then `SIGKILL` ten seconds later.

`~/.config/chernabog/state.db` keeps the machine's records of its runs. A lock file next to it keeps a second daemon or foreground `run` from starting, which is why `run --from-checkout` needs the daemon stopped. Each step a team writes runs in a child process, so a step that crashes or hangs fails only its own activity.

### Spoke bounds

The daemon holds every spoke to five bounds, and ends one that goes past any of them. Machine config's `spokes:` sets each; the defaults sit well above what a healthy run uses.

| Bound       | Key         | Default      | Measured as                                                                          |
| ----------- | ----------- | ------------ | ------------------------------------------------------------------------------------ |
| telemetry   | `telemetry` | `256 MB`     | bytes in the spoke's telemetry files (`telemetry/<day>/spoke-<run>-<pid>.jsonl`), over every day |
| run log     | `runLog`    | `32 MB`      | bytes in `runs/<run>.log`                                                            |
| phase time  | `phaseTime` | `4 hours`    | time since the daemon spawned the spoke                                              |
| idle        | `idle`      | `30 minutes` | time since the run's journal, its run log or an agent session's transcript last grew |
| memory      | `memory`    | `2 GB`       | resident memory of the spoke's process group, summed                                 |

The daemon measures every spoke every 5 seconds. A spoke past a bound gets `SIGTERM` to its process group, then `SIGKILL` ten seconds later; its run ends **`failed`** with the bound it broke (`ended past its idle bound: 31m over 30m`), its journal is deleted, and its agent sessions are closed, so none goes on spending for a run that has ended. The item's phase is left as its record has it, so a new run repeats it. A spoke also stops writing its own telemetry and run log at their bounds, with one last line saying so, so neither grows past its bound however fast it floods. A wait longer than the idle bound must be a park, not a sleep. If the daemon can't end a spoke past a bound, `daemon.log` says why and it tries again, 5 seconds later at first and twice as long after each failed attempt, up to every 5 minutes; the run's log says only the first time that the daemon is ending it.

`spokes: silentExits` (default `3`) is how many spokes of one item in a row may exit without saying how their run ended before the daemon stops repeating its phase: the run that makes that many ends `failed`, saying how many, rather than `interrupted`. A run of the item that ends any other way starts the count again, and so does that `failed` run, so an item a person puts back on its queue gets its tries again.

A daemon that stops ends its spokes, and a spoke takes everything it started with it, even what ignores `SIGTERM`. When the daemon starts again, each run it finds in flight ends as **`interrupted`**: like `ended-at-park`, it keeps every marker on the item and its worktrees, and lets go of its claim ref. It also puts back the label that queued an issue, and closes the run's agent sessions, but never one a person works in. So the flow's trigger offers the item again, and a new run repeats the phase from where its record says it is. A restart the daemon chooses (an upgrade, newly trusted config) waits until no run is in flight.

## Finished work on disk

Each run works in a worktree under `~/.config/chernabog/worktrees/<repo>/`: an implement run's `auto/issue-<n>` branch, a pull request's branch, a review's or a merge's checkout. A worktree stays while its work is open, because the runs that come back to it (address-review, re-review, resolve-conflicts) work in it again. When the daemon starts, and every hour after, it removes the worktrees whose work is finished, with their local branches, and says so in `daemon.log` with the disk each one held. A worktree's work is the pull request last opened from its branch, in any state. For an `auto/issue-<n>` branch with no pull request it's the issue; for a checkout named for a pull request (`review-pr-7@bob`) it's that pull request.

A worktree is removed only when all of these hold:

- Its pull request is merged or closed, or its issue is closed with no pull request.
- No run in flight has that work as its item or as a subject.
- It has no uncommitted changes, and no commits that are on no remote and aren't its pull request's last head. GitHub keeps that head, even after a squash merge.

A worktree whose work the daemon can't tell, such as a branch no pull request came from, stays. So does any worktree outside `~/.config/chernabog/worktrees/`, such as your own.

The same sweep removes snapshots of `.chernabog/` (`~/.config/chernabog/snapshots/<tree>`, each with its own `node_modules`) that nothing runs from. A snapshot stays if a loaded repo runs its tree now, if a run in flight started from it, or if it was used within the last day. A half-made snapshot, left by an extraction that crashed, goes once it's an hour old. A run that needs a removed snapshot makes it again.

`chernabog gc` asks the daemon to sweep now. It prints what it removed, what it kept and why, and the disk it freed. `chernabog gc --dry-run` only says what it would remove, and `--json` prints the result as JSON. `gc` needs the daemon; a stopped daemon sweeps when it starts.

## Logs

| File                                 | Holds            |
| ------------------------------------ | ---------------- |
| `~/.config/chernabog/daemon.log`     | the daemon, today (UTC) |
| `~/.config/chernabog/daemon.<YYYY-MM-DD>.log` | the daemon, on an earlier day; deleted after 30 days |
| `~/.config/chernabog/daemon.out.log` | what the service manager catches of the daemon's stdout and stderr, such as a crash; emptied past 10 MB |
| `~/.config/chernabog/runs/<run>.log` | one run; `chernabog logs <run> -f` |
| `~/.config/chernabog/telemetry/<day>/<process>-<pid>.jsonl` | the spans and logs of one process, the daemon's or a CLI command's, as JSON lines, in a folder for each UTC day |

A run's log is one line an entry, `<time> <text>` as `chernabog logs` prints it. On disk each line also names the step it was written in, between tabs (`<time>\t<step>\t<text>`, the step empty for a line outside any), so the lines of tasks that run at once can be told apart; `chernabog logs`, the live view and the dashboard show the lines without it. A log from before steps were named on its lines reads as it always did.

The daemon keeps these to a retention policy, sweeping when it starts and every 24 hours:

- **Telemetry:** a day folder goes once it's more than 30 days old, and then the oldest go while the rest hold more than 500 MB. Today's is never removed, but it's held to 500 MB as it's written: past that, the daemon or a CLI command stops writing telemetry until the next UTC day, and the daemon says so in `daemon.log`. A run's own telemetry is held to its spoke's bound instead.
- **Run logs:** a run's log goes 30 days after the run finished. A run still running, or parked waiting, keeps its log; a log with no run in `state.db` goes 30 days after it was last written.
- **`daemon.log`:** the daemon moves it to `daemon.<YYYY-MM-DD>.log` at its first write of each new UTC day, and the sweep deletes those older than 30 days.

A service unit installed by a chernabog from before `daemon.out.log` sent the daemon's output to `daemon.log`; the daemon rewrites it when it starts on a newer chernabog. systemd uses the rewritten unit from the daemon's next start, and launchd from the next login, or after `chernabog stop` and `chernabog start`.
