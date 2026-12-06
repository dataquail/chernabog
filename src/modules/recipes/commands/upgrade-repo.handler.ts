import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";

import { BundleClient } from "../domain/ports/clients/bundle.client.ts";
import { ChernabogDirClient } from "../domain/ports/clients/chernabog-dir.client.ts";
import { RecipePackagesClient } from "../domain/ports/clients/recipe-packages.client.ts";
import { RecipeRootOps } from "../domain/recipe/recipe.root-ops.ts";
import { copiedOf, decodeRepoManifest } from "../domain/recipe/repo-manifest.value-object.ts";
import { RepoUpgraded, type UpgradeRepoPayload } from "./upgrade-repo.command.ts";

type Left = (typeof RepoUpgraded.Type.left)[number];

const MODULE = /\.(?:ts|js|mts|mjs)$/;

// A flow document, which compiles to the flow file of its name.
const DOCUMENT = /\.ya?ml$/;

export const upgradeRepoHandler = Effect.fn("upgradeRepoHandler")(
  function* (cmd: UpgradeRepoPayload) {
    const { root } = cmd;
    const dir = yield* ChernabogDirClient;
    const bundle = yield* BundleClient;
    const packages = yield* RecipePackagesClient;
    const manifestPath = ".chernabog/package.json";
    const manifest = yield* dir.read(root, manifestPath);

    for (const found of Option.toArray(manifest)) {
      yield* bundle.refuseNewer(found);
    }

    const pinned = yield* Option.match(manifest, {
      onNone: () => Effect.map(bundle.scaffold, (scaffold) => Option.some(scaffold.manifest)),
      onSome: bundle.pinned,
    });

    for (const text of Option.toArray(pinned)) {
      yield* dir.write(root, manifestPath, text);
    }

    const records = Option.getOrElse(
      Option.flatMap(manifest, (text) =>
        Option.map(Result.getSuccess(decodeRepoManifest(text)), copiedOf),
      ),
      () => ({}),
    );

    // A flow a document compiles to is the document's: compiling it again
    // moves it, so it is neither a copy to update nor a hand-written flow.
    const documents = (yield* dir.list(root, ".chernabog/documents"))
      .filter((file) => DOCUMENT.test(file))
      .map((file) => `documents/${file}`);

    const compiled = new Set(
      documents.map((file) => file.replace(DOCUMENT, ".ts").replace(/^documents\//, "flows/")),
    );

    const flows = (yield* dir.list(root, ".chernabog/flows"))
      .filter((file) => MODULE.test(file))
      .map((file) => `flows/${file}`)
      .filter((file) => !compiled.has(file));

    // A package missing from node_modules only hides which flows are copies.
    // Moved pins move the lockfile too, or no snapshot could install it.
    const installing = Option.match(pinned, {
      onNone: () => packages.restore(root),
      onSome: () => packages.sync(root),
    });

    const installed = yield* installing.pipe(
      Effect.andThen(packages.installed(root)),
      Effect.orElseSucceed(() => []),
    );

    // A copy its recipe no longer ships is the repo's own now, as a
    // hand-written flow is: left, its imports checked against the new core.
    const outgrown = new Set(
      RecipeRootOps.outgrown(installed, records, (file) => flows.includes(file)).map(
        (copy) => copy.file,
      ),
    );

    const copied = new Set([
      ...Object.keys(records).filter((file) => !outgrown.has(file)),
      ...RecipeRootOps.copiedIn(
        installed,
        (file) => flows.includes(file) || documents.includes(file),
      ).flatMap(RecipeRootOps.filesOf),
    ]);

    const left: Array<Left> = [];

    const handWritten = [
      ...flows,
      ...(yield* dir.list(root, ".chernabog/stages"))
        .filter((file) => MODULE.test(file))
        .map((file) => `stages/${file}`),
    ].filter((file) => !copied.has(file) && (!Record.has(records, file) || outgrown.has(file)));

    for (const file of handWritten) {
      const path = `.chernabog/${file}`;
      const source = Option.getOrElse(yield* dir.read(root, path), () => "");

      left.push({ file: path, missingImports: bundle.missingImports(source) });
    }

    return RepoUpgraded.make({
      sdkVersion: bundle.sdkVersion,
      pinned: Option.isSome(pinned),
      left,
      packagesInstalled: installed.length > 0,
    });
  },
  withUnitOfWork,
  // Its stores are files on this machine: they have no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);
