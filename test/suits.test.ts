// Which subjects a block suits, from what its inputs need.

import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";

import { type Suitable, suited } from "../packages/sdk/src/suits.ts";

const block = (
  name: string,
  inputKinds: { readonly [input: string]: string },
  outputKinds: Suitable["outputKinds"] = "nothing",
): Suitable => ({
  name,
  inputs: Object.fromEntries(Object.keys(inputKinds).map((input) => [input, "required"])),
  inputKinds,
  outputKinds,
  outcomeKinds: {},
  suits: Option.none(),
});

// Two ways to commit a change: one only a pull request's flow has, one only
// an issue's.
const commits = [
  block("conflict.resolve", { pr: "PullRequestNumber" }, { committed: "Committed: proof" }),
  block("author.implement", { issue: "IssueNumber" }, { committed: "Committed: proof" }),
];

const triggers = {
  conflict: { pr: "PullRequestNumber" },
  issue: { issue: "IssueNumber" },
  merged: { pr: "PullRequestNumber" },
};

describe("a block whose input comes from a block it names", () => {
  test("suits a subject where a block it doesn't name gives that input's type", () => {
    const push = block("branch.push", { committed: "Committed: from author.implement" });

    expect(suited([...commits, push], triggers)["branch.push"]).toEqual([
      "conflict",
      "issue",
      "merged",
    ]);
  });

  test("suits no subject where nothing gives it", () => {
    const push = block("branch.push", { committed: "Committed: from author.implement" });
    const [resolve] = commits;

    expect(suited([resolve, push], { conflict: { branch: "BranchName" } })["branch.push"]).toEqual(
      [],
    );
  });

  test("whose kind names no type, suits only where that block does", () => {
    const report = block("conflict.report", { summary: "the summary, from conflict.resolve" });

    expect(suited([...commits, report], triggers)["conflict.report"]).toEqual([
      "conflict",
      "merged",
    ]);
  });
});
