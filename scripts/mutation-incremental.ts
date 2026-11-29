// The incremental state a module's mutation run starts from (#747), which
// `bun run mutation` (tools/stryker/run.mjs) rewrites before Stryker reads it.
// Stryker tests a mutant that wasn't killed again only once a test that covers
// it is added, and a static mutant (code that runs once, when its module
// loads) has no covering test: once one survives, every later run reuses that
// result, whatever tests are added for it. So a run forgets each static
// mutant that wasn't killed, and Stryker tests it again against the whole
// selection.

// What this reads of a mutant in Stryker's incremental file, a
// mutation-testing-elements report; the rest of the report is kept as it is.
type Mutant = { readonly status: string; readonly static?: boolean };

type Report<M extends Mutant, F extends { readonly mutants: ReadonlyArray<M> }> = {
  readonly files: Readonly<Record<string, F>>;
};

const UNKILLED: ReadonlySet<string> = new Set(["Survived", "NoCoverage"]);

const unkilledStatic = (mutant: Mutant) => mutant.static === true && UNKILLED.has(mutant.status);

const mutantsIn = (files: Readonly<Record<string, { readonly mutants: ReadonlyArray<Mutant> }>>) =>
  Object.values(files).reduce((sum, file) => sum + file.mutants.length, 0);

// The report without its static mutants that weren't killed, and how many it
// dropped.
export const forgetStaticSurvivors = <
  M extends Mutant,
  F extends { readonly mutants: ReadonlyArray<M> },
  R extends Report<M, F>,
>(
  report: R,
) => {
  const files: Record<string, F> = Object.fromEntries(
    Object.entries(report.files).map(([name, file]) => [
      name,
      { ...file, mutants: file.mutants.filter((mutant) => !unkilledStatic(mutant)) },
    ]),
  );

  return { forgotten: mutantsIn(report.files) - mutantsIn(files), report: { ...report, files } };
};
