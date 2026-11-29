// Forgets, in a module's incremental file, every static mutant it didn't see
// killed (#745). Stryker reuses an earlier result while the mutant's code and
// the tests that covered it are unchanged. A static mutant, in code that runs
// once when a module loads, has no covering tests (the whole selection runs
// against it), so a test added since never invalidates its old result: a
// survivor stays one after the test that kills it lands. Forgotten, it runs
// again, at the cost of one run of the selection each. A killed one records
// the tests that killed it, so Stryker runs it again when one of those changes.

import { existsSync, readFileSync, writeFileSync } from "node:fs";

const stale = (mutant) => mutant.static === true && mutant.status !== "Killed";

export const forgetStaleStatics = (path) => {
  if (!existsSync(path)) {
    return;
  }

  const report = JSON.parse(readFileSync(path, "utf8"));

  for (const file of Object.values(report.files ?? {})) {
    file.mutants = file.mutants.filter((mutant) => !stale(mutant));
  }

  writeFileSync(path, JSON.stringify(report));
};
