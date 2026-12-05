// What the recipes module reads of a repo's .chernabog/package.json: the
// packages it declares, the SDK its flows are written against, and, under
// `chernabog.copied`, the package and version each copied file came from,
// which `recipes diff` compares with and `recipes update` merges from.

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { pinnedVersion } from "../../../../kernel/core-support.value-object.ts";
import { RecipeFilesFailed } from "./recipe.errors.ts";
import { SDK_PACKAGE } from "./recipe-package.value-object.ts";

// Where a copied file came from: the recipe, as `<package>/<recipe>`, and
// the package's version.
export const CopiedRecord = Schema.Struct({
  from: Schema.String,
  version: Schema.String,
  // The file's path in the package, where it isn't the same as in the repo:
  // a flow ejected under another name than its recipe's.
  file: Schema.optionalKey(Schema.String),
});

export type CopiedRecord = typeof CopiedRecord.Type;

const Dependencies = Schema.Record(Schema.String, Schema.String);

const RepoManifest = Schema.Struct({
  dependencies: Schema.optionalKey(Dependencies),
  devDependencies: Schema.optionalKey(Dependencies),
  chernabog: Schema.optionalKey(
    Schema.Struct({ copied: Schema.optionalKey(Schema.Record(Schema.String, CopiedRecord)) }),
  ),
});

export type RepoManifest = typeof RepoManifest.Type;

const ManifestText = Schema.fromJsonString(RepoManifest);

// The whole file, for writing records without losing the keys RepoManifest doesn't name.
const PackageText = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json), { space: 2 });

// The `chernabog` key as JSON, keeping keys this binary doesn't name.
const PackageSection = Schema.Record(Schema.String, Schema.Json);

const invalid = (error: { readonly message: string }) =>
  new RecipeFilesFailed({ message: `.chernabog/package.json: ${error.message}` });

export const decodeRepoManifest = (text: string) =>
  Result.mapError(Schema.decodeResult(ManifestText)(text), invalid);

export type DependencyKind = "dependencies" | "devDependencies";

// Which list declares a package: `dependencies` first, since a snapshot installs those.
export const dependencyKind = (
  manifest: RepoManifest,
  name: string,
): Option.Option<DependencyKind> =>
  Option.orElse(
    Option.as(Record.get(manifest.dependencies ?? {}, name), "dependencies" as const),
    () => Option.as(Record.get(manifest.devDependencies ?? {}, name), "devDependencies" as const),
  );

// Every package the manifest declares, in either list.
export const declaredPackages = (manifest: RepoManifest) => [
  ...new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]),
];

// The SDK version the repo's flows are written against; none without an exact pin.
export const sdkVersionOf = (manifest: RepoManifest) =>
  Option.flatMap(
    Option.orElse(Record.get(manifest.dependencies ?? {}, SDK_PACKAGE), () =>
      Record.get(manifest.devDependencies ?? {}, SDK_PACKAGE),
    ),
    pinnedVersion,
  );

export const copiedOf = (manifest: RepoManifest): Readonly<Record<string, CopiedRecord>> =>
  manifest.chernabog?.copied ?? {};

// The manifest with these records set (a none removes one), by path under
// .chernabog/, kept in path order.
export const withCopied = (
  text: string,
  changes: Readonly<Record<string, Option.Option<CopiedRecord>>>,
) =>
  Result.gen(function* () {
    const file = yield* Result.mapError(Schema.decodeResult(PackageText)(text), invalid);
    const manifest = yield* decodeRepoManifest(text);

    const chernabog = Option.getOrElse(
      Option.flatMap(Record.get(file, "chernabog"), Schema.decodeUnknownOption(PackageSection)),
      () => ({}),
    );

    const copied: Record<string, CopiedRecord> = { ...copiedOf(manifest) };

    for (const [path, change] of Object.entries(changes)) {
      Option.match(change, {
        onNone: () => {
          delete copied[path];
        },
        onSome: (record) => {
          copied[path] = record;
        },
      });
    }

    const sorted = Object.fromEntries(
      Object.keys(copied)
        .toSorted()
        .map((path) => [path, copied[path]]),
    );

    const section = Option.match(
      Option.liftPredicate(sorted, (left) => !Record.isEmptyRecord(left)),
      {
        onNone: () => Record.remove(chernabog, "copied"),
        onSome: (kept) => ({ ...chernabog, copied: kept }),
      },
    );

    const written = Option.match(
      Option.liftPredicate(section, (left) => !Record.isEmptyRecord(left)),
      {
        onNone: () => Record.remove(file, "chernabog"),
        onSome: (kept) => ({ ...file, chernabog: kept }),
      },
    );

    return `${yield* Result.mapError(Schema.encodeResult(PackageText)(written), invalid)}\n`;
  });

