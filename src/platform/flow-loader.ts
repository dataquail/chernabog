// Loads flows and steps, TypeScript modules in a repo's .chernabog/, into this
// process. Their imports of `effect`, any `effect/*` subpath and
// `@chernabog/core` resolve to the copies bundled in the binary, so there is
// always one `effect` and one core, and the binary chooses them, for packages
// in node_modules that import them too. Everything else, @chernabog/sdk
// first, resolves from .chernabog/node_modules, installed from
// .chernabog/package.json: each repo runs the blocks it pins, over this
// binary's core.
//
// A flow is a file in .chernabog/flows/, named for it, or imported from a
// recipe package: config.yaml's `flows.<name>.from: "<package>/<recipe>"`
// names the recipe whose flow runs under that name, from
// .chernabog/node_modules. A name that is both is refused.

import * as Core from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  formatRecipeRef,
  parseRecipeRef,
  RecipePackageManifest,
} from "../kernel/recipe-package.value-object.ts";
import { effectModules, effectRoot } from "./effect-modules.ts";

export class LoadError extends Schema.TaggedError<LoadError, { readonly brand: "LoadError" }>()(
  "LoadError",
  {
    path: Schema.String,
    message: Schema.String,
  },
) {}

// A flow that a trigger finds work for, or a manual one a person names its work for.
const FLOW_EXPORT = "defineFlow({ trigger, workflow }) or defineFlow({ item, workflow })";

// Registered once, when this module is first imported, before any flow is.
Bun.plugin({
  name: "chernabog-bundled-modules",
  setup(build) {
    build.module("effect", () => ({ exports: { ...effectRoot }, loader: "object" }));

    for (const [specifier, module] of Object.entries(effectModules)) {
      build.module(specifier, () => ({ exports: { ...module }, loader: "object" }));
    }

    build.module("@chernabog/core", () => ({ exports: { ...Core }, loader: "object" }));
  },
});

// What a flow module must export: a workflow, and a trigger that finds its
// work, an item lookup a person names it by, or both. Its effects and
// functions are checked by shape, as code can only be.
const FlowDefinition = Schema.declare(
  (module): module is Core.Flow =>
    Predicate.hasProperty(module, "workflow") &&
    Predicate.isFunction(module.workflow) &&
    ((Predicate.hasProperty(module, "trigger") && Effect.isEffect(module.trigger)) ||
      (!Predicate.hasProperty(module, "trigger") &&
        Predicate.hasProperty(module, "item") &&
        Predicate.isFunction(module.item))),
  { title: FLOW_EXPORT },
);

const StageDefinition = Schema.declare(
  (module): module is Core.Stage<unknown, unknown, unknown> =>
    Predicate.hasProperty(module, "input") &&
    Predicate.hasProperty(module, "output") &&
    Predicate.hasProperty(module, "run") &&
    Schema.isSchema(module.input) &&
    Schema.isSchema(module.output) &&
    Predicate.isFunction(module.run),
  { title: "defineStage({ input, output, run })" },
);

// A repo's flow or step, imported from its path. Its exports are checked before use.
const importRepoModule = (path: string) => import(path);

const importDefault = <A>(path: string, definition: Schema.Codec<A, A>, what: string) =>
  Effect.tryPromise({
    try: () => importRepoModule(path),
    catch: (error) => new LoadError({ path, message: Core.describeError(error) }),
  }).pipe(
    Effect.flatMap((module) =>
      Schema.decodeUnknownEffect(Schema.Struct({ default: definition }))(module),
    ),
    Effect.map((module) => module.default),
    Effect.mapError((error) => {
      if (Schema.is(LoadError)(error)) {
        return error;
      }

      return new LoadError({ path, message: `${what} must be the module's default export` });
    }),
  );

type DocumentIssue = { readonly path: string; readonly message: string };

