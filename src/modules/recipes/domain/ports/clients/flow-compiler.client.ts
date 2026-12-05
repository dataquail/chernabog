import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { type RecipeFilesFailed } from "../../recipe/recipe.errors.ts";

// What is wrong with a flow document, at the line and column of the document
// it is about, and by the path to it there: steps[2].in.worktree.
export class DocumentProblem extends Schema.Class<
  DocumentProblem,
  { readonly brand: "DocumentProblem" }
>("DocumentProblem")({
  file: Schema.String,
  line: Schema.Int,
  column: Schema.Int,
  path: Schema.String,
  message: Schema.String,
}) {}

// A gap between what a repo's flows read and record of phases, as the repo's
// SDK finds it across them: a phase read that no flow records, or recorded
// that no flow reads though a source the SDK has would. Certain unless some
// flow, one without a document, declares nothing.
export class PhaseGap extends Schema.Class<PhaseGap, { readonly brand: "PhaseGap" }>("PhaseGap")({
  gap: Schema.Literals(["unrecorded", "unread", "misplaced"]),
  item: Schema.String,
  phase: Schema.String,
  certain: Schema.Boolean,
  message: Schema.String,
}) {}

// A molecule's generated module (ADR 25), by its file name in
// .chernabog/flows/molecules/, which a flow file imports it from.
export type GeneratedModule = { readonly module: string; readonly source: string };

// What compiling one document came to: the flow file it compiles to, none when
// it has problems, with the modules of the molecules it uses; and whether its
// wires' types were checked, which takes TypeScript installed beside the repo
// and a document with no other problems: with problems, true says they are
// what the types' check found.
export type CompiledDocument = {
  readonly source: Option.Option<string>;
  readonly modules: ReadonlyArray<GeneratedModule>;
  readonly problems: ReadonlyArray<DocumentProblem>;
  readonly typeChecked: boolean;
  // The contract of each package's molecule it reaches, by the name a flow
  // uses it by, for the next compile to hold its major to; and where one of
  // them grew its contract since the last compile recorded it.
  readonly contracts: RecordedContracts;
  readonly grown: ReadonlyArray<DocumentProblem>;
};

// The contracts a compile recorded of the package molecules the flows reach
// (ADR 25, decision 7), by the name a flow uses each by, as the repo's SDK
// writes them: this binary only keeps them.
// The majors reached, and whether every document and molecule read, so
// nothing a major is reached through went unseen.
export type AliasesReached = {
  readonly aliases: ReadonlyArray<string>;
  readonly complete: boolean;
};

export type RecordedContracts = { readonly [name: string]: Schema.Json };

// The flow documents in a checkout's .chernabog/documents/, compiled by the
// @chernabog/sdk the repo pins, which is the one its flows run with.
export type FlowCompilerClientService = {
  // Everything a document can use, as the repo's SDK says it.
  readonly catalogue: (root: string) => Effect.Effect<Schema.Json, RecipeFilesFailed>;
  // Each document's flow name, in name order.
  readonly documents: (root: string) => Effect.Effect<ReadonlyArray<string>, RecipeFilesFailed>;
  // Compiles a document, holding each package molecule's major to the
  // contract `recorded` has of it.
  readonly compile: (
    root: string,
    flow: string,
    recorded: RecordedContracts,
  ) => Effect.Effect<CompiledDocument, RecipeFilesFailed>;
  // The package majors the documents reach through the molecules installed,
  // as the aliases .chernabog/package.json installs them by (`acme-ci@2`);
  // none from an SDK whose molecules have no majors.
  readonly aliasesReached: (
    root: string,
  ) => Effect.Effect<Option.Option<AliasesReached>, RecipeFilesFailed>;
  // The contracts the last compile recorded, in
  // .chernabog/flows/molecules/contracts.json; none recorded is empty.
  readonly recordedContracts: (root: string) => Effect.Effect<RecordedContracts, RecipeFilesFailed>;
  readonly writeContracts: (
    root: string,
    contracts: RecordedContracts,
  ) => Effect.Effect<void, RecipeFilesFailed>;
  // The gaps across the repo's flows in what they read and record of phases;
  // none from an SDK from before phases, which can't say.
  readonly phaseGaps: (
    root: string,
  ) => Effect.Effect<Option.Option<ReadonlyArray<PhaseGap>>, RecipeFilesFailed>;
  // The flow file as it stands; none when there is none.
  readonly written: (
    root: string,
    flow: string,
  ) => Effect.Effect<Option.Option<string>, RecipeFilesFailed>;
  readonly write: (
    root: string,
    flow: string,
    source: string,
  ) => Effect.Effect<void, RecipeFilesFailed>;
  // A molecule's module as it stands; none when there is none.
  readonly writtenModule: (
    root: string,
    module: string,
  ) => Effect.Effect<Option.Option<string>, RecipeFilesFailed>;
  readonly writeModule: (
    root: string,
    module: string,
    source: string,
  ) => Effect.Effect<void, RecipeFilesFailed>;
  // The molecules' modules a compile generated, by file name: a file there
  // that doesn't say it was generated is a person's, and never listed.
  readonly generatedModules: (
    root: string,
  ) => Effect.Effect<ReadonlyArray<string>, RecipeFilesFailed>;
  readonly removeModule: (root: string, module: string) => Effect.Effect<void, RecipeFilesFailed>;
  // Each flow file in .chernabog/flows/, by flow, with the molecules'
  // modules it imports, by file name: what a flow uses, whether a document
  // compiles to it or not.
  readonly flowImports: (
    root: string,
  ) => Effect.Effect<ReadonlyArray<FlowImports>, RecipeFilesFailed>;
};

export type FlowImports = { readonly flow: string; readonly modules: ReadonlyArray<string> };

export class FlowCompilerClient extends Context.Service<
  FlowCompilerClient,
  FlowCompilerClientService
>()("FlowCompilerClient") {}
