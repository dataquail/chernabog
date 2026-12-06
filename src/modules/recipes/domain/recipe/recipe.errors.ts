import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// A recipe named that this chernabog doesn't offer.
export class UnknownRecipe extends Schema.TaggedError<
  UnknownRecipe,
  { readonly brand: "UnknownRecipe" }
>()("UnknownRecipe", { recipe: Schema.String, known: Schema.Array(Schema.String) }) {
  public override get message() {
    const known = Option.getOrElse(
      Option.liftPredicate(this.known.join(", "), (names) => names.length > 0),
      () => "none",
    );

    return `no recipe named ${this.recipe} (there are: ${known})`;
  }
}

// A recipe that is a flow document, named for importing: an organism is the
// team's file (ADR 25), so a repo copies it and compiles it, and never runs
// it from its package.
export class DocumentRecipeNotImported extends Schema.TaggedError<
  DocumentRecipeNotImported,
  { readonly brand: "DocumentRecipeNotImported" }
>()("DocumentRecipeNotImported", { recipe: Schema.String }) {
  public override get message() {
    return `${this.recipe} is a flow document, which a repo copies rather than imports: chernabog recipes add ${this.recipe} copies it into .chernabog/documents/ and compiles it`;
  }
}

// A checkout's .chernabog/ couldn't be read or written, or diffed.
export class RecipeFilesFailed extends Schema.TaggedError<
  RecipeFilesFailed,
  { readonly brand: "RecipeFilesFailed" }
>()("RecipeFilesFailed", { message: Schema.String }) {}

// .chernabog/ needs another chernabog than this one, so it's left alone.
export class ScaffoldRefused extends Schema.TaggedError<
  ScaffoldRefused,
  { readonly brand: "ScaffoldRefused" }
>()("ScaffoldRefused", { message: Schema.String }) {}

// A recipe named from a package that isn't installed in the repo's .chernabog/.
export class RecipePackageMissing extends Schema.TaggedError<
  RecipePackageMissing,
  { readonly brand: "RecipePackageMissing" }
>()("RecipePackageMissing", { package: Schema.String }) {
  public override get message() {
    return `${this.package} isn't installed in .chernabog/; install it there with bun add -d ${this.package}, and commit package.json and bun.lock`;
  }
}

// A recipe package couldn't be found, chosen or installed: offline, a
// registry that refused, or no version for the repo's SDK.
export class RecipePackageUnavailable extends Schema.TaggedError<
  RecipePackageUnavailable,
  { readonly brand: "RecipePackageUnavailable" }
>()("RecipePackageUnavailable", { package: Schema.String, message: Schema.String }) {}

// A flow named for ejecting that config.yaml doesn't import.
export class FlowNotImported extends Schema.TaggedError<
  FlowNotImported,
  { readonly brand: "FlowNotImported" }
>()("FlowNotImported", { flow: Schema.String, imported: Schema.Array(Schema.String) }) {
  public override get message() {
    const imported = Option.getOrElse(
      Option.liftPredicate(this.imported.join(", "), (names) => names.length > 0),
      () => "none",
    );

    return `config.yaml doesn't import a flow named ${this.flow} (it imports: ${imported})`;
  }
}

// Flow documents that don't compile, or flow files out of date with theirs.
export class FlowDocumentsRefused extends Schema.TaggedError<
  FlowDocumentsRefused,
  { readonly brand: "FlowDocumentsRefused" }
>()("FlowDocumentsRefused", { message: Schema.String }) {}