// A repo's Effect stage as the SDK describes it: the name a document runs it
// by, and its schemas.
export type DescribedStage = {
  readonly name: string;
  readonly input: Core.Stage<unknown, unknown, unknown>["input"];
  readonly output: Core.Stage<unknown, unknown, unknown>["output"];
};

// What compiling a flow document takes of the repo's SDK. An SDK from before
// stages ignores what it isn't given room for, and reads no stage step.
export type DocumentCompiler = {
  readonly read: (value: Core.Json) => Result.Result<Core.Json, ReadonlyArray<DocumentIssue>>;
  readonly generate: (
    document: Core.Json,
    sdk?: string,
    // The files in the repo's .chernabog/stages/.
    stages?: ReadonlyArray<string>,
  ) => Result.Result<string, ReadonlyArray<DocumentIssue>>;
  readonly describe: (stages?: ReadonlyArray<DescribedStage>) => Core.Json;
  // The gaps across a repo's documents in what they read and record of
  // phases, the flows without one named as declaring nothing; none in an SDK
  // from before phases.
  readonly phaseGaps?: (
    documents: ReadonlyArray<Core.Json>,
    undeclared: ReadonlyArray<string>,
  ) => ReadonlyArray<Core.Json>;
};

// Where a molecule is from (ADR 25, decision 7): the repo's own
// .chernabog/molecules/, or a package at the major a flow names it by.
export type MoleculeScope =
  | { readonly kind: "local" }
  | {
      readonly kind: "package";
      readonly package: string;
      readonly major: number;
      readonly version: string;
    };

// A molecule document as a repo has it, the file it is in, which a problem
// in it names, and where it is from.
export type MoleculeSource = {
  readonly origin: string;
  readonly contents: Core.Json;
  readonly scope: MoleculeScope;
};

// A problem compiling a flow: in its document, or, with an origin, in the
// molecule document there.
export type FlowIssue = DocumentIssue & { readonly origin?: string };

// What an organism compiles to: its flow file, and the module of each
// molecule it reaches, by file name, which the flow imports from molecules/
// beside it.
export type CompiledOrganism = {
  readonly flow: string;
  readonly modules: ReadonlyArray<{
    readonly module: string;
    readonly source: string;
    // The molecule's file, which a type problem in its module is placed in.
    readonly origin?: string;
  }>;
  // The contract of each package's molecule it reaches, as the next compile
  // holds its major to, and what grew in one; none from an SDK before
  // molecules had majors.
  readonly contracts?: { readonly [name: string]: Core.Json };
  readonly notices?: ReadonlyArray<FlowIssue>;
};

// What compiling a flow document over molecules (ADR 25) takes of the
// repo's SDK; none in an SDK from before molecules.
export type MoleculeCompiler = {
  readonly compileFlow: (input: {
    readonly document: Core.Json;
    readonly molecules: ReadonlyArray<MoleculeSource>;
    readonly recorded?: { readonly [name: string]: Core.Json };
    readonly sdk?: string;
    readonly stages?: ReadonlyArray<string>;
  }) => Result.Result<CompiledOrganism, ReadonlyArray<FlowIssue>>;
  readonly phaseGaps: (
    documents: ReadonlyArray<Core.Json>,
    undeclared: ReadonlyArray<string>,
    molecules: ReadonlyArray<MoleculeSource>,
  ) => ReadonlyArray<Core.Json>;
  // The package majors the documents reach through these molecules, as the
  // aliases .chernabog/package.json installs them by; none in an SDK whose
  // molecules have no majors.
  readonly aliasesReached?: (
    documents: ReadonlyArray<Core.Json>,
    molecules: ReadonlyArray<MoleculeSource>,
  ) => ReadonlyArray<string>;
};

const isMoleculeCompiler = (molecules: unknown): molecules is MoleculeCompiler =>
  Predicate.hasProperty(molecules, "compileFlow") &&
  Predicate.hasProperty(molecules, "phaseGaps") &&
  Predicate.isFunction(molecules.compileFlow) &&
  Predicate.isFunction(molecules.phaseGaps);

