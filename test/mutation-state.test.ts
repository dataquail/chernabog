// A mutation run's incremental state (#746). Stryker re-tests a survivor only
// when a test that covers it changed, and a static mutant, one that acts as
// its module loads, has no covering test, so a test added since it survived
// would never be run against it. Each run forgets those survivors first.

import { describe, expect, test } from "bun:test";

import { forgetStaticSurvivors } from "../scripts/mutation-state.ts";

const mutant = (id: string, status: string, isStatic: boolean) => ({
  id,
  location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } },
  mutatorName: "StringLiteral",
  replacement: '""',
  static: isStatic,
  status,
  statusReason: "",
});

const state = {
  schemaVersion: "2",
  files: {
    "packages/sdk/src/events.ts": {
      language: "typescript",
      source: "",
      mutants: [
        mutant("1", "Survived", true),
        mutant("2", "Killed", true),
        mutant("3", "Survived", false),
        mutant("4", "NoCoverage", true),
        mutant("5", "Ignored", true),
      ],
    },
  },
  testFiles: {},
};

const ids = (report: typeof state) =>
  report.files["packages/sdk/src/events.ts"].mutants.map((each) => each.id);

describe("a mutation run's incremental state", () => {
  test("forgets every static mutant that survived, or that no test reached, so the run tests it again", () => {
    expect(ids(forgetStaticSurvivors(state))).toEqual(["2", "3", "5"]);
  });

  test("keeps the rest as Stryker wrote it", () => {
    const kept = forgetStaticSurvivors(state);

    expect(kept.schemaVersion).toBe("2");
    expect(kept.files["packages/sdk/src/events.ts"].mutants[0]).toEqual(
      mutant("2", "Killed", true),
    );
    expect(ids(state)).toEqual(["1", "2", "3", "4", "5"]);
  });
});
