// A package's molecules at majors (ADR 25, decision 7), through the CLI:
// recipes compile installs an alias for each major the flows reach and
// records each molecule's contract; recipes update takes a release within a
// major, whose fix moves the plan hash of exactly the flows that use it, and
// refuses one that breaks the contract.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";

import { copiedRecipeFiles, openSandbox, REVIEW_LOOP, type Sandbox } from "./sandbox.ts";

// The implement organism @chernabog/recipes ships, over acme-ci's
// implement.attempt at a major.
const ORGANISM = readFileSync(
  fileURLToPath(new URL("../../packages/recipes/documents/implement.yaml", import.meta.url)),
  "utf8",
);

// Under another flow's name, it parks on phases of its own: implement's
// source would offer its awaiting-ci as implement's.
const overMajor = (flow: string, major: number) =>
  ORGANISM.replace("flow: implement", `flow: ${flow}`)
    .replaceAll("park: awaiting-", `park: ${flow}-`)
    .replace(
      'use: "@chernabog/recipes/implement.attempt@0"',
      `use: acme-ci/implement.attempt@${major}`,
    );

// Where the claim adopts a pull request, a branch of its own on
// implement.attempt@2; the main path on @3.
// The adopted branch has its own CI loop, which this replaces with the
// earlier attempt.
const ADOPTED_STEPS =
  /( {6}adopted:\n {8}as: adopted\n)( {8}steps:\n)[\s\S]*?( {2}- id: attempt\n)/;

const BOTH = overMajor("acme-both", 3).replace(
  ADOPTED_STEPS,
  `$1$2          - id: earlier
            use: acme-ci/implement.attempt@2
            in: { issue: trigger.issue, queued: trigger.queued, branch: claim.branch, base: claim.base }
            on:
              questions:
                as: askedEarlier
                steps:
                  - id: toldEarlier
                    use: issue.askClarification
                    in: { issue: trigger.issue, outcome: askedEarlier.outcome, queued: trigger.queued }
                    failure: { NeedsHuman: told }
                  - end: needs-human
                    reason: toldEarlier
              opened:
                as: earlierWork
                steps:
                  - id: handedEarlier
                    use: issue.handOff
                    in: { issue: trigger.issue, pr: earlierWork.pr, summary: earlierWork.outcome.summary }
                  - end: done
                    summary: handedEarlier
$3`,
);

