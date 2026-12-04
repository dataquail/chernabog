// The plan job of a repo whose CI flows act as GitHub Apps (#477, #809). It
// runs as the workflow's GITHUB_TOKEN, which a repo's threads write ruleset
// can't let bypass it, so it writes no progress record: a trigger that
// reconciles a fact no run recorded, here a person's review, plans from the
// record it would write, and the run job's trigger writes it as the App.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openSandbox, type Sandbox } from "./sandbox.ts";

const Matrix = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ flow: Schema.String, persona: Schema.String, item: Schema.String })),
);

describe("the plan job of a repo whose CI flows act as Apps", () => {
  let sandbox: Sandbox;

  const pullNumber = () =>
    Option.getOrThrow(Option.map(sandbox.github.firstPull(), (pull) => pull.number));

  // The phase the pull request's thread holds now, from its latest commit.
  const threadPhase = (item: string) =>
    /^Phase: (.*)$/m.exec(
      execFileSync(
        "git",
        ["-C", sandbox.bare, "log", "-1", "--format=%B", `refs/heads/chernabog/threads/${item}`],
        { encoding: "utf8" },
      ),
    )?.[1];

  beforeAll(async () => {
    sandbox = openSandbox(
      { reviewers: ["bob"], ci: { flows: ["address-review"] } },
      {
        github: ["alice-app[bot]", "bob"],
        personas: ["alice-app[bot]", "bob"],
        personaFlows: { "alice-app[bot]": { implement: {} } },
      },
    );
    await sandbox.installCheckout();
    await sandbox.runCli(["trust", "demo"]);

    sandbox.github.addIssue("Work a person reviews", ["auto:eligible"]);

    const implement = await sandbox.runCli([
      "run",
      "implement",
      "--repo",
      "demo",
      "--as",
      "alice-app[bot]",
    ]);

    expect(implement.code).toBe(0);
  }, 120_000);

  afterAll(async () => {
    await sandbox.github.stop();
  });

  test("reconciles a person's review without writing it, and still plans its run job", async () => {
    const item = `pr-${pullNumber()}`;
    expect(threadPhase(item)).toBe("review-asked");

    sandbox.github.submitReview(pullNumber(), "carol", "CHANGES_REQUESTED", "Please rename it.");

    // The checkout's config names the author App, and has address-review act as it.
    const job = join(sandbox.root, "plan-apps");
    const checkout = sandbox.checkout;
    mkdirSync(job, { recursive: true });
    const config = join(checkout, ".chernabog", "config.yaml");
    writeFileSync(
      config,
      `${readFileSync(config, "utf8")}\napps:\n  author: { id: 1, slug: alice-app }\npersonas:\n  - alice-app[bot]\nflows:\n  address-review:\n    as: author\n`,
    );
    const output = join(job, "github-output");
    const summary = join(job, "summary.md");
    const eventPath = join(job, "event.json");
    writeFileSync(output, "");
    writeFileSync(summary, "");
    writeFileSync(eventPath, "{}");

    const plan = await sandbox.runCli(["ci", "plan", "--from-checkout"], {
      CHERNABOG_HOME: join(job, "home"),
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "dataquail/demo",
      GITHUB_WORKSPACE: checkout,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_RUN_ID: "700",
      GH_TOKEN: "token-alice-app[bot]",
      CLAUDE_CODE_OAUTH_TOKEN: "fake-token",
    });

    const items = /^items=(.*)$/m.exec(readFileSync(output, "utf8"))?.[1] ?? "[]";

    const matrix = Schema.decodeSync(Matrix)(items);

    expect(plan.output).not.toContain("trigger failed");
    expect(plan.code).toBe(0);
    expect(matrix.map((one) => one.flow)).toEqual(["address-review"]);
    // The review is left for the run job's trigger to record, as the App.
    expect(threadPhase(item)).toBe("review-asked");

    // The run job records it, and takes the work up under the record it wrote.
    const run = await sandbox.runCli(
      [
        "ci",
        "run",
        "--flow",
        "address-review",
        "--persona",
        matrix[0]?.persona ?? "",
        "--item",
        matrix[0]?.item ?? "",
        "--logs",
        join(job, "logs"),
      ],
      {
        CHERNABOG_HOME: join(job, "run-home"),
        GITHUB_REPOSITORY: "dataquail/demo",
        GITHUB_WORKSPACE: checkout,
        GITHUB_RUN_ID: "700",
        GH_TOKEN: "token-alice-app[bot]",
        CLAUDE_CODE_OAUTH_TOKEN: "fake-token",
      },
    );

    expect(run.output).not.toContain("got there first");
    expect(run.output).toContain("started ");
    expect(threadPhase(item)).not.toBe("review-asked");
  }, 120_000);
});
