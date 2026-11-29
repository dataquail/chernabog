// What a module's mutation run keeps of its incremental state (#747): a static
// mutant that wasn't killed is tested again on every run, since Stryker reuses
// its result while no test covers it, and a static mutant has none.

import { describe, expect, test } from "bun:test";

import { forgetStaticSurvivors } from "../scripts/mutation-incremental.ts";

const FILE = "src/modules/runs/infrastructure/runtime/progress-anomalies.ts";

type Mutant = {
  readonly id: string;
  readonly mutatorName: string;
  readonly status: string;
  readonly static: boolean;
};

const mutant = (id: string, status: string, isStatic: boolean): Mutant => ({
  id,
  mutatorName: "ArrowFunction",
  status,
  static: isStatic,
});

const reportOf = (mutants: ReadonlyArray<Mutant>) => ({
  schemaVersion: "2",
  thresholds: { high: 80, low: 60 },
  files: { [FILE]: { language: "typescript", source: "", mutants } },
  testFiles: { "test/progress-anomalies.test.ts": { tests: [] } },
});

const idsOf = (report: { readonly files: ReturnType<typeof reportOf>["files"] }) =>
  report.files[FILE].mutants.map(({ id }) => id);

describe("the incremental state a mutation run starts from", () => {
  test("forgets a static mutant that survived, so it is tested again", () => {
    const { forgotten, report } = forgetStaticSurvivors(
      reportOf([mutant("71", "Survived", true), mutant("3", "Killed", false)]),
    );

    expect(idsOf(report)).toEqual(["3"]);
    expect(forgotten).toBe(1);
  });

  test("forgets a static mutant no test covered", () => {
    const { report } = forgetStaticSurvivors(reportOf([mutant("8", "NoCoverage", true)]));

    expect(idsOf(report)).toEqual([]);
  });

  test("keeps a killed static mutant, and a survivor that isn't static, for Stryker to reuse", () => {
    const { forgotten, report } = forgetStaticSurvivors(
      reportOf([
        mutant("1", "Killed", true),
        mutant("2", "Timeout", true),
        mutant("4", "Survived", false),
      ]),
    );

    expect(idsOf(report)).toEqual(["1", "2", "4"]);
    expect(forgotten).toBe(0);
  });

  test("keeps the rest of the report as it was", () => {
    const { report } = forgetStaticSurvivors(reportOf([mutant("71", "Survived", true)]));

    expect(report).toEqual(reportOf([]));
  });
});