describe("molecules at majors, through recipes compile and update", () => {
  let sandbox: Sandbox;
  const dir = () => join(sandbox.checkout, ".chernabog");
  const read = (path: string) => readFileSync(join(dir(), path), "utf8");
  const hashOf = (flow: string) => /"hash":"(\w+)"/.exec(read(`flows/${flow}.ts`))?.[1];

  // .chernabog/ as committed and pushed to the base branch, which trust reads.
  const push = (message: string) => {
    sandbox.git(sandbox.checkout, "add", "-A", ".");
    sandbox.git(sandbox.checkout, "commit", "-qm", message, "--allow-empty");
    sandbox.git(sandbox.checkout, "push", "-q", "origin", "main");
  };

  // A version published since bun last asked, which its cache of the
  // registry's answers would hide.
  const release = (version: string) => {
    sandbox.registry.release(version);
    rmSync(sandbox.registryEnv.BUN_INSTALL_CACHE_DIR, { recursive: true, force: true });
  };

  beforeAll(async () => {
    sandbox = openSandbox(
      {},
      {
        recipes: [],
        repoFiles: {
          ...copiedRecipeFiles(REVIEW_LOOP),
          "documents/acme-both.yaml": BOTH,
          "documents/acme-three.yaml": overMajor("acme-three", 3),
        },
      },
    );
    writeFileSync(join(sandbox.checkout, ".gitignore"), ".chernabog/node_modules/\n");
    await sandbox.installCheckout();
  });

  afterAll(async () => {
    await sandbox.github.stop();
  });

  test("installs an alias for each major the flows reach, and compiles both majors", async () => {
    const { code, output } = await sandbox.runCli(["recipes", "compile"]);

    expect(output).toContain(".chernabog/package.json: acme-ci@2: added and installed");
    expect(output).toContain(".chernabog/package.json: acme-ci@3: added and installed");
    expect(output).toContain(".chernabog/flows/acme-both.ts: written");
    expect(output).toContain(".chernabog/flows/acme-three.ts: written");
    expect(output).toContain(".chernabog/flows/molecules/contracts.json: written");
    expect(code).toBe(0);

    expect(read("package.json")).toContain('"acme-ci@2": "npm:acme-ci@^2"');
    expect(read("bun.lock")).toContain("acme-ci@2.0.0");
    expect(read("bun.lock")).toContain("acme-ci@3.0.0");

    for (const major of [2, 3]) {
      expect(
        existsSync(join(dir(), "flows", "molecules", `acme-ci+implement.attempt@${major}.ts`)),
      ).toBe(true);
    }

    // The contracts the next compile holds each major to.
    const contracts: unknown = JSON.parse(read("flows/molecules/contracts.json"));

    expect(
      Object.keys(Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(contracts)),
    ).toEqual([
      "acme-ci/change.check@2",
      "acme-ci/change.check@3",
      "acme-ci/change.publish@2",
      "acme-ci/change.publish@3",
      "acme-ci/implement.attempt@2",
      "acme-ci/implement.attempt@3",
    ]);

    const current = await sandbox.runCli(["recipes", "compile", "--check"]);

    expect(current.output).toContain(".chernabog/flows/acme-both.ts: up to date");
    expect(current.output).toContain(".chernabog/flows/molecules/contracts.json: up to date");
    expect(current.code).toBe(0);
  }, 120_000);

  test("a fix within a major moves the plan hash of exactly the flows using it, and trust shows it", async () => {
    push("chore: compile over acme-ci");
    await sandbox.runCli(["trust", "demo"]);

    const before = { both: hashOf("acme-both"), three: hashOf("acme-three") };

    release("acme-ci@2.1.0");

    const { code, output } = await sandbox.runCli(["recipes", "update"]);

    expect(output).toContain(".chernabog/package.json: acme-ci@2 2.0.0 -> 2.1.0");
    expect(output).toContain(".chernabog/flows/acme-both.ts: written");
    expect(output).toContain(".chernabog/flows/acme-three.ts: up to date");
    expect(code).toBe(0);

    expect(hashOf("acme-both")).not.toBe(before.both);
    expect(hashOf("acme-three")).toBe(before.three);

    push("chore: acme-ci 2.1.0");
    const trusted = await sandbox.runCli(["trust", "demo"]);

    expect(trusted.output).toContain("bun.lock");
    expect(trusted.output).toContain("flows/acme-both.ts");
    expect(trusted.output).toContain("acme-ci+implement.attempt@2.ts");
    expect(trusted.output).not.toContain("flows/acme-three.ts");
  }, 180_000);

  test("a release that breaks a contract within its major is undone, naming the change", async () => {
    const written = read("flows/acme-both.ts");
    const locked = read("bun.lock");

    release("acme-ci@2.2.0");

    const { code, output } = await sandbox.runCli(["recipes", "update"]);

    expect(output).toContain(
      "acme-ci/change.publish@2 changed its contract within major 2, from 2.1.0 to 2.2.0: ",
    );
    expect(output).toContain(
      "its step names changed, from local-gate, open-pull-request, push to open-pull-request, push",
    );
    expect(output).toContain("A change like this is released as major 3");
    expect(output).toContain(
      ".chernabog/package.json and bun.lock are back as they were: acme-ci@2 2.2.0 gave the documents the problems above",
    );
    expect(code).not.toBe(0);

    // The repo stays on 2.1.0, its flows as they were.
    expect(read("bun.lock")).toBe(locked);
    expect(read("package.json")).toContain('"acme-ci@2": "npm:acme-ci@^2"');
    expect(read("flows/acme-both.ts")).toBe(written);

    const compiled = await sandbox.runCli(["recipes", "compile", "--check"]);

    expect(compiled.output).toContain(".chernabog/flows/acme-both.ts: up to date");
    expect(compiled.code).toBe(0);
  }, 180_000);
});
