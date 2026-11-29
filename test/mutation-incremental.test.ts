// scripts/mutation-incremental.ts: what a mutation run keeps of the last
// run's results (#744). A static mutant is covered by no test Stryker can
// name, so its incremental differ would reuse a survivor's verdict forever,
// even once a test that kills it is written; the run tests those again.

import { type Json, parseJson, printJson } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";

import { retestStaticVerdicts } from "../scripts/mutation-incremental.ts";

const mutant = (id: string, status: string, isStatic: boolean): Json => ({
  id,
  mutatorName: "EqualityOperator",
  status,
  static: isStatic,
  coveredBy: [],
  killedBy: [],
  location: { start: { line: 50, column: 5 }, end: { line: 50, column: 34 } },
});

const report = (mutants: ReadonlyArray<Json>): string =>
  printJson({
    schemaVersion: "2",
    files: { "packages/core/src/phase.ts": { language: "typescript", source: "…", mutants } },
    testFiles: { "test/progress.test.ts": { tests: [{ id: "240", name: "PhaseData" }] } },
  });

const Ids = Schema.fromJsonString(
  Schema.Struct({
    files: Schema.Record(
      Schema.String,
      Schema.Struct({ mutants: Schema.Array(Schema.Struct({ id: Schema.String })) }),
    ),
  }),
);

const idsIn = (text: string) =>
  Object.values(Schema.decodeSync(Ids)(text).files).flatMap((file) =>
    file.mutants.map((kept) => kept.id),
  );

describe("retestStaticVerdicts", () => {
  test("forgets a static mutant that survived, had no coverage or timed out", () => {
    const kept = retestStaticVerdicts(
      report([
        mutant("14", "Survived", true),
        mutant("15", "NoCoverage", true),
        mutant("16", "Timeout", true),
        mutant("17", "Killed", true),
        mutant("18", "Ignored", false),
      ]),
    );

    expect(idsIn(kept)).toEqual(["17", "18"]);
  });

  test("keeps the verdict of a mutant some test covers, which Stryker can invalidate", () => {
    const kept = retestStaticVerdicts(
      report([mutant("21", "Survived", false), mutant("22", "Timeout", false)]),
    );

    expect(idsIn(kept)).toEqual(["21", "22"]);
  });

  test("keeps everything else the report holds as it was", () => {
    const before = report([mutant("17", "Killed", true)]);

    expect(parseJson(retestStaticVerdicts(before))).toEqual(parseJson(before));
  });

  test("leaves a file it can't read alone, for Stryker to judge", () => {
    expect(retestStaticVerdicts("not json")).toBe("not json");
  });
});
