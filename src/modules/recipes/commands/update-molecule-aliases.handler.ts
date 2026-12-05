import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { ChernabogDirClient } from "../domain/ports/clients/chernabog-dir.client.ts";
import {
  type DocumentProblem,
  FlowCompilerClient,
} from "../domain/ports/clients/flow-compiler.client.ts";
import { RecipePackagesClient } from "../domain/ports/clients/recipe-packages.client.ts";
import { RecipeFilesFailed } from "../domain/recipe/recipe.errors.ts";
import {
  aliasesIn,
  decodeRepoManifest,
  withAliases,
} from "../domain/recipe/repo-manifest.value-object.ts";
import {
  MoleculeAliasesUpdated,
  type UpdateMoleculeAliasesPayload,
} from "./update-molecule-aliases.command.ts";

const MANIFEST = ".chernabog/package.json";

const LOCK = ".chernabog/bun.lock";

const unavailable = (error: { readonly message: string }) =>
  new RecipeFilesFailed({ message: error.message });

// A problem as a person would tell it from another.
const said = (problem: DocumentProblem) => `${problem.file}\t${problem.path}\t${problem.message}`;

// Every problem the flow documents compile to, held to the contracts recorded.
const problemsOf = (root: string) =>
  Effect.gen(function* () {
    const compiler = yield* FlowCompilerClient;
    const recorded = yield* compiler.recordedContracts(root);

    const compiled = yield* Effect.forEach(yield* compiler.documents(root), (flow) =>
      compiler.compile(root, flow, recorded),
    );

    return compiled.flatMap((each) => each.problems);
  });

export const updateMoleculeAliasesHandler = Effect.fn("updateMoleculeAliasesHandler")(
  function* ({ root }: UpdateMoleculeAliasesPayload) {
    const dir = yield* ChernabogDirClient;
    const packages = yield* RecipePackagesClient;
    const manifest = yield* dir.read(root, MANIFEST);
    const lock = yield* dir.read(root, LOCK);

    const aliases = Option.match(
      Option.flatMap(manifest, (text) => Result.getSuccess(decodeRepoManifest(text))),
      { onNone: () => [], onSome: aliasesIn },
    ).map((each) => each.alias);

    if (aliases.length === 0 || Option.isNone(manifest)) {
      return new MoleculeAliasesUpdated({ moves: [], refused: [] });
    }

    const versions = Effect.forEach(aliases, (alias) => packages.installedVersion(root, alias));
    const before = yield* versions;
    const problemsBefore = new Set((yield* problemsOf(root)).map(said));

    yield* packages.updateAliases(root, aliases).pipe(Effect.mapError(unavailable));

    // bun update narrows a range to the release it installed, which for a 0
    // major is one minor: each goes back to its whole major.
    const narrowed = yield* dir.read(root, MANIFEST);

    for (const text of Option.toArray(narrowed)) {
      for (const widened of Option.toArray(
        yield* Effect.fromResult(withAliases(text, aliases, false)),
      )) {
        yield* dir.write(root, MANIFEST, widened.text);
        yield* packages.sync(root).pipe(Effect.mapError(unavailable));
      }
    }

    const after = yield* versions;

    const moves = aliases.flatMap((alias, index) =>
      Option.toArray(
        Option.filter(
          Option.zipWith(
            Option.flatten(Option.fromUndefinedOr(before[index])),
            Option.flatten(Option.fromUndefinedOr(after[index])),
            (from, to) => ({ name: alias, from, to }),
          ),
          (move) => move.from !== move.to,
        ),
      ),
    );

    if (moves.length === 0) {
      return new MoleculeAliasesUpdated({ moves, refused: [] });
    }

    const refused = (yield* problemsOf(root)).filter(
      (problem) => !problemsBefore.has(said(problem)),
    );

    // A release that gives the documents a problem is left where it was.
    if (refused.length > 0) {
      yield* dir.write(root, MANIFEST, manifest.value);

      for (const text of Option.toArray(lock)) {
        yield* dir.write(root, LOCK, text);
      }

      yield* packages.sync(root).pipe(Effect.mapError(unavailable));
    }

    return new MoleculeAliasesUpdated({ moves, refused });
  },
  withUnitOfWork,
  // Its stores are files on this machine: they have no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);
