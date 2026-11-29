// `bun run mutation <module>`: one module's mutation run, by its config in
// stryker/. It runs in place, so leave the tree alone until it ends.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import { forgetStaticSurvivors } from "../../scripts/mutation-incremental.ts";

const modules = readdirSync("stryker")
  .filter((file) => file.endsWith(".conf.mjs"))
  .map((file) => file.slice(0, -".conf.mjs".length))
  .toSorted();

const [name, ...rest] = process.argv.slice(2);

if (name === undefined || !modules.includes(name)) {
  console.error(
    `Usage: bun run mutation <module> [stryker options]\nModules: ${modules.join(", ")}`,
  );
  process.exit(2);
}

// As base.mjs names it. A cold run (--force) reads none.
const incrementalFile = `reports/mutation/${name}/stryker-incremental.json`;

if (!rest.includes("--force") && existsSync(incrementalFile)) {
  const { report, forgotten } = forgetStaticSurvivors(
    JSON.parse(readFileSync(incrementalFile, "utf8")),
  );

  if (forgotten > 0) {
    writeFileSync(incrementalFile, JSON.stringify(report));
    console.error(`Testing ${forgotten} static mutant(s) that weren't killed again.`);
  }
}

const run = spawnSync("stryker", ["run", `stryker/${name}.conf.mjs`, ...rest], {
  stdio: "inherit",
});

process.exit(run.status ?? 1);
