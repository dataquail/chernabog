// Flow documents compiled by the SDK the repo pins, from .chernabog/node_modules,
// as its flows are loaded: this binary holds no blocks of its own. A problem is
// reported where it is in the document. `check`'s already say their path there;
// `tsc`'s are about the generated file, whose comments name the step or trigger
// entry each line came from.

import { printJson } from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import YAML from "yaml";

import { RecipePackageManifest } from "../../../../kernel/recipe-package.value-object.ts";
import { HostEnvironment } from "../../../../platform/environment.ts";
import { Exec } from "../../../../platform/exec.ts";
import { useCheckoutPackages } from "../../../../platform/flow-deps.ts";
import {
  type CompiledOrganism,
  type DocumentCompiler,
  type FlowIssue,
  flowNames,
  LoadError,
  loadRepoSdk,
  loadStage,
  type MoleculeScope,
  type MoleculeSource,
} from "../../../../platform/flow-loader.ts";
import { bunExecutable } from "../../../../platform/self.ts";
import {
  type AliasesReached,
  type CompiledDocument,
  DocumentProblem,
  FlowCompilerClient,
  type GeneratedModule,
  PhaseGap,
  type RecordedContracts,
} from "../../domain/ports/clients/flow-compiler.client.ts";
import { RecipeFilesFailed } from "../../domain/recipe/recipe.errors.ts";
import { aliasesIn, decodeRepoManifest } from "../../domain/recipe/repo-manifest.value-object.ts";

const DOCUMENT = /^(.+)\.ya?ml$/;

// The SDK the checkout at `root` runs its flows with: the one it pins, or its
// own tree's where .chernabog/package.json takes it from there
// (chernabog.fromRepo), put in place of the pinned one as a snapshot puts it,
// so the type check reads the same SDK too.
const repoSdk = (root: string) =>
  useCheckoutPackages(root).pipe(
    Effect.mapError(
      (error) => new LoadError({ path: `${root}/.chernabog`, message: error.message }),
    ),
    Effect.andThen(loadRepoSdk(`${root}/.chernabog`)),
  );

const documentsOf = (root: string) => `${root}/.chernabog/documents`;

const stagesOf = (root: string) => `${root}/.chernabog/stages`;

// A repo's own molecules (ADR 25), beside its documents.
const moleculesOf = (root: string) => `${root}/.chernabog/molecules`;

// Where a compile writes the molecules' modules, beside the flows that import them.
const modulesOf = (root: string) => `${root}/.chernabog/flows/molecules`;

// The contracts a compile recorded of the package molecules the flows reach,
// beside their modules.
const contractsOf = (root: string) => `${modulesOf(root)}/contracts.json`;

const ContractsText = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

// How a molecule's generated module starts, which says a compile wrote it.
const GENERATED_MODULE = "// Generated from the molecule ";

const InstalledPackage = Schema.fromJsonString(RecipePackageManifest);

// A package.json that lists molecules at all, whatever else it says.
const ListsMolecules = Schema.fromJsonString(
  Schema.Struct({ chernabog: Schema.Struct({ molecules: Schema.Json }) }),
);

// A problem of a package's package.json, at its top.
const packageProblem = (pkg: string, path: string, message: string) =>
  new DocumentProblem({
    file: `.chernabog/node_modules/${pkg}/package.json`,
    line: 1,
    column: 1,
    path,
    message,
  });

// Where a flow file imports a molecule's module from.
const MODULE_IMPORT = /["']\.\/molecules\/([^"']+)["']/g;

// A molecule document's name, which says which molecule it is.
const decodeMoleculeName = Schema.decodeUnknownOption(Schema.Struct({ molecule: Schema.String }));

const YAML_FILE = /\.ya?ml$/;

// A molecule document as read: its source, with where it is, as a problem in
// it is shown, and its text, for the problem's line.
type MoleculeFile = MoleculeSource & { readonly text: string };

// What a molecule file holds, as plain data, or why it can't be read.
const parseMolecule = (origin: string, text: string, scope: MoleculeScope) => {
  const parsed = YAML.parseDocument(text, { prettyErrors: false });

  return Option.match(
    Option.liftPredicate(parsed.errors, (errors) => errors.length === 0),
    {
      onNone: () => Option.none<MoleculeFile>(),
      onSome: () =>
        Option.map(Schema.decodeUnknownOption(Schema.Json)(parsed.toJS()), (contents) => ({
          origin,
          contents,
          scope,
          text,
        })),
    },
  );
};

