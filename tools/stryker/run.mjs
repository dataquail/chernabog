// `bun run mutation <module>`: one module's mutation run, by its config in
// stryker/. It runs in place, so leave the tree alone until it ends.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import { retestStaticVerdicts } from "../../scripts/mutation-incremental.ts";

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

// A static mutant's survival is tested again rather than reused from the last
// run's incremental report, which can't tell when a test starts killing it.
const incremental = `reports/mutation/${name}/stryker-incremental.json`;

if (existsSync(incremental)) {
  writeFileSync(incremental, retestStaticVerdicts(readFileSync(incremental, "utf8")));
}

const run = spawnSync("stryker", ["run", `stryker/${name}.conf.mjs`, ...rest], {
  stdio: "inherit",
});

process.exit(run.status ?? 1);
