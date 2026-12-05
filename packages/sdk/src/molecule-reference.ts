// How a flow names a molecule (ADR 25, decision 7): by its package and the
// major it was written against, `acme-ci/change.publish@2`, or, for one of
// the repo's own in .chernabog/molecules/, `./change.publish`. Inside a
// package's molecule, `./` names a molecule of the same package at the same
// version. A block's name never holds a `/`, so a `use:` with one names a
// molecule.

import * as Option from "effect/Option";

// A molecule's own name, as its document's `molecule:` says it. Its module
// is a file named from it, so it is lowercase: on a file system that
// ignores case, two names one letter's case apart would be one file.
const NAME = "[a-z0-9][a-z0-9_.-]*";

// An npm package's name, scoped or not, which npm keeps lowercase too.
const PACKAGE = "(?:@[a-z0-9~-][a-z0-9_.~-]*/)?[a-z0-9~-][a-z0-9_.~-]*";

const MAJOR = "0|[1-9]\\d*";

const NAMED = new RegExp(`^${NAME}$`);

const REFERENCE = new RegExp(`^(?:\\./(${NAME})|(${PACKAGE})/(${NAME})@(${MAJOR}))$`);

// Where a molecule is from: the repo itself, or a package, at the major a
// flow names it by and the version installed there.
export type MoleculeScope =
  | { readonly kind: "local" }
  | {
      readonly kind: "package";
      readonly package: string;
      readonly major: number;
      readonly version: string;
    };

export const LOCAL: MoleculeScope = { kind: "local" };

// A molecule a `use:` names.
export type MoleculeReference =
  | { readonly kind: "local"; readonly molecule: string }
  | {
      readonly kind: "package";
      readonly package: string;
      readonly molecule: string;
      readonly major: number;
    };

// Whether a `use:` means a molecule, rightly named or not.
export const namesMolecule = (use: string) => use.includes("/");

// Whether a molecule's own name is one a reference can hold.
export const isMoleculeName = (name: string) => NAMED.test(name);

export const parseReference = (use: string): Option.Option<MoleculeReference> =>
  Option.map(Option.fromNullishOr(REFERENCE.exec(use)), (match): MoleculeReference => {
    const [, local, pkg = "", molecule = "", major = "0"] = match;

    return Option.match(Option.fromUndefinedOr(local), {
      onNone: (): MoleculeReference => ({
        kind: "package",
        package: pkg,
        molecule,
        major: Number(major),
      }),
      onSome: (name): MoleculeReference => ({ kind: "local", molecule: name }),
    });
  });

// What a `use:` that names a molecule should look like, for a problem.
export const REFERENCE_FORM =
  "a molecule is named <package>/<molecule>@<major>, or ./<molecule> for one in .chernabog/molecules/";

// The name a flow uses a molecule of this scope by, which is its key in a
// compile's library and in a plan.
export const keyOf = (scope: MoleculeScope, molecule: string) => {
  switch (scope.kind) {
    case "local":
      return `./${molecule}`;
    case "package":
      return `${scope.package}/${molecule}@${scope.major}`;
  }
};

// A `use:` inside a molecule of `scope`, as a flow names it: `./` there is
// the molecule's own package, at its version.
export const resolveIn = (scope: MoleculeScope, use: string) =>
  Option.match(
    Option.filter(parseReference(use), (reference) => reference.kind === "local"),
    {
      onNone: () => use,
      onSome: (reference) => keyOf(scope, reference.molecule),
    },
  );

// The npm alias a package's major is installed under, in .chernabog/package.json:
// `acme-ci@2`, for `npm:acme-ci@^2`.
export const aliasOf = (pkg: string, major: number) => `${pkg}@${major}`;

// The package majors a `use:` list names, as aliases, each once and in order.
export const aliasesNamed = (uses: ReadonlyArray<string>): ReadonlyArray<string> =>
  [
    ...new Set(
      uses.flatMap((use) =>
        Option.toArray(
          Option.flatMap(parseReference(use), (reference) => {
            switch (reference.kind) {
              case "local":
                return Option.none();
              case "package":
                return Option.some(aliasOf(reference.package, reference.major));
            }
          }),
        ),
      ),
    ),
  ].toSorted();

// The file name a molecule's generated module has in flows/molecules/: its
// key, with no directory in it. A local molecule's name holds no @ and a
// package's key always does, so the two never meet.
export const moduleFileOf = (key: string) => `${key.replace(/^\.\//, "").replaceAll("/", "+")}.ts`;