// An Effect stage's file, as a run finds one; anything else there is a shell stage.
const EFFECT_STAGE = /^(.+)\.(?:ts|js|mts|mjs)$/;

const TSCONFIG = {
  compilerOptions: {
    target: "esnext",
    module: "preserve",
    moduleResolution: "bundler",
    allowImportingTsExtensions: true,
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    types: [],
  },
  include: ["flow.ts"],
};

// `steps[2].in.worktree` as the keys a YAML document goes by.
export const pathKeys = (path: string): ReadonlyArray<string | number> =>
  path.split(".").flatMap((part) =>
    [...part.matchAll(/[^[\]]+/g)].map(([key]) =>
      Option.getOrElse(
        Option.liftPredicate(Number(key), () => /^\d+$/.test(key)),
        () => key,
      ),
    ),
  );

// Where in the document a path is: the deepest part of it the document has.
export const positionOf = (text: string, path: string) => {
  const lines = new YAML.LineCounter();
  const document = YAML.parseDocument(text, { lineCounter: lines });
  const keys = pathKeys(path);

  const nodes = Arr.range(0, keys.length)
    .toReversed()
    .flatMap((length) => {
      const node = document.getIn(keys.slice(0, length), true);

      return Option.toArray(
        Option.filter(Option.fromNullishOr(node), YAML.isNode).pipe(
          Option.flatMap((found) => Option.fromNullishOr(found.range)),
        ),
      );
    });

  return Option.match(Arr.head(nodes), {
    onNone: () => ({ line: 1, column: 1 }),
    onSome: ([start]) => {
      const { col, line } = lines.linePos(start);

      return { line, column: col };
    },
  });
};

// A package's molecule is the one its package.json lists it as.
const namedAs = (pkg: string, listed: string, file: MoleculeFile) =>
  Option.match(
    Option.filter(decodeMoleculeName(file.contents), (named) => named.molecule !== listed),
    {
      onNone: () => Result.succeed(file),
      onSome: (named) => {
        const { column, line } = positionOf(file.text, "molecule");

        return Result.fail(
          new DocumentProblem({
            file: file.origin,
            line,
            column,
            path: "molecule",
            message: `says it is ${named.molecule}, but ${pkg}'s package.json lists it as ${listed}: the two must agree`,
          }),
        );
      },
    },
  );

const DIAGNOSTIC = /^(flow\.ts|molecules\/[^(/]+\.ts)\((\d+),(\d+)\): error TS\d+: (.*)$/;

const LOCATION_COMMENT = /^\s*\/\/ ((?:steps|trigger)\S*)$/;

// Where a step's keys can be in its document. A generated call takes `in` and
// `with` in one object, so its key doesn't say which; the document does.
const KEYED = ["in", "with", "failure", "next"];

// The document path a line of the generated flow came from: what its nearest
// comment above names, a step or a trigger entry, and, at a key of that one's,
// the key where the document has it. Lines above any such comment, such as the
// file's imports, are about the document as a whole.
export const pathOfLine = (source: string, text: string, line: number, column: number) => {
  const lines = source.split("\n");

  const step = lines
    .slice(0, line)
    .toReversed()
    .flatMap((each) => Option.toArray(Option.fromNullishOr(LOCATION_COMMENT.exec(each)?.[1])));

  const wire = Option.fromNullishOr(
    /^"([^"]+)":/.exec((lines[line - 1] ?? "").slice(column - 1))?.[1],
  );

  return Option.match(Arr.head(step), {
    onNone: () => "",
    onSome: (found) =>
      Option.match(wire, {
        onNone: () => found,
        onSome: (key) => {
          const document = YAML.parseDocument(text);

          return Option.getOrElse(
            Arr.findFirst(
              KEYED.map((keyed) => `${found}.${keyed}.${key}`),
              (path) => document.hasIn(pathKeys(path)),
            ),
            () => found,
          );
        },
      }),
  });
};

