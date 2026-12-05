import { Command } from "@effect-server-utils/cqrs";
import * as Schema from "effect/Schema";

import { DocumentProblem } from "../domain/ports/clients/flow-compiler.client.ts";
import { RecipeFilesFailed, RecipePackageUnavailable } from "../domain/recipe/recipe.errors.ts";
import { PackageMove } from "./update-recipes.command.ts";

// The aliases moved within their majors, by alias, and the problems the
// documents compiled to after them that they didn't have before: when there
// are any, the move is undone.
export class MoleculeAliasesUpdated extends Schema.Class<
  MoleculeAliasesUpdated,
  { readonly brand: "MoleculeAliasesUpdated" }
>("MoleculeAliasesUpdated")({
  moves: Schema.Array(PackageMove),
  refused: Schema.Array(DocumentProblem),
}) {}

// Moves each alias .chernabog/package.json installs a package's major by
// (ADR 25, decision 7) to the newest release within its major, keeping its
// range the whole major. A move that gives the flow documents a problem they
// didn't have, such as a contract broken within the major, is undone:
// package.json and bun.lock go back as they were, and the problems are
// said. It writes no flow: a compile takes the moves up.
export const UpdateMoleculeAliasesCommand = Command.make("UpdateMoleculeAliasesCommand", {
  payload: { root: Schema.String },
  success: MoleculeAliasesUpdated,
  failure: Schema.Union([RecipeFilesFailed, RecipePackageUnavailable]),
});

export type UpdateMoleculeAliasesPayload = Command.Payload<typeof UpdateMoleculeAliasesCommand>;
