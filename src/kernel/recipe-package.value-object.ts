// The recipe package format: an npm package whose package.json has a
// `chernabog.recipes` key naming its recipes, a `chernabog.molecules` key
// naming its molecules, or both. @chernabog/recipes is one, and a
// company's own package is another, read the same way. Its files keep the
// layout of a repo's .chernabog/ (flows/, prompts/, stages/), so a copy lands
// at the same path, and an imported flow finds its prompts and steps where a
// copied one would. The recipes module copies from packages in this format,
// and the loader imports flows from them (config.yaml's flows.<name>.from).

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The package a bare recipe name, such as `review`, means.
export const OFFICIAL_PACKAGE = "@chernabog/recipes";

const under = (folder: string, extension: string) =>
  Schema.String.pipe(
    Schema.check(
      Schema.isPattern(new RegExp(`^${folder}/[\\w.-]+${extension}$`), {
        message: `must be a file directly under ${folder}/`,
      }),
    ),
  );

// One recipe: its flow, or the flow document a repo copies and compiles to
// one (ADR 25: an organism), then the prompts it renders and the steps it
// runs, by path in the package. A recipe names exactly one of flow and
// document.
export const RecipeManifest = Schema.Struct({
  // One line, for the list a person chooses from.
  description: Schema.String,
  flow: Schema.optionalKey(under("flows", "\\.(?:ts|js|mts|mjs)")),
  // A flow document, which a repo copies into .chernabog/documents/ and
  // compiles; it is the team's file, so it is never imported.
  document: Schema.optionalKey(under("documents", "\\.ya?ml")),
  prompts: Schema.optionalKey(Schema.Array(under("prompts", "\\.md"))),
  stages: Schema.optionalKey(Schema.Array(under("stages", ""))),
  // Where the recipe is documented.
  docs: Schema.optionalKey(Schema.String),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (recipe: { readonly flow?: string; readonly document?: string }) =>
        Option.isSome(Option.fromUndefinedOr(recipe.flow)) !==
          Option.isSome(Option.fromUndefinedOr(recipe.document)) ||
        "names exactly one of flow and document",
    ),
  ),
);

export type RecipeManifest = typeof RecipeManifest.Type;

// The file a recipe brings its flow in, by path in the package: its flow
// file, or its flow document.
export const recipeEntryOf = (recipe: RecipeManifest): string =>
  Option.getOrElse(
    Option.orElse(Option.fromUndefinedOr(recipe.flow), () =>
      Option.fromUndefinedOr(recipe.document),
    ),
    () => "",
  );

// Whether a recipe is a flow document, which a repo copies and compiles,
// rather than a flow file it may import.
export const isDocumentRecipe = (recipe: RecipeManifest) =>
  Option.isSome(Option.fromUndefinedOr(recipe.document));

const RecipeName = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][\w.-]*$/, { message: "must be a flow name" })),
);

// One molecule (ADR 25): the YAML document a repo's flow documents use it
// from, by path in the package. Its name is its key, which the document's
// `molecule:` must say too.
export const MoleculeManifest = Schema.Struct({
  // One line, for a listing.
  description: Schema.String,
  file: under("molecules", "\\.ya?ml"),
});

export type MoleculeManifest = typeof MoleculeManifest.Type;

const MoleculeName = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9_.-]*$/, { message: "must be a molecule name" })),
);

// What chernabog reads of a recipe package's package.json. A package may
// ship recipes, molecules, or both.
export const RecipePackageManifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  // The @chernabog/sdk versions its flows are written against.
  peerDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  chernabog: Schema.Struct({
    // None when it ships only molecules, or only recipes.
    recipes: Schema.Record(RecipeName, RecipeManifest).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
    molecules: Schema.Record(MoleculeName, MoleculeManifest).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed({})),
    ),
  }),
});

export type RecipePackageManifest = typeof RecipePackageManifest.Type;

export const SDK_PACKAGE = "@chernabog/sdk";

// A recipe as a person names it: `<package>/<recipe>`, or a bare `<recipe>`
// from the official package. A scoped package keeps its scope:
// `@acme/chernabog-recipes/deploy`.
export type RecipeRef = { readonly package: string; readonly name: string };

export const parseRecipeRef = (text: string): RecipeRef => {
  const slash = text.lastIndexOf("/");

  return Option.match(
    Option.liftPredicate(slash, (at) => at > 0),
    {
      onNone: () => ({ package: OFFICIAL_PACKAGE, name: text }),
      onSome: (at) => ({ package: text.slice(0, at), name: text.slice(at + 1) }),
    },
  );
};

// How a recipe is named back to a person: bare for the official package.
export const formatRecipeRef = (ref: RecipeRef) =>
  Option.match(
    Option.liftPredicate(ref.package, (name) => name !== OFFICIAL_PACKAGE),
    {
      onNone: () => ref.name,
      onSome: (name) => `${name}/${ref.name}`,
    },
  );
