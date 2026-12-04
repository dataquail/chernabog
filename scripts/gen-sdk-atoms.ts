// Writes packages/sdk/ATOMS.json: the SDK's atoms and their contracts.
// Run after adding an atom and review the diff: bun scripts/gen-sdk-atoms.ts
// Pass --major at an SDK major, to let atoms change or go.

import { brokenAtoms, currentAtoms, renderAtoms, sdkAtomsFile } from "./sdk-atoms.ts";

const current = currentAtoms();
const file = Bun.file(sdkAtomsFile);
const recorded = (await file.exists()) ? JSON.parse(await file.text()) : {};
const broken = brokenAtoms(recorded, current);

if (broken.length > 0 && !process.argv.includes("--major")) {
  console.error(broken.join("\n"));
  process.exit(1);
}

await Bun.write(sdkAtomsFile, renderAtoms(current));
console.log(`wrote ${sdkAtomsFile}`);