// An SDK's Molecules of another shape than this binary knows is read as none,
// so its documents compile alone rather than not at all.
const CompilingSdk = Schema.Struct({
  Compose: Schema.declare(
    (compose): compose is DocumentCompiler =>
      Predicate.hasProperty(compose, "read") &&
      Predicate.hasProperty(compose, "generate") &&
      Predicate.hasProperty(compose, "describe") &&
      Predicate.isFunction(compose.read) &&
      Predicate.isFunction(compose.generate) &&
      Predicate.isFunction(compose.describe),
    { title: "Compose" },
  ),
});

// The SDK a repo pins, from its node_modules: its root index, which a
// compiled binary's resolver goes by (packages/sdk/index.ts).
const importRepoSdk = (configDir: string) =>
  Effect.tryPromise({
    try: () => importRepoModule(`${configDir}/node_modules/@chernabog/sdk/index.ts`),
    catch: (error) =>
      new LoadError({
        path: configDir,
        message: `can't load @chernabog/sdk from ${configDir}, which bun install there installs: ${Core.describeError(error)}`,
      }),
  });

// The flow document compiler of the SDK a repo pins, from its node_modules,
// with its molecules' compiler when it has one.
export const loadRepoSdk = (configDir: string) =>
  importRepoSdk(configDir).pipe(
    Effect.flatMap((module) =>
      Schema.decodeUnknownEffect(CompilingSdk)(module).pipe(
        Effect.mapError(
          () =>
            new LoadError({
              path: configDir,
              message: `the @chernabog/sdk in ${configDir} can't compile flow documents; chernabog recipes upgrade moves it to one that can`,
            }),
        ),
        Effect.map((sdk) => ({
          ...sdk.Compose,
          molecules: Option.filter(
            Option.flatMap(
              Option.liftPredicate(module, (found) => Predicate.hasProperty(found, "Molecules")),
              (found) => Option.some(found.Molecules),
            ),
            isMoleculeCompiler,
          ),
        })),
      ),
    ),
  );

// One of a repo's CI flows as its SDK's Events.workflowOn takes it: its name,
// the logins it runs as, and what it declares (Events.of).
export type CiFlowEvents = {
  readonly flow: string;
  readonly personas: ReadonlyArray<string>;
  readonly declared: unknown;
};

// What the plan job takes of the SDK a repo pins: its Events (#457), which
// say what a flow declares, the routes from each GitHub event to the CI flows
// and items it concerns, and the flows an event's payload wakes, its guards
// kept. Its values are the SDK's, which the caller decodes.
export type EventRouting = {
  readonly of: (flow: Core.Flow) => Option.Option<unknown>;
  readonly workflowOn: (
    flows: ReadonlyArray<CiFlowEvents>,
    options: { readonly ciWorkflows: ReadonlyArray<string>; readonly own?: string },
  ) => {
    readonly on: unknown;
    readonly routes: ReadonlyArray<unknown>;
    readonly notes: ReadonlyArray<string>;
  };
  readonly wokenBy: (
    routes: ReadonlyArray<unknown>,
    event: string,
    payload: Core.Json,
  ) => ReadonlyArray<unknown>;
  // The items a finished CI run settles a wait of: those whose record's data,
  // among `records`, names its head commit or one of its pull requests.
  readonly parkedOn: (
    records: ReadonlyArray<readonly [string, Core.Json]>,
    run: { readonly sha: string; readonly pullRequests: ReadonlyArray<number> },
  ) => ReadonlyArray<string>;
};

const RoutingSdk = Schema.Struct({
  Events: Schema.declare(
    (events): events is EventRouting =>
      Predicate.hasProperty(events, "of") &&
      Predicate.hasProperty(events, "workflowOn") &&
      Predicate.hasProperty(events, "wokenBy") &&
      Predicate.hasProperty(events, "parkedOn") &&
      Predicate.isFunction(events.of) &&
      Predicate.isFunction(events.workflowOn) &&
      Predicate.isFunction(events.wokenBy) &&
      Predicate.isFunction(events.parkedOn),
    { title: "Events" },
  ),
});

