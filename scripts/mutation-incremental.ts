// What a mutation run keeps of the last run's results (#744). Stryker's
// incremental differ reuses a mutant's verdict while the tests that covered
// it are unchanged. A static mutant, in code that runs when a module loads,
// is covered by no test Stryker can name, so a survivor's verdict would be
// reused on every run after, even once a test that kills it is written: the
// nightly kept filing #744's three survivors after #682 killed them. A killed
// static mutant already runs again each time (it names no killing test);
// this forgets the others, so they run again too.

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Each part of Stryker's report as this reads it, keeping every other key it
// holds, so the report Stryker reads back differs only by the mutants left out.
const withTheRest = <S extends Schema.Struct.Fields>(fields: S) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Json)]);

const Mutant = withTheRest({
  status: Schema.String,
  static: Schema.optionalKey(Schema.Boolean),
});

type Mutant = typeof Mutant.Type;

const Report = Schema.fromJsonString(
  withTheRest({
    files: Schema.Record(Schema.String, withTheRest({ mutants: Schema.Array(Mutant) })),
  }),
);

// The verdicts a static mutant can't keep: each says no test noticed it, or
// (a Timeout) that it is unverified.
const UNSETTLED = new Set(["Survived", "NoCoverage", "Timeout"]);

const settled = (mutant: Mutant) => mutant.static !== true || !UNSETTLED.has(mutant.status);

// The incremental report `text`, less the static mutants whose verdict would
// otherwise be reused unchecked. Text that isn't such a report is left for
// Stryker to judge.
export const retestStaticVerdicts = (text: string): string =>
  Option.match(Schema.decodeOption(Report)(text), {
    onNone: () => text,
    onSome: (report) =>
      Schema.encodeSync(Report)({
        ...report,
        files: Object.fromEntries(
          Object.entries(report.files).map(([path, file]) => [
            path,
            { ...file, mutants: file.mutants.filter(settled) },
          ]),
        ),
      }),
  });
