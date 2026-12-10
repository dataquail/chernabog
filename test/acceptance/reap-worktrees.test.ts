// The daemon removes the worktrees of finished work (#926): an implement
// branch whose pull request merged goes, with its local branch, and a branch
// whose pull request is still open stays, for the runs that go back to it.
// A snapshot of .chernabog/ nothing runs from goes too. `chernabog gc` asks
// the daemon to sweep now.

import { type ChildProcess, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { openSandbox, type Sandbox, waitFor } from "./sandbox.ts";

// A flow with nothing to do, so the daemon loads the repo and runs nothing.
const QUIET = `import { defineFlow } from "@chernabog/sdk";
import * as Effect from "effect/Effect";

export default defineFlow({
  trigger: Effect.succeed([]),
  workflow: () => Effect.succeed("nothing"),
});
`;

describe("the daemon's sweep of finished worktrees", () => {
  let sandbox: Sandbox;
  let daemon: ChildProcess;

  const worktree = (name: string) => join(sandbox.home, "worktrees", "demo", name);

  // A worktree under the home on `branch`, with a commit pushed to origin.
  const pushedWorktree = (branch: string, name: string) => {
    sandbox.git(sandbox.checkout, "worktree", "add", "--quiet", "-b", branch, worktree(name));
    sandbox.git(worktree(name), "commit", "--quiet", "--allow-empty", "-m", `work on ${branch}`);
    sandbox.git(worktree(name), "push", "--quiet", "origin", branch);
  };

  const localBranches = () =>
    execFileSync("git", ["branch", "--list", "--format=%(refname:short)"], {
      cwd: sandbox.checkout,
      encoding: "utf8",
    });

  beforeAll(async () => {
    sandbox = openSandbox(
      {},
      {
        flows: { quiet: { schedule: "0 0 1 1 *" } },
        recipes: [],
        repoFiles: { "flows/quiet.ts": QUIET },
      },
    );
    await sandbox.runCli(["trust", "demo"]);
  });

  afterAll(async () => {
    await sandbox.stopDaemon(daemon);
    await sandbox.github.stop();
  });

  test("removes a merged pull request's worktree and branch, and keeps an open one's", async () => {
    pushedWorktree("auto/issue-7", "auto-issue-7");
    pushedWorktree("feature/open", "feature-open");

    const merged = sandbox.github.addPull("Done", "auto/issue-7", "bob", []);
    sandbox.github.closePull(merged, true);
    sandbox.github.addPull("Still going", "feature/open", "bob", []);

    // A snapshot nothing has run from for a week.
    const stale = join(sandbox.home, "snapshots", "0123456789abcdef0123456789abcdef01234567");
    mkdirSync(join(stale, ".chernabog"), { recursive: true });
    const lastWeek = new Date(Date.parse("2026-12-01T00:00:00Z"));
    utimesSync(stale, lastWeek, lastWeek);

    daemon = sandbox.cli(["daemon"]);
    await sandbox.daemonReady();

    await waitFor(
      // git names it by its real path, which a temporary home's may not be.
      () => /removed worktree \S*\/worktrees\/demo\/auto-issue-7 /.test(sandbox.daemonLog()),
      "the sweep to remove the merged pull request's worktree",
    );

    expect(sandbox.daemonLog()).toContain(`pull request #${merged} (merged) is done`);
    expect(existsSync(worktree("auto-issue-7"))).toBe(false);
    expect(localBranches()).not.toContain("auto/issue-7");
    expect(existsSync(worktree("feature-open"))).toBe(true);
    expect(localBranches()).toContain("feature/open");

    // The stale snapshot goes; the one the daemon loaded the repo from stays.
    await waitFor(() => !existsSync(stale), "the sweep to remove the stale snapshot");
    expect(sandbox.daemonLog()).toContain(`removed snapshot ${stale.split("/").at(-1)}`);
    expect(readdirSync(join(sandbox.home, "snapshots")).length).toBeGreaterThan(0);
  }, 90_000);

  test("`chernabog gc` sweeps now, and `--dry-run` only says what would go", async () => {
    pushedWorktree("auto/issue-9", "auto-issue-9");
    const merged = sandbox.github.addPull("Also done", "auto/issue-9", "bob", []);
    sandbox.github.closePull(merged, true);

    const dry = await sandbox.runCli(["gc", "--dry-run"]);

    expect(dry.code).toBe(0);
    expect(dry.output).toMatch(/would remove worktree \S*\/worktrees\/demo\/auto-issue-9 /);
    expect(dry.output).toMatch(
      /kept worktree \S*\/worktrees\/demo\/feature-open: pull request #\d+ is still open/,
    );
    expect(existsSync(worktree("auto-issue-9"))).toBe(true);

    const swept = await sandbox.runCli(["gc"]);

    expect(swept.code).toBe(0);
    expect(swept.output).toMatch(/removed worktree \S*\/worktrees\/demo\/auto-issue-9 /);
    expect(swept.output).toMatch(/^freed /m);
    expect(existsSync(worktree("auto-issue-9"))).toBe(false);
    expect(existsSync(worktree("feature-open"))).toBe(true);
  }, 60_000);
});