// The SDK's Events, from the repo's node_modules: none for an SDK from before
// flows declared the events that wake them.
export const loadRepoEvents = (configDir: string) =>
  Effect.map(importRepoSdk(configDir), (module) =>
    Option.map(Schema.decodeUnknownOption(RoutingSdk)(module), (sdk) => sdk.Events),
  );

// What `chernabog progress backfill` takes of the SDK a repo pins: its
// Backfill (ADR 21), which surveys the open items with no record as the
// repo's personas (Repo.personas, its committed config's) and writes the
// phases it found. Its findings are the SDK's, plain JSON, which the caller
// decodes and hands back to `apply`.
export type ProgressBackfill = {
  readonly survey: Effect.Effect<
    ReadonlyArray<unknown>,
    Core.GitHubError | Core.ProgressError,
    Core.GitHub | Core.Progress | Core.Repo
  >;
  readonly apply: (
    findings: ReadonlyArray<unknown>,
  ) => Effect.Effect<ReadonlyArray<unknown>, Core.ProgressError, Core.Progress>;
};

const BackfillSdk = Schema.Struct({
  Backfill: Schema.declare(
    (backfill): backfill is ProgressBackfill =>
      Predicate.hasProperty(backfill, "survey") &&
      Predicate.hasProperty(backfill, "apply") &&
      Effect.isEffect(backfill.survey) &&
      Predicate.isFunction(backfill.apply),
    { title: "Backfill" },
  ),
});

// The SDK's Backfill, from the repo's node_modules: none for an SDK from
// before it.
export const loadRepoBackfill = (configDir: string) =>
  Effect.map(importRepoSdk(configDir), (module) =>
    Option.map(Schema.decodeUnknownOption(BackfillSdk)(module), (sdk) => sdk.Backfill),
  );

// What `chernabog progress anomalies` takes of the SDK a repo pins: its
// Ledger (ADR 21, decision 5), which surveys every record that fails the
// check, as the repo's personas (Repo.personas) see it, and acknowledges the ones
// a person says are right. Its anomalies are the SDK's, plain JSON, which the
// caller decodes and hands back to `acknowledge`.
export type ProgressLedger = {
  readonly survey: Effect.Effect<
    ReadonlyArray<unknown>,
    Core.ProgressError,
    Core.Progress | Core.Repo
  >;
  readonly acknowledge: (
    anomalies: ReadonlyArray<unknown>,
  ) => Effect.Effect<ReadonlyArray<unknown>, Core.ProgressError, Core.Progress>;
  // Every open item whose status labels differ from their projection, for
  // `chernabog doctor`; none in an SDK from before the projector (#569).
  readonly labelDrift?: Effect.Effect<
    ReadonlyArray<unknown>,
    { readonly message: string },
    Core.Progress | Core.Repo | Core.GitHub
  >;
};

const LedgerSdk = Schema.Struct({
  Ledger: Schema.declare(
    (ledger): ledger is ProgressLedger =>
      Predicate.hasProperty(ledger, "survey") &&
      Predicate.hasProperty(ledger, "acknowledge") &&
      Effect.isEffect(ledger.survey) &&
      Predicate.isFunction(ledger.acknowledge),
    { title: "Ledger" },
  ),
});

// The SDK's Ledger, from the repo's node_modules: none for an SDK from before
// sources checked the records they read.
export const loadRepoLedger = (configDir: string) =>
  Effect.map(importRepoSdk(configDir), (module) =>
    Option.map(Schema.decodeUnknownOption(LedgerSdk)(module), (sdk) => sdk.Ledger),
  );

const MODULE_EXTENSIONS = [".ts", ".js", ".mts", ".mjs"];

const flowName = (file: string) =>
  Arr.findFirst(MODULE_EXTENSIONS, (extension) => file.endsWith(extension)).pipe(
    Option.map((extension) => file.slice(0, -extension.length)),
  );

