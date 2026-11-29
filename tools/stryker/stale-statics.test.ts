// The incremental file a mutation run starts from forgets every static mutant
// it didn't see killed (#745), so a test added since kills it.

import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { forgetStaleStatics } from "./stale-statics.mjs";

const FILE = "src/modules/runs/infrastructure/runtime/phase-announcer.ts";

const mutant = (id: string, status: string, isStatic: boolean) => ({
  id,
  mutatorName: "StringLiteral",
  replacement: '""',
  location: { start: { line: Number(id), column: 28 }, end: { line: Number(id), column: 45 } },
  status,
  static: isStatic,
  coveredBy: isStatic ? [] : ["3"],
  killedBy: status === "Killed" ? ["6"] : [],
});

const report = (mutants: ReadonlyArray<ReturnType<typeof mutant>>) => ({
  schemaVersion: "2",
  thresholds: { high: 80, low: 60 },
  files: { [FILE]: { language: "typescript", source: "", mutants } },
  testFiles: {},
});

const withIncremental = (body: (path: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "stale-statics-"));

  try {
    body(join(dir, "stryker-incremental.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const idsIn = (path: string) =>
  JSON.parse(readFileSync(path, "utf8")).files[FILE].mutants.map((m: { id: string }) => m.id);

describe("a mutation run's incremental file", () => {
  it("forgets a static mutant that survived, or timed out, so the run tests it again", () =>
    withIncremental((path) => {
      writeFileSync(
        path,
        JSON.stringify(
          report([
            mutant("21", "Survived", true),
            mutant("22", "Timeout", true),
            mutant("23", "Killed", true),
          ]),
        ),
      );

      forgetStaleStatics(path);

      expect(idsIn(path)).toEqual(["23"]);
    }));

  it("keeps every mutant that isn't static: its covering tests already say when to run it again", () =>
    withIncremental((path) => {
      writeFileSync(
        path,
        JSON.stringify(report([mutant("30", "Survived", false), mutant("31", "Killed", false)])),
      );

      forgetStaleStatics(path);

      expect(idsIn(path)).toEqual(["30", "31"]);
    }));

  it("leaves a module with no incremental file yet alone", () =>
    withIncremental((path) => {
      forgetStaleStatics(path);

      expect(existsSync(path)).toBe(false);
    }));
});
