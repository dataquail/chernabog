---
title: triage
description: The triage recipe, which diagnoses the repo's runs that ended badly on the daemon and writes an issue per root cause, queued for implement, for a person, or closed as intended or known.
---

```bash
chernabog recipes add triage
```

An [organism](/chernabog/flows/documents/): copying it writes `.chernabog/documents/triage.yaml`, which `chernabog recipes compile` turns into `.chernabog/flows/triage.ts`, and `.chernabog/prompts/triage.md`, the prompt its agent session renders.

A run that ends `failed`, `needs-human` or `interrupted` says so in `chernabog status` and its log, and nothing else looks at it. Several runs often fail for one cause, such as a flow document that wires a step wrong, a prompt that misleads, or a token that lost a scope. Triage reads them and writes the issue that gets each cause fixed.

**Picks up** this machine's runs of the repo that ended `failed`, `needs-human` or `interrupted` in the last two days, but its own runs and those an issue labelled `triage` already names, as one item, `triage-runs`, with the ten newest, each with the last 120 lines of its log. Only the daemon's triggers can read how runs ended (core's `RunHistory`), so a foreground `chernabog run`, a CI job and a binary from before it find nothing. A tick that finds no such run asks GitHub nothing.

**Runs as** whichever persona the flow is listed for, every half hour (`schedule: "7,37 * * * *"`), one run at a time, behind the usage gate.

**Ends with** an issue per root cause, and a summary such as `wrote #101 fix (2 run(s)); #102 person (1 run(s))`.

## Its steps

1. `diagnose`: one agent session reads every run at once in a read-only checkout of the base branch, with the triage prompt, and answers one finding per root cause, each naming its runs and a verdict. Runs an issue named since the trigger looked are left out, with no session when none is left; so is a run the agent names that it wasn't given, or names twice. A run it leaves out waits for the next run.
2. One finding at a time (`atOnce: 1`), so a fix one writes counts toward the next's open fixes:
   - `requeue-stranded#<lane>`: when the diagnosis says its runs ended `needs-human` on a failure of this machine's setup (the sandbox, the container, the launcher, as their logs show), and a run of any flow has ended `done` since, so the machine is healthy now, each open issue those runs left with a person goes back in the queue, unless a later run has taken it up since: `auto:needs-human` comes off, `auto:eligible` goes on, and a comment says why. A person's own hand-off, and any other ending, is left alone.
   - `own-work#<lane>`: whether any of its runs worked on triage's own issue, or a pull request labelled `triage` or that closes one. One did: a fix triage asked for failed, so the finding is written for a person.
   - The verdict:
     - **fix**: a flaw an agent can fix. `open-fixes#<lane>` counts the open issues triage wrote as fixes. With fewer than eight open, it is written labelled `triage` and `auto:ship`, for [`implement`](/chernabog/recipes/implement/), and its body asks for a test that reproduces the failure before the fix. With eight open, it is written for a person instead.
     - **person**: only what a person alone can do: credentials, billing or account limits, the physical machine, a decision about product intent. Written labelled `triage` and `auto:needs-human`. Where chernabog's own behaviour made it a person's problem (it handed work over, didn't wait, didn't retry), the diagnosis also writes a **fix** for that behaviour, in `src/` as readily as in a recipe, so one cause may be two issues: a run may be in one finding of each verdict, never two of the same.
     - **intended**: the run ended as its flow means it to. Written, then closed as not planned (`close-issue-<n>#<lane>`), so a person can check the reasoning.
     - **known**: an open issue already has the cause. `evidence#<lane>` comments the runs on it, and, when the issue is open and carries none of `auto:eligible`, `auto:ship`, `auto:needs-human` or `auto:epic`, adds `auto:eligible` and `auto:ship` to it and says so in that comment, so an agent takes it. The finding is written and closed as a duplicate (or not planned, where GitHub has no duplicate reason). A known cause with no issue named is written for a person.
   - `file-issue#<lane>` writes the issue. Its body ends with two hidden markers: the runs it names (`chernabog-triage-runs`), which keep a run from being triaged twice, and the verdict it was written with (`chernabog-triage-verdict`), which counts a fix as open after `implement` took `auto:ship` off it. A valve's note is quoted at the top, and says what the diagnosis said when it was overridden. Tokens (`ghp_…`, `github_pat_…`, `sk-ant-…`) are redacted from the title and body once more, since issues may be public. An issue labelled `triage` that already names one of its runs, and was written with the same verdict, is taken as written, so a run that repeats writes nothing twice.

## Settings

```yaml
flows:
  triage:
    settings:
      openFixes: 5   # how many fixes triage wrote may be open at once; default the document's 8
      base: main     # the branch the diagnosis reads
      labels: { triage: triage }   # the label its issues carry
```

`chernabog labels` creates the `triage` label; `file-issue` creates it too if it's missing.

## Choices you might change

- **What counts as ending badly.** `runs.endedBadly`'s `endings`. `lost` is left out: a run that lost its claim ends that way by design.
- **The window and the batch.** `within`, `most` and `logLines`. A longer log tail gives the agent more to read and costs more context.
- **What each verdict writes.** A repo that wants every fix reviewed by a person first writes `fix` with `labels: [needsHuman]`.
- **The valves.** Each is an `on:` branch in the document; `most: 8` on `triage.openFixes` is the default the `openFixes` setting overrides.
- **The prompt.** The package's prompt is general. A repo that knows where its flows' causes usually are says so in its copy, as chernabog's own does.

## Known limits

- It reads only this machine's runs. Each machine running the flow triages its own, and the markers keep two from writing the same run twice once one has written it.
- A run whose log was pruned (30 days) is diagnosed from its summary alone.
- A finding's lane fails the whole run when GitHub refuses a write; the next run triages the runs no issue names yet.