// Each flow module in <configDir>/flows/, as [name, file], in name order.
const localFlowFiles = (configDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = `${configDir}/flows`;

    if (!(yield* fs.exists(directory))) {
      return [];
    }

    return Arr.sort(yield* fs.readDirectory(directory), Order.String).flatMap((file) => {
      if (file.endsWith(".d.ts") || file.includes(".test.")) {
        return [];
      }

      return Option.toArray(
        Option.map(flowName(file), (name) => [name, `${directory}/${file}`] as const),
      );
    });
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      Effect.fail(new LoadError({ path: configDir, message: error.message })),
    ),
  );

// Where an imported flow comes from: the recipe package, as installed, and
// the recipe in it.
export type FlowSource = {
  readonly package: string;
  readonly version: string;
  readonly recipe: string;
  // The package's directory under .chernabog/node_modules.
  readonly dir: string;
};

// How a flow's source reads to a person: `@acme/recipes@2.1.0`.
export const describeSource = (source: FlowSource) => `${source.package}@${source.version}`;

// What the loader reads of config.yaml: the flows imported from packages.
const ImportsFile = Schema.Struct({
  flows: Schema.optionalKey(
    Schema.NullOr(
      Schema.Record(
        Schema.String,
        Schema.NullOr(Schema.Struct({ from: Schema.optionalKey(Schema.String) })),
      ),
    ),
  ),
});

const PackageJson = Schema.fromJsonString(RecipePackageManifest);

// config.yaml's `flows.<name>.from`, by flow name; none without config.yaml.
export const flowImports = (configDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${configDir}/config.yaml`;

    if (!(yield* fs.exists(path))) {
      return new Map<string, string>();
    }

    const text = yield* fs.readFileString(path);

    // Read only for `from`; repo-config.ts decodes the whole file.
    const file = yield* Effect.try({
      try: () => Schema.decodeUnknownEffect(ImportsFile)(Bun.YAML.parse(text)),
      catch: (error) => new LoadError({ path, message: Core.describeError(error) }),
    }).pipe(
      Effect.flatten,
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(new LoadError({ path, message: error.message })),
      ),
    );

    return new Map(
      Object.entries(file.flows ?? {}).flatMap(([name, settings]) =>
        Option.toArray(
          Option.map(Option.fromUndefinedOr(settings?.from), (from) => [name, from] as const),
        ),
      ),
    );
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      Effect.fail(new LoadError({ path: configDir, message: error.message })),
    ),
  );

// Recipe packages to read from a directory of their own, by name, in place of
// the version installed in .chernabog/: a checkout of a package being written,
// which `chernabog rehearse --package` runs.
export type PackageOverrides = ReadonlyMap<string, string>;

const NO_OVERRIDES: PackageOverrides = new Map();

// A recipe package's checkout, read in place of the version installed: its
// name, version and directory; fails when the directory isn't a recipe package.
export const packageOverride = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const real = yield* fs.realPath(dir);

    const manifest = yield* Schema.decodeEffect(PackageJson)(
      yield* fs.readFileString(`${real}/package.json`),
    ).pipe(
      Effect.mapError(
        (error) =>
          new LoadError({
            path: `${real}/package.json`,
            message: `isn't a recipe package: ${error.message}`,
          }),
      ),
    );

    return { name: manifest.name, version: manifest.version, dir: real };
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      Effect.fail(new LoadError({ path: dir, message: error.message })),
    ),
  );

// Where a recipe package is read from.
export const packageDirOf = (configDir: string, name: string, overrides: PackageOverrides) =>
  Option.getOrElse(
    Option.fromUndefinedOr(overrides.get(name)),
    () => `${configDir}/node_modules/${name}`,
  );

