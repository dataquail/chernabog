// `bun run mutation <module>`: one module's mutation run, by its config in
// stryker/. It runs in place, so leave the tree alone until it ends.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import { forgetStaticSurvivors } from "../../scripts/mutation-state.ts";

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

// The incremental state the config names (stryker/base.mjs), less the static
// survivors Stryker would otherwise never test again.
const incremental = `reports/mutation/${name}/stryker-incremental.json`;

if (existsSync(incremental)) {
  const state = JSON.parse(readFileSync(incremental, "utf8"));
  writeFileSync(incremental, JSON.stringify(forgetStaticSurvivors(state)));
}

const run = spawnSync("stryker", ["run", `stryker/${name}.conf.mjs`, ...rest], {
  stdio: "inherit",
});

process.exit(run.status ?? 1);
