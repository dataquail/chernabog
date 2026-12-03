import { describe, expect, test } from "bun:test";

import { claudeTokensIn, sendableAsHeader } from "./claude-tokens.ts";

describe("claudeTokensIn", () => {
  test("finds the token in a screen of escapes and text", () => {
    const screen =
      "\u001b[2J\u001b[1mLogin\u001b[0m\n\u001b]0;t\u0007\u001b[32msk-ant-oat01-abc_DEF-123\u001b[39m\nKeep it safe\n";

    expect(claudeTokensIn(screen)).toEqual(["sk-ant-oat01-abc_DEF-123"]);
  });

  test("counts a repeated token once and different ones apart", () => {
    expect(claudeTokensIn("sk-ant-oat01-a sk-ant-oat01-a")).toEqual(["sk-ant-oat01-a"]);
    expect(claudeTokensIn("sk-ant-oat01-a sk-ant-oat01-b")).toHaveLength(2);
    expect(claudeTokensIn("nothing here")).toEqual([]);
  });
});

describe("sendableAsHeader", () => {
  test("refuses a line break or control character", () => {
    expect(sendableAsHeader("sk-ant-oat01-a")).toBe(true);
    expect(sendableAsHeader("a\nb")).toBe(false);
    expect(sendableAsHeader("a\u001bb")).toBe(false);
    expect(sendableAsHeader("a\u007fb")).toBe(false);
  });
});
