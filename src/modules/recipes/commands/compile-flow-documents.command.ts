import { Command } from "@effect-server-utils/cqrs";
import * as Schema from "effect/Schema";

import { DocumentProblem, PhaseGap } from "../domain/ports/clients/flow-compiler.client.ts";
import { RecipeFilesFailed } from "../domain/recipe/recipe.errors.ts";

// What became of one document: its flow file written, already as it compiles,
// out of date (only when checking), or not written for its problems.
export class CompiledFlow extends Schema.Class<CompiledFlow, { readonly brand: "CompiledFlow" }>(
  "CompiledFlow",
)({
  flow: Schema.String,
  outcome: Schema.Literals(["wrote", "unchanged", "stale", "problems"]),
  problems: Schema.Array(DocumentProblem),
  typeChecked: Schema.Boolean,
  // The molecules' modules, by file name, that weren't what they compile to,
  // which made a flow file that was stale, or written.
  modules: Schema.optionalKey(Schema.Array(Schema.String)),
  // Why a document that wasn't named was compiled: its flow imports a
  // molecule's module that another document's compile changed.
  because: Schema.optionalKey(Schema.String),
}) {}

// The aliases of package majors .chernabog/package.json changed to install
// those the flows reach (ADR 25, decision 7): added and removed, and then
// installed, or, when checking, left to change.
export class AliasesChanged extends Schema.Class<
  AliasesChanged,
  { readonly brand: "AliasesChanged" }
>("AliasesChanged")({
  added: Schema.Array(Schema.String),
  removed: Schema.Array(Schema.String),
  outcome: Schema.Literals(["installed", "stale"]),
  // False when what some of the flows reach wasn't seen: a document or
  // molecule that won't read, whose aliases are kept, or, when checking, an
  // alias not installed yet, which may reach more.
  complete: Schema.Boolean,
}) {}

export class FlowDocumentsCompiled extends Schema.Class<
  FlowDocumentsCompiled,
  { readonly brand: "FlowDocumentsCompiled" }
>("FlowDocumentsCompiled")({
  flows: Schema.Array(CompiledFlow),
  // A document named that the checkout doesn't have.
  unknown: Schema.Array(Schema.String),
  // The molecules' modules in .chernabog/flows/molecules/ that no flow uses
  // any more, by file name: removed, or, when checking, left to remove. Only
  // a compile of every document, all without problems, can say.
  unusedModules: Schema.Array(Schema.String),
  // The gaps across the repo's flows in what they read and record of phases;
  // left out when the repo's SDK is from before phases.
  phaseGaps: Schema.optionalKey(Schema.Array(PhaseGap)),
  // The aliases changed, when any did.
  aliases: Schema.optionalKey(AliasesChanged),
  // Each package molecule whose contract grew within its major since the
  // last compile, where it is: it compiles, and says so.
  grown: Schema.Array(DocumentProblem),
  // What became of .chernabog/flows/molecules/contracts.json, the contracts
  // the next compile holds each major to; left out when no flow reaches a
  // package's molecule and none was recorded.
  contracts: Schema.optionalKey(Schema.Literals(["wrote", "unchanged", "stale"])),
}) {}

// Compiles the flow documents in .chernabog/documents/ of the checkout at
// `root`, those named or else all, each to its flow file in .chernabog/flows/,
// and the molecules each uses to their modules in .chernabog/flows/molecules/.
// First it installs an alias for each package major the flows reach, and
// drops one nothing reaches; after, it records the contract of each package
// molecule they reach, which the next compile holds its major to.
// A document with problems leaves its flow file as it was. Named, a compile
// also compiles each other document whose flow imports a molecule's module
// that one named changed. With `check`,
// nothing is written: a flow file that isn't what its document compiles to is
// reported as stale. Either way, the phases all the repo's flows read and
// record are checked against each other.
export const CompileFlowDocumentsCommand = Command.make("CompileFlowDocumentsCommand", {
  payload: {
    root: Schema.String,
    names: Schema.Array(Schema.String),
    check: Schema.Boolean,
  },
  success: FlowDocumentsCompiled,
  failure: RecipeFilesFailed,
});

export type CompileFlowDocumentsPayload = Command.Payload<typeof CompileFlowDocumentsCommand>;
