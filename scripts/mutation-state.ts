// A mutation run's incremental state (#746). Stryker re-tests a mutant from
// it only when its code, or a test that covers or killed it, changed. A
// static mutant, one that acts as its module loads (a schema, a declaration),
// has no per-test coverage, so a test added since it survived never counts as
// one that covers it, and the old Survived is reused night after night.
// tools/stryker/run.mjs forgets every static survivor, and every static
// mutant no test reached, before each run, which tests them again; they are
// few, and each runs the module's selection once.

type Mutant = { readonly static?: boolean; readonly status: string };

type Report = {
  readonly files: Readonly<Record<string, { readonly mutants: ReadonlyArray<Mutant> }>>;
};

const RETEST = new Set(["Survived", "NoCoverage"]);

const retested = (mutant: Mutant) => mutant.static === true && RETEST.has(mutant.status);

// The incremental report without the static mutants a run must test again.
export const forgetStaticSurvivors = <Incremental extends Report>(
  report: Incremental,
): Incremental => ({
  ...report,
  files: Object.fromEntries(
    Object.entries(report.files).map(([path, file]) => [
      path,
      { ...file, mutants: file.mutants.filter((mutant) => !retested(mutant)) },
    ]),
  ),
});