// The flow module `flows.<name>.from` names, and where it comes from; fails,
// naming the package, when it or the recipe isn't installed.
const resolveImport = (
  configDir: string,
  name: string,
  from: string,
  overrides: PackageOverrides,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const ref = parseRecipeRef(from);
    const dir = packageDirOf(configDir, ref.package, overrides);
    const where = `flows.${name}.from in config.yaml names ${from}`;

    if (!(yield* fs.exists(`${dir}/package.json`))) {
      return yield* new LoadError({
        path: `${configDir}/config.yaml`,
        message: `${where}, but ${ref.package} isn't installed in .chernabog/; add it to package.json's dependencies (chernabog recipes add --import ${from} does), install it there and commit the lockfile`,
      });
    }

    const manifest = yield* Schema.decodeEffect(PackageJson)(
      yield* fs.readFileString(`${dir}/package.json`),
    ).pipe(
      Effect.mapError(
        (error) =>
          new LoadError({
            path: `${dir}/package.json`,
            message: `${where}, but ${ref.package} isn't a recipe package: ${error.message}`,
          }),
      ),
    );

    const recipe = yield* Effect.fromOption(
      Option.fromUndefinedOr(manifest.chernabog.recipes[ref.name]),
    ).pipe(
      Effect.mapError(
        () =>
          new LoadError({
            path: `${dir}/package.json`,
            message: `${where}, but ${ref.package} ${manifest.version} has no recipe named ${ref.name} (it has: ${Object.keys(manifest.chernabog.recipes).join(", ")})`,
          }),
      ),
    );

    // A flow document is the team's file: a repo copies and compiles it,
    // and runs nothing from the package's YAML.
    const flow = yield* Effect.fromOption(Option.fromUndefinedOr(recipe.flow)).pipe(
      Effect.mapError(
        () =>
          new LoadError({
            path: `${dir}/package.json`,
            message: `${where}, but ${ref.package}'s ${ref.name} is a flow document, which a repo copies rather than imports: remove flows.${ref.name}.from, then chernabog recipes add ${formatRecipeRef(ref)}`,
          }),
      ),
    );

    const source: FlowSource = {
      package: ref.package,
      version: manifest.version,
      recipe: ref.name,
      dir,
    };

    return { path: `${dir}/${flow}`, source };
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      Effect.fail(new LoadError({ path: configDir, message: error.message })),
    ),
  );

type FlowFile = {
  readonly name: string;
  readonly path: string;
  readonly source: Option.Option<FlowSource>;
};

// Every flow, local or imported, in name order. A name that is both is refused.
const flowFiles = (configDir: string, overrides: PackageOverrides = NO_OVERRIDES) =>
  Effect.gen(function* () {
    const local = yield* localFlowFiles(configDir);
    const imports = yield* flowImports(configDir);

    const files: Array<FlowFile> = local.map(([name, path]) => ({
      name,
      path,
      source: Option.none(),
    }));

    for (const [name, from] of imports) {
      for (const [, path] of local.filter(([localName]) => localName === name)) {
        return yield* new LoadError({
          path,
          message: `flows.${name} in config.yaml imports ${from}, and ${path.slice(configDir.length + 1)} is a flow of the same name; remove the file, or the from (chernabog recipes eject ${name} copies the imported flow in)`,
        });
      }

      const resolved = yield* resolveImport(configDir, name, from, overrides);
      files.push({ name, path: resolved.path, source: Option.some(resolved.source) });
    }

    return Arr.sort(
      files,
      Order.mapInput(Order.String, (file: FlowFile) => file.name),
    );
  });

// Where each imported flow comes from, by name, without importing any code.
export const flowSources = (configDir: string) =>
  Effect.map(
    flowFiles(configDir),
    (files) =>
      new Map(
        files.flatMap((file) =>
          Option.toArray(Option.map(file.source, (source) => [file.name, source] as const)),
        ),
      ),
  );

// The sources of the flows loadFlows imported, by the flow it exported.
const sources = new WeakMap<Core.Flow, FlowSource>();