// What `tsc` said of the generated flow and its molecules' modules, as lines
// about them: `file` is `flow.ts` or `molecules/<module>`.
export const diagnosticsOf = (output: string) =>
  output.split("\n").flatMap((each) =>
    Option.toArray(
      Option.map(Option.fromNullishOr(DIAGNOSTIC.exec(each)), (match) => ({
        file: match[1],
        line: Number(match[2]),
        column: Number(match[3]),
        message: match[4],
      })),
    ),
  );

const ABOUT_THE_RUN = /^(?:tsconfig\.json\(\d+,\d+\): )?error (TS\d+: .*)$/;

const ABOUT_A_FILE = /^.+\(\d+,\d+\): error TS\d+: /;

// Why a run of `tsc` checked nothing, if it didn't. Its exit code alone can't
// say: a healthy run exits non-zero on the SDK's own sources, whose node: imports
// don't resolve under `types: []`, and says so about those files. So a run that
// fails saying nothing of any file never got to them, and one that says anything
// of its project, or of no file at all, couldn't trust what it read.
export const notCheckedBecause = (result: {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}) => {
  const said = result.stdout.split("\n");

  const aboutTheRun = said.flatMap((each) =>
    Option.toArray(Option.fromNullishOr(ABOUT_THE_RUN.exec(each)?.[1])),
  );

  if (aboutTheRun.length > 0) {
    return Arr.head(aboutTheRun);
  }

  if (result.exitCode === 0 || said.some((each) => ABOUT_A_FILE.test(each))) {
    return Option.none();
  }

  const lines = `${result.stderr}\n${result.stdout}`.split("\n").map((each) => each.trim());

  return Option.some(
    Option.getOrElse(
      Arr.findFirst(lines, (each) => each.length > 0),
      () => `it exited ${result.exitCode}, saying nothing`,
    ),
  );
};

const PhaseGaps = Schema.Array(PhaseGap);

const failed = (error: { readonly message: string }) =>
  new RecipeFilesFailed({ message: error.message });

