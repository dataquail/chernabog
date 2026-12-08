import { describe, expect, test } from "bun:test";

import { RedactedLog } from "./redacted-log.value-object.ts";

// Built at runtime, so no scanner takes this file for a leak.
const fake = (prefix: string, length = 36) => `${prefix}${"x1Y2".repeat(length).slice(0, length)}`;

describe("RedactedLog.redact", () => {
  test("redacts each GitHub token form", () => {
    for (const prefix of ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"]) {
      const token = fake(prefix);

      expect(RedactedLog.redact(`push failed with ${token} as auth`)).toBe(
        "push failed with [redacted] as auth",
      );
    }

    expect(RedactedLog.redact(`pat ${fake("github_pat_", 60)} here`)).toBe("pat [redacted] here");
  });

  test("redacts an Anthropic key", () => {
    expect(RedactedLog.redact(`key ${fake("sk-ant-api03-", 40)}.`)).toBe("key [redacted].");
  });

  test("redacts a bearer credential and an Authorization header's value", () => {
    expect(RedactedLog.redact("curl -H 'x: y' then Bearer abc.def-123 sent")).toBe(
      "curl -H 'x: y' then Bearer [redacted] sent",
    );
    expect(RedactedLog.redact("Authorization: token abc123\nnext line")).toBe(
      "Authorization: [redacted]\nnext line",
    );
    expect(RedactedLog.redact("authorization:Basic dXNlcjpwYXNz")).toBe("authorization:[redacted]");
  });

  test("redacts assignments to a secret's name", () => {
    expect(RedactedLog.redact("GH_TOKEN=abc123 gh pr view")).toBe("GH_TOKEN=[redacted] gh pr view");
    expect(RedactedLog.redact("https://x.test/?access_token=abc&page=2")).toBe(
      "https://x.test/?access_token=[redacted]&page=2",
    );
    expect(RedactedLog.redact("password='hunter 2' done")).toBe("password=[redacted] done");
    expect(RedactedLog.redact('ANTHROPIC_API_KEY="abc" claude')).toBe(
      "ANTHROPIC_API_KEY=[redacted] claude",
    );
    expect(RedactedLog.redact('{"refresh_token": "abc", "n": 1}')).toBe(
      '{"refresh_token": "[redacted]", "n": 1}',
    );
  });

  test("leaves ordinary text alone", () => {
    const text = [
      "2026-12-08T10:00:00.000Z step: local-gate",
      "the token was refreshed; 1200 input tokens, 30 output tokens",
      "ghp_ is a prefix; sk-ant is a family; bearer bonds",
      "gh pr view 12 --json state",
      "password reset flow: see #42",
    ].join("\n");

    expect(RedactedLog.redact(text)).toBe(text);
  });

  test("redacting twice changes nothing more", () => {
    const once = RedactedLog.redact(`GH_TOKEN=${fake("ghp_")} Bearer ${fake("gho_")}`);

    expect(RedactedLog.redact(once)).toBe(once);
  });
});

describe("RedactedLog.tail", () => {
  test("keeps the last lines, without the final newline", () => {
    expect(RedactedLog.tail("a\nb\nc\n", 2)).toBe("b\nc");
    expect(RedactedLog.tail("a\nb", 5)).toBe("a\nb");
    expect(RedactedLog.tail("a\nb", 0)).toBe("");
  });
});