// Where a loaded flow comes from: its package, for one imported; none for a
// flow in the repo.
export const flowSourceOf = (flow: Core.Flow) => Option.fromUndefinedOr(sources.get(flow));

// The plan a flow compiled from a flow document carries, as its SDK's
// `assemble` gives it: the document's tree as data, which the runs module
// decodes. None for a flow written in TypeScript.
export const flowPlanOf = (flow: Core.Flow): Option.Option<Core.Json> => {
  if (!Predicate.hasProperty(flow, "plan")) {
    return Option.none();
  }

  return Schema.decodeUnknownOption(Schema.Json)(flow.plan);
};

// What a flow carries beside its keys, as its SDK gives it: a compiled flow's
// plan, and the GitHub events any flow declares (the SDK's Events.declare).
const CARRIED = ["plan", "events"] as const;

// A copy of a flow, with what it carries, which isn't enumerable, so a spread
// alone would leave it behind.
const copyOf = (flow: Core.Flow): Core.Flow =>
  CARRIED.reduce<Core.Flow>(
    (copy, key) =>
      Option.match(Option.fromUndefinedOr(Object.getOwnPropertyDescriptor(flow, key)), {
        onNone: () => copy,
        onSome: (carried) => Object.defineProperty(copy, key, { value: carried.value }),
      }),
    { ...flow },
  );

// The names of the flows in <configDir>/flows/, without importing them, so
// listing an untrusted .chernabog/ runs none of its code.
// An imported flow is named without its package, which needn't be installed:
// a fresh clone lists its flows before anyone runs bun install there.
export const flowNames = (configDir: string) =>
  Effect.gen(function* () {
    const local = (yield* localFlowFiles(configDir)).map(([name]) => name);
    const imported = [...(yield* flowImports(configDir)).keys()];

    return Arr.sort(Arr.dedupe([...local, ...imported]), Order.String);
  });

// Every flow, by name: those in <configDir>/flows/, by file name, and those
// imported from recipe packages, by the name config.yaml gives them. An
// imported flow is a copy of the package's module, so two names importing one
// recipe each keep their own source.
export const loadFlows = (configDir: string, overrides: PackageOverrides = NO_OVERRIDES) =>
  Effect.gen(function* () {
    const flows = new Map<string, Core.Flow>();

    for (const file of yield* flowFiles(configDir, overrides)) {
      const loaded = yield* importDefault(file.path, FlowDefinition, FLOW_EXPORT);

      const flow = Option.match(file.source, {
        onNone: () => loaded,
        onSome: (source) => {
          const imported = copyOf(loaded);
          sources.set(imported, source);

          return imported;
        },
      });

      flows.set(file.name, flow);
    }

    return flows;
  });

export type StageModule = { readonly kind: "effect" | "shell"; readonly path: string };

// A step is <name>.ts (an Effect step) or an executable <name> (a shell step),
// in <dir>/stages/.
const stageIn = (dir: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    for (const extension of MODULE_EXTENSIONS) {
      const path = `${dir}/stages/${name}${extension}`;

      if (yield* fs.exists(path)) {
        return Option.some<StageModule>({ kind: "effect", path });
      }
    }

    const path = `${dir}/stages/${name}`;

    if (yield* fs.exists(path)) {
      return Option.some<StageModule>({ kind: "shell", path });
    }

    return Option.none<StageModule>();
  }).pipe(Effect.orElseSucceed(() => Option.none<StageModule>()));

// A step, in the repo's .chernabog/stages/, or, for a flow imported from a
// package, in the package's stages/ after it.
export const findStage = (configDir: string, name: string, packageDir = Option.none<string>()) =>
  Effect.gen(function* () {
    for (const dir of [configDir, ...Option.toArray(packageDir)]) {
      const found = yield* stageIn(dir, name);

      if (Option.isSome(found)) {
        return found;
      }
    }

    return Option.none<StageModule>();
  });

export const loadStage = (path: string) =>
  importDefault(path, StageDefinition, "defineStage({ input, output, run })");