export const FlowCompilerClientLive = Layer.effect(
  FlowCompilerClient,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exec = yield* Exec;
    const host = yield* HostEnvironment;

    // A flow's document, and whether it has another under the other extension.
    const fileOf = (root: string, flow: string) =>
      Effect.gen(function* () {
        const names = [`${flow}.yaml`, `${flow}.yml`].map((name) => `${documentsOf(root)}/${name}`);
        const found = yield* Effect.filter(names, (name) => fs.exists(name));

        return {
          file: Option.getOrElse(Arr.head(found), () => names[0]),
          twice: found.length > 1,
        };
      });

    // The files in the repo's .chernabog/stages/, which a document's stage steps name.
    const stageFiles = (root: string) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(stagesOf(root)))) {
          return [];
        }

        return (yield* fs.readDirectory(stagesOf(root))).toSorted();
      });

    // Each Effect stage the repo has, loaded for its schemas, by the name a
    // document runs it by. One that won't load isn't listed: a run of it would
    // fail the same way.
    const effectStages = (root: string) =>
      Effect.gen(function* () {
        const files = yield* stageFiles(root);

        const loaded = yield* Effect.forEach(files, (file) =>
          Option.match(Option.fromNullishOr(EFFECT_STAGE.exec(file)?.[1]), {
            onNone: () => Effect.succeed([]),
            onSome: (name) =>
              loadStage(`${stagesOf(root)}/${file}`).pipe(
                Effect.map((stage) => [{ name, input: stage.input, output: stage.output }]),
                Effect.orElseSucceed(() => []),
              ),
          }),
        );

        return loaded.flat();
      });

    // TypeScript as the repo has it: beside its flows, or at the checkout's root.
    const findTsc = (root: string) =>
      Effect.filter(
        [`${root}/.chernabog/node_modules/.bin/tsc`, `${root}/node_modules/.bin/tsc`],
        (path) => fs.exists(path),
      ).pipe(Effect.map(Arr.head));

    // Checks the flow beside the repo's, in a directory of its own that goes
    // with this check, so that resolving what it imports is as the repo's flows do.
    // Its molecules' modules sit beside it, as they will in flows/molecules/.
    const typeProblems = (
      root: string,
      tsc: string,
      source: string,
      modules: ReadonlyArray<GeneratedModule>,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          const directory = yield* fs.makeTempDirectoryScoped({
            directory: `${root}/.chernabog`,
            prefix: ".compile-",
          });

          yield* fs.writeFileString(`${directory}/flow.ts`, source);
          yield* fs.makeDirectory(`${directory}/molecules`);

          for (const each of modules) {
            yield* fs.writeFileString(`${directory}/molecules/${each.module}`, each.source);
          }

          yield* fs.writeFileString(`${directory}/tsconfig.json`, printJson(TSCONFIG));

          const result = yield* exec.run(
            bunExecutable(),
            [tsc, "-p", "tsconfig.json", "--pretty", "false"],
            {
              cwd: directory,
              env: { ...host.variables, BUN_BE_BUN: "1" },
              timeout: "5 minutes",
            },
          );

          return {
            notChecked: notCheckedBecause(result),
            found: diagnosticsOf(result.stdout),
          };
        }),
      );

    const readIfThere = (path: string) =>
      Effect.flatMap(fs.exists(path), (there) =>
        Option.match(
          Option.liftPredicate(path, () => there),
          {
            onNone: () => Effect.succeed(Option.none<string>()),
            onSome: (found) => Effect.asSome(fs.readFileString(found)),
          },
        ),
      );

    // A molecule file as read, or the problem that it won't parse.
    const moleculeFile = (path: string, origin: string, scope: MoleculeScope) =>
      Effect.map(readIfThere(path), (text) =>
        Option.map(text, (found) =>
          Option.match(parseMolecule(origin, found, scope), {
            onNone: () =>
              Result.fail(
                new DocumentProblem({
                  file: origin,
                  line: 1,
                  column: 1,
                  path: "",
                  message: "isn't a molecule document chernabog can read: its YAML won't parse",
                }),
              ),
            onSome: Result.succeed,
          }),
        ),
      );

    // The repo's own molecules, in .chernabog/molecules/.
    const ownMolecules = (root: string) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(moleculesOf(root)))) {
          return [];
        }

        const files = (yield* fs.readDirectory(moleculesOf(root)))
          .filter((file) => YAML_FILE.test(file))
          .toSorted();

        const read = yield* Effect.forEach(files, (file) =>
          moleculeFile(`${moleculesOf(root)}/${file}`, `.chernabog/molecules/${file}`, {
            kind: "local",
          }),
        );

        return read.flatMap(Option.toArray);
      });

    // The molecules of each package major .chernabog/package.json installs
    // by an alias (ADR 25, decision 7), as its package.json lists them under
    // chernabog.molecules, by its path there.
    const packagedMolecules = (root: string) =>
      Effect.gen(function* () {
        const manifest = yield* readIfThere(`${root}/.chernabog/package.json`);

        const aliases = Option.match(
          Option.flatMap(manifest, (text) => Result.getSuccess(decodeRepoManifest(text))),
          { onNone: () => [], onSome: aliasesIn },
        );

        const read = yield* Effect.forEach(aliases, ({ alias, major, package: pkg }) =>
          Effect.gen(function* () {
            const directory = `${root}/.chernabog/node_modules/${alias}`;

            const text = yield* readIfThere(`${directory}/package.json`);

            const installed = Option.filter(
              Option.flatMap(text, Schema.decodeUnknownOption(InstalledPackage)),
              // What bun installed there is the package the alias names.
              (found) => found.name === pkg,
            );

            // A package that lists molecules in a way chernabog can't read
            // says so, rather than seeming to have none.
            if (
              Option.isNone(installed) &&
              Option.isSome(Option.flatMap(text, Schema.decodeUnknownOption(ListsMolecules)))
            ) {
              return [
                Result.fail(
                  packageProblem(
                    alias,
                    "chernabog",
                    "lists molecules chernabog can't read: each is a description and a file under molecules/",
                  ),
                ),
              ];
            }

            const listed = Option.match(installed, {
              onNone: () => [],
              onSome: (found) =>
                Object.entries(found.chernabog.molecules).map(([molecule, entry]) => ({
                  molecule,
                  entry,
                  scope: {
                    kind: "package" as const,
                    package: found.name,
                    major,
                    version: found.version,
                  },
                })),
            });

            return yield* Effect.forEach(listed, ({ entry, molecule, scope }) =>
              Effect.map(
                moleculeFile(
                  `${directory}/${entry.file}`,
                  `.chernabog/node_modules/${alias}/${entry.file}`,
                  scope,
                ),
                (file) =>
                  Option.match(file, {
                    // A molecule listed whose file isn't there.
                    onNone: () =>
                      Result.fail(
                        packageProblem(
                          alias,
                          `chernabog.molecules.${molecule}.file`,
                          `lists ${entry.file} for ${molecule}, which the package doesn't have`,
                        ),
                      ),
                    onSome: (each) => Result.flatMap(each, (one) => namedAs(pkg, molecule, one)),
                  }),
              ),
            );
          }),
        );

        return read.flat();
      });

    // Every molecule document the repo can use, its own and its packages',
    // and the problems of those that won't read.
    const moleculeFiles = (root: string) =>
      Effect.map(Effect.all([ownMolecules(root), packagedMolecules(root)]), ([own, packaged]) => {
        const all = [...own, ...packaged];

        return {
          files: all.flatMap((each) => Option.toArray(Result.getSuccess(each))),
          problems: all.flatMap((each) => Option.toArray(Result.getFailure(each))),
        };
      });

    // Each document's flow name, in name order.
    const documents = (root: string) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(documentsOf(root)))) {
          return [];
        }

        const names = yield* fs.readDirectory(documentsOf(root));

        return Arr.dedupe(
          names.flatMap((name) => Option.toArray(Option.fromNullishOr(DOCUMENT.exec(name)?.[1]))),
        ).toSorted();
      }).pipe(Effect.mapError(failed));

    // A document as the repo's SDK reads it; none when it can't, whose
    // problems compiling it reports.
    const readDocument = (root: string, flow: string, compose: DocumentCompiler) =>
      Effect.gen(function* () {
        const { file, twice } = yield* fileOf(root, flow);

        if (twice) {
          return Option.none<Schema.Json>();
        }

        const parsed = YAML.parseDocument(yield* fs.readFileString(file), { prettyErrors: false });

        if (parsed.errors.length > 0) {
          return Option.none<Schema.Json>();
        }

        return Option.flatMap(Schema.decodeUnknownOption(Schema.Json)(parsed.toJS()), (contents) =>
          Result.getSuccess(compose.read(contents)),
        );
      });

    // The phases read and recorded across the repo's flows, by its SDK: its
    // documents, and the rest of its flows, in TypeScript or a document that
    // doesn't read, as declaring nothing. A repo with no documents has nothing
    // to check, and its SDK is never loaded, as compiling none doesn't load
    // it; one whose SDK can't compile documents, or is from before phases,
    // can't say.
    const phaseGaps = (root: string) =>
      Effect.gen(function* () {
        const flows = yield* documents(root);

        if (flows.length === 0) {
          return Option.none<ReadonlyArray<PhaseGap>>();
        }

        const loaded = yield* repoSdk(root).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.option,
        );

        const across = Option.flatMap(loaded, (compose) =>
          Option.fromUndefinedOr(compose.phaseGaps),
        );

        if (Option.isNone(loaded) || Option.isNone(across)) {
          return Option.none<ReadonlyArray<PhaseGap>>();
        }

        const compose = loaded.value;

        const read = yield* Effect.forEach(flows, (flow) =>
          Effect.map(readDocument(root, flow, compose), (document) => ({ flow, document })),
        );

        const declared = read.flatMap(({ document, flow }) =>
          Option.toArray(Option.map(document, (each) => ({ flow, document: each }))),
        );

        const names = new Set(declared.map(({ flow }) => flow));

        const undeclared = Arr.dedupe([
          ...(yield* flowNames(`${root}/.chernabog`).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          )),
          ...read.map(({ flow }) => flow),
        ])
          .filter((flow) => !names.has(flow))
          .toSorted();

        // What the molecules the documents use record counts at their steps,
        // in an SDK that has molecules.
        const { files: molecules } = yield* moleculeFiles(root);

        const gaps = Option.match(compose.molecules, {
          onNone: () =>
            across.value(
              declared.map(({ document }) => document),
              undeclared,
            ),
          onSome: (compiler) =>
            compiler.phaseGaps(
              declared.map(({ document }) => document),
              undeclared,
              molecules.map(({ contents, origin, scope }) => ({ origin, contents, scope })),
            ),
        });

        return Option.some(yield* Schema.decodeUnknownEffect(PhaseGaps)(gaps));
      }).pipe(Effect.mapError(failed));

    const compile = (root: string, flow: string, recorded: RecordedContracts) =>
      Effect.gen(function* () {
        const { file, twice } = yield* fileOf(root, flow);
        const shown = `.chernabog/documents/${file.split("/").at(-1) ?? ""}`;
        const text = yield* fs.readFileString(file);

        const problemAt = (path: string, message: string) => {
          const { column, line } = positionOf(text, path);

          return new DocumentProblem({ file: shown, line, column, path, message });
        };

        const onlyProblems = (problems: ReadonlyArray<DocumentProblem>): CompiledDocument => ({
          source: Option.none(),
          modules: [],
          problems,
          typeChecked: false,
          contracts: {},
          grown: [],
        });

        if (twice) {
          return onlyProblems([
            problemAt("", `has a twin, ${flow}.yml, for the same flow: keep one of them`),
          ]);
        }

        // Its positions are ours to say, so without them and a code frame in its messages.
        const lines = new YAML.LineCounter();
        const parsed = YAML.parseDocument(text, { lineCounter: lines, prettyErrors: false });

        if (parsed.errors.length > 0) {
          return onlyProblems(
            parsed.errors.map((error) => {
              const { col, line } = lines.linePos(error.pos[0]);

              return new DocumentProblem({
                file: shown,
                line,
                column: col,
                path: "",
                message: error.message,
              });
            }),
          );
        }

        const contents = Schema.decodeUnknownOption(Schema.Json)(parsed.toJS());

        if (Option.isNone(contents)) {
          return onlyProblems([problemAt("", "holds something that isn't plain data")]);
        }

        const compose = yield* repoSdk(root).pipe(Effect.provideService(FileSystem.FileSystem, fs));
        const read = compose.read(contents.value);

        if (Result.isFailure(read)) {
          return onlyProblems(read.failure.map((each) => problemAt(each.path, each.message)));
        }

        const named = parsed.get("flow");

        if (named !== flow) {
          return onlyProblems([
            problemAt(
              "flow",
              `says the flow is ${String(named)}, but this file compiles to ${flow}: the two must agree`,
            ),
          ]);
        }

        const stages = yield* stageFiles(root);
        const { files: molecules, problems: unreadable } = yield* moleculeFiles(root);

        // A molecule file that won't read can't be told apart from one the
        // document doesn't use.
        if (unreadable.length > 0) {
          return onlyProblems(unreadable);
        }

        const texts = new Map(molecules.map((each) => [each.origin, each.text]));

        // A problem where it is: in the document, or in a molecule's file.
        const placed = (issue: FlowIssue) =>
          Option.match(
            Option.flatMap(Option.fromUndefinedOr(issue.origin), (origin) =>
              Option.map(Option.fromUndefinedOr(texts.get(origin)), (found) => ({
                origin,
                found,
              })),
            ),
            {
              onNone: () => problemAt(issue.path, issue.message),
              onSome: ({ found, origin }) => {
                const { column, line } = positionOf(found, issue.path);

                return new DocumentProblem({
                  file: origin,
                  line,
                  column,
                  path: issue.path,
                  message: issue.message,
                });
              },
            },
          );

        // An SDK from before molecules compiles the document alone.
        const generated: Result.Result<CompiledOrganism, ReadonlyArray<FlowIssue>> = Option.match(
          compose.molecules,
          {
            onNone: (): Result.Result<CompiledOrganism, ReadonlyArray<FlowIssue>> =>
              Result.map(compose.generate(read.success, "@chernabog/sdk", stages), (alone) => ({
                flow: alone,
                modules: [],
              })),
            onSome: (compiler) =>
              compiler.compileFlow({
                document: contents.value,
                molecules: molecules.map(({ contents: each, origin, scope }) => ({
                  origin,
                  contents: each,
                  scope,
                })),
                recorded,
                sdk: "@chernabog/sdk",
                stages,
              }),
          },
        );

        if (Result.isFailure(generated)) {
          return onlyProblems(generated.failure.map(placed));
        }

        const { flow: source, modules } = generated.success;

        // What a compile records of its package molecules' contracts, and
        // where one only grew; none from an SDK whose molecules have no majors.
        const held = {
          contracts: generated.success.contracts ?? {},
          grown: (generated.success.notices ?? []).map(placed),
        };

        // Where each module's molecule is, for a type problem in it.
        const byOrigin = new Map(molecules.map((each) => [each.origin, each]));

        const moleculeAt = new Map<string, MoleculeFile>(
          modules.flatMap((each) =>
            Option.toArray(
              Option.map(
                Option.flatMap(Option.fromUndefinedOr(each.origin), (origin) =>
                  Option.fromUndefinedOr(byOrigin.get(origin)),
                ),
                (found) => [each.module, found] as const,
              ),
            ),
          ),
        );

        const tsc = yield* findTsc(root);

        if (Option.isNone(tsc)) {
          return {
            source: Option.some(source),
            modules,
            problems: [],
            typeChecked: false,
            ...held,
          };
        }

        const { found, notChecked } = yield* typeProblems(root, tsc.value, source, modules);

        // Saying nothing of the types would pass as having checked them.
        if (Option.isSome(notChecked)) {
          return onlyProblems([
            problemAt("", `TypeScript couldn't check this document's types: ${notChecked.value}`),
          ]);
        }

        // A type problem in a molecule's module is in the molecule's file.
        const typeProblemOf = (each: (typeof found)[number]) =>
          Option.match(
            Option.flatMap(
              Option.liftPredicate(each.file, (diagnosed) => diagnosed.startsWith("molecules/")),
              (diagnosed) =>
                Option.flatMap(
                  Arr.findFirst(modules, (module) => `molecules/${module.module}` === diagnosed),
                  (module) =>
                    Option.map(Option.fromUndefinedOr(moleculeAt.get(module.module)), (at) => ({
                      module,
                      at,
                    })),
                ),
            ),
            {
              onNone: () =>
                problemAt(pathOfLine(source, text, each.line, each.column), each.message),
              onSome: ({ at, module }) =>
                placed({
                  origin: at.origin,
                  path: pathOfLine(module.source, at.text, each.line, each.column),
                  message: each.message,
                }),
            },
          );

        if (found.length > 0) {
          return {
            source: Option.none(),
            modules: [],
            // A step a run can take a park up at is in the generated flow
            // twice, where the run takes it up and on its path, whose types
            // TypeScript words apart: one problem in the document, the first.
            problems: Arr.dedupeWith(
              found.map(typeProblemOf),
              (one, other) => one.file === other.file && one.path === other.path,
            ),
            // These are what the check of its types found.
            typeChecked: true,
            contracts: {},
            grown: [],
          };
        }

        return {
          source: Option.some(source),
          modules,
          problems: [],
          typeChecked: true,
          ...held,
        };
      }).pipe(Effect.mapError(failed));

    // The package majors the documents reach through the molecules
    // installed, by the repo's SDK; none from one whose molecules have no
    // majors. A document that won't read reaches nothing: compiling it says why.
    const aliasesReached = (root: string) =>
      Effect.gen(function* () {
        const flows = yield* documents(root);
        const compose = yield* repoSdk(root).pipe(Effect.provideService(FileSystem.FileSystem, fs));

        const reach = Option.flatMap(compose.molecules, (compiler) =>
          Option.fromUndefinedOr(compiler.aliasesReached),
        );

        if (Option.isNone(reach)) {
          return Option.none<AliasesReached>();
        }

        const contents = yield* Effect.forEach(flows, (flow) =>
          Effect.gen(function* () {
            const { file } = yield* fileOf(root, flow);

            const parsed = YAML.parseDocument(yield* fs.readFileString(file), {
              prettyErrors: false,
            });

            return Option.flatMap(
              Option.liftPredicate(parsed, (each) => each.errors.length === 0),
              (each) => Schema.decodeUnknownOption(Schema.Json)(each.toJS()),
            );
          }),
        );

        const { files: molecules, problems } = yield* moleculeFiles(root);

        const aliases = reach.value(
          contents.flatMap(Option.toArray),
          molecules.map(({ contents: each, origin, scope }) => ({
            origin,
            contents: each,
            scope,
          })),
        );

        const installed = yield* Effect.forEach(aliases, (alias) =>
          fs.exists(`${root}/.chernabog/node_modules/${alias}/package.json`),
        );

        return Option.some<AliasesReached>({
          aliases,
          // What a document or molecule that won't read reaches isn't known,
          // nor what a major not installed reaches through its molecules.
          complete:
            contents.every(Option.isSome) && problems.length === 0 && installed.every(Boolean),
        });
      }).pipe(Effect.mapError(failed));

    const recordedContracts = (root: string) =>
      Effect.gen(function* () {
        const text = yield* readIfThere(contractsOf(root));

        return yield* Option.match(text, {
          onNone: () => Effect.succeed<RecordedContracts>({}),
          onSome: (found) => Schema.decodeEffect(ContractsText)(found),
        });
      }).pipe(Effect.mapError(failed));

    // One molecule a line, so a change to one is a one-line diff.
    const writeContracts = (root: string, contracts: RecordedContracts) =>
      Effect.gen(function* () {
        const entries = Object.entries(contracts).toSorted(([one], [other]) =>
          Order.String(one, other),
        );

        if (entries.length === 0) {
          if (yield* fs.exists(contractsOf(root))) {
            yield* fs.remove(contractsOf(root));
          }

          return;
        }

        yield* fs.makeDirectory(modulesOf(root), { recursive: true });

        yield* fs.writeFileString(
          contractsOf(root),
          `{\n${entries.map(([name, contract]) => `  ${printJson(name)}: ${printJson(contract)}`).join(",\n")}\n}\n`,
        );
      }).pipe(Effect.mapError(failed));

    return FlowCompilerClient.of({
      catalogue: (root) =>
        Effect.gen(function* () {
          const compose = yield* repoSdk(root).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          );

          return compose.describe(yield* effectStages(root));
        }).pipe(Effect.mapError(failed)),

      documents,

      phaseGaps,

      compile,

      aliasesReached,

      recordedContracts,

      writeContracts,

      written: (root, flow) =>
        Effect.gen(function* () {
          const path = `${root}/.chernabog/flows/${flow}.ts`;

          if (!(yield* fs.exists(path))) {
            return Option.none<string>();
          }

          return Option.some(yield* fs.readFileString(path));
        }).pipe(Effect.mapError(failed)),

      write: (root, flow, source) =>
        fs
          .makeDirectory(`${root}/.chernabog/flows`, { recursive: true })
          .pipe(
            Effect.andThen(fs.writeFileString(`${root}/.chernabog/flows/${flow}.ts`, source)),
            Effect.mapError(failed),
          ),

      writtenModule: (root, module) =>
        readIfThere(`${modulesOf(root)}/${module}`).pipe(Effect.mapError(failed)),

      writeModule: (root, module, source) =>
        fs
          .makeDirectory(modulesOf(root), { recursive: true })
          .pipe(
            Effect.andThen(fs.writeFileString(`${modulesOf(root)}/${module}`, source)),
            Effect.mapError(failed),
          ),

      generatedModules: (root) =>
        Effect.gen(function* () {
          if (!(yield* fs.exists(modulesOf(root)))) {
            return [];
          }

          const files = (yield* fs.readDirectory(modulesOf(root))).toSorted();

          // A folder there is a person's, whatever it holds.
          return yield* Effect.filter(files, (file) =>
            Effect.flatMap(fs.stat(`${modulesOf(root)}/${file}`), (info) =>
              Option.match(
                Option.liftPredicate(file, () => info.type === "File"),
                {
                  onNone: () => Effect.succeed(false),
                  onSome: () =>
                    Effect.map(fs.readFileString(`${modulesOf(root)}/${file}`), (text) =>
                      text.startsWith(GENERATED_MODULE),
                    ),
                },
              ),
            ),
          );
        }).pipe(Effect.mapError(failed)),

      removeModule: (root, module) =>
        fs.remove(`${modulesOf(root)}/${module}`).pipe(Effect.mapError(failed)),

      flowImports: (root) =>
        Effect.gen(function* () {
          const flows = `${root}/.chernabog/flows`;

          if (!(yield* fs.exists(flows))) {
            return [];
          }

          const files = (yield* fs.readDirectory(flows))
            .filter(
              (file) => file.endsWith(".ts") && !file.endsWith(".d.ts") && !file.includes(".test."),
            )
            .toSorted();

          return yield* Effect.forEach(files, (file) =>
            Effect.map(fs.readFileString(`${flows}/${file}`), (source) => ({
              flow: file.slice(0, -".ts".length),
              modules: [...source.matchAll(MODULE_IMPORT)].flatMap((match) =>
                Option.toArray(Option.fromUndefinedOr(match[1])),
              ),
            })),
          );
        }).pipe(Effect.mapError(failed)),
    });
  }),
);