// The manifest without a package in one of its lists, so installing it into
// the other moves it there.
export const withoutDependency = (text: string, name: string, kind: DependencyKind) =>
  Result.gen(function* () {
    const file = yield* Result.mapError(Schema.decodeResult(PackageText)(text), invalid);

    const list = Option.getOrElse(
      Option.flatMap(Record.get(file, kind), Schema.decodeUnknownOption(Dependencies)),
      () => ({}),
    );

    return `${yield* Result.mapError(
      Schema.encodeResult(PackageText)({ ...file, [kind]: Record.remove(list, name) }),
      invalid,
    )}\n`;
  });

// The npm alias a package's major of molecules is installed by (ADR 25,
// decision 7): `"acme-ci@2": "npm:acme-ci@^2"`. `bun update` may narrow its
// range to `^2.3.0`, which is still the alias.
const ALIAS = /^(.+)@(0|[1-9]\d*)$/;

export type MoleculeAlias = {
  readonly alias: string;
  readonly package: string;
  readonly major: number;
};

// What an alias installs: its package at a major, by a caret range that
// bun update may have narrowed to a release (`npm:acme-ci@^2.3.1`).
const ALIAS_SPEC = /^npm:(.+)@\^(0|[1-9]\d*)(?:\.\d+){0,2}$/;

// The alias a dependency is, if it is one: named `<package>@<major>` and
// installing that package at exactly that major.
export const aliasOf = (name: string, spec: string): Option.Option<MoleculeAlias> =>
  Option.flatMap(Option.fromNullishOr(ALIAS.exec(name)), ([, pkg = "", major = "0"]) =>
    Option.as(
      Option.filter(
        Option.fromNullishOr(ALIAS_SPEC.exec(spec)),
        ([, installs, at]) => installs === pkg && at === major,
      ),
      { alias: name, package: pkg, major: Number(major) },
    ),
  );

// The range an alias installs by: every release of its major.
const specOf = (alias: MoleculeAlias) => `npm:${alias.package}@^${String(alias.major)}`;

// The molecule aliases the manifest's dependencies hold.
export const aliasesIn = (manifest: RepoManifest): ReadonlyArray<MoleculeAlias> =>
  Object.entries(manifest.dependencies ?? {}).flatMap(([name, spec]) =>
    Option.toArray(aliasOf(name, spec)),
  );

export type AliasesWritten = {
  readonly text: string;
  readonly added: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<string>;
};

// The manifest with an alias for each of `wanted` (`acme-ci@2`), each over
// its whole major again, as bun update narrows a 0 major's range to one
// minor; and, when `removing`, none other. What that added and removed;
// none when it changed nothing.
export const withAliases = (text: string, wanted: ReadonlyArray<string>, removing = true) =>
  Result.gen(function* () {
    const file = yield* Result.mapError(Schema.decodeResult(PackageText)(text), invalid);
    const manifest = yield* decodeRepoManifest(text);
    const dependencies = manifest.dependencies ?? {};
    const held = aliasesIn(manifest);
    const heldNames = held.map((each) => each.alias);

    const removed = Arr.filter(
      heldNames,
      (alias) => removing && !wanted.includes(alias),
    ).toSorted();

    const added = wanted
      .filter((alias) => !heldNames.includes(alias))
      .flatMap((alias) =>
        Option.toArray(
          Option.map(Option.fromNullishOr(ALIAS.exec(alias)), ([, pkg = "", major = "0"]) => ({
            alias,
            package: pkg,
            major: Number(major),
          })),
        ),
      )
      .toSorted((one, other) => Order.String(one.alias, other.alias));

    const widened = held.filter(
      (each) => !removed.includes(each.alias) && dependencies[each.alias] !== specOf(each),
    );

    if (added.length + removed.length + widened.length === 0) {
      return Option.none<AliasesWritten>();
    }

    const kept = Record.filter(dependencies, (_, name) => !removed.includes(name));

    const next = Object.fromEntries(
      Object.entries({
        ...kept,
        ...Object.fromEntries([...added, ...widened].map((each) => [each.alias, specOf(each)])),
      }).toSorted(([one], [other]) => Order.String(one, other)),
    );

    return Option.some<AliasesWritten>({
      text: `${yield* Result.mapError(
        Schema.encodeResult(PackageText)({ ...file, dependencies: next }),
        invalid,
      )}\n`,
      added: added.map((each) => each.alias),
      removed,
    });
  });
