import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { RecipeRoot } from "./recipe.root.ts";
import { RecipeRootOps } from "./recipe.root-ops.ts";
import { type RecipePackage } from "./recipe-package.value-object.ts";

const recipe = (pkg: string, name: string, prompts: ReadonlyArray<string> = []) =>
  RecipeRoot.make({
    package: pkg,
    version: "1.0.0",
    name,
    description: `the ${name} recipe`,
    flow: `flows/${name}.ts`,
    prompts,
    stages: [],
    docs: Option.some(`https://docs/${name}/`),
  });

const pkg = (name: string, recipes: ReadonlyArray<RecipeRoot>): RecipePackage => ({
  name,
  version: "1.0.0",
  sdkRange: Option.some("^0.6.0"),
  recipes,
});

const official = pkg("@chernabog/recipes", [
  recipe("@chernabog/recipes", "implement", ["prompts/implement.md"]),
  recipe("@chernabog/recipes", "review"),
]);

const acme = pkg("@acme/r", [recipe("@acme/r", "deploy"), recipe("@acme/r", "review")]);

describe("RecipeRootOps", () => {
  test("a recipe brings its flow first, then its prompts, and is named bare from the official package", () => {
    const [implement] = official.recipes;
    expect(RecipeRootOps.filesOf(implement)).toEqual([
      "flows/implement.ts",
      "prompts/implement.md",
    ]);
    expect(RecipeRootOps.refOf(implement)).toBe("implement");
    expect(RecipeRootOps.refOf(acme.recipes[0])).toBe("@acme/r/deploy");
  });

  test("names each recipe once, across packages, and refuses one that isn't, naming the ones that are", () => {
    expect(
      Result.map(
        RecipeRootOps.allNamed([acme, official], ["review", "@acme/r/deploy", "review"]),
        (found) => found.map(RecipeRootOps.refOf),
      ),
    ).toEqual(Result.succeed(["review", "@acme/r/deploy"]));

    const unknown = RecipeRootOps.allNamed([acme, official], ["review", "deploy"]);
    expect(Result.isFailure(unknown) && unknown.failure.message).toBe(
      "no recipe named deploy (there are: implement, review, @acme/r/deploy, @acme/r/review)",
    );

    const missing = RecipeRootOps.allNamed([official], ["@globex/r/ship"]);
    expect(Result.isFailure(missing) && missing.failure.message).toContain(
      "@globex/r isn't installed in .chernabog/",
    );
  });

  test("a repo has copied the recipes whose flow file it has, the official one where two bring it", () => {
    const copied = RecipeRootOps.copiedIn([acme, official], (file) =>
      ["flows/review.ts", "flows/deploy.ts"].includes(file),
    );

    expect(copied.map(RecipeRootOps.refOf)).toEqual(["review", "@acme/r/deploy"]);
  });

  test("a recipe that is a flow document is copied into documents/, and a repo that has it has copied it", () => {
    const organism = RecipeRoot.make({
      ...recipe("@acme/r", "tuned"),
      flow: "documents/tuned.yaml",
    });

    expect(RecipeRootOps.isDocument(organism)).toBe(true);
    expect(RecipeRootOps.isDocument(acme.recipes[0])).toBe(false);
    expect(RecipeRootOps.filesOf(organism)).toEqual(["documents/tuned.yaml"]);
    // It runs from the flow its document compiles to, named for the document's
    // file, not the recipe; a flow file from its own.
    const renamed = RecipeRoot.make({ ...recipe("@acme/r", "tuned"), flow: "documents/other.yml" });

    expect(
      [organism, renamed, acme.recipes[0]].map((each) => RecipeRootOps.runsFrom(each)),
    ).toEqual(["flows/tuned.ts", "flows/other.ts", acme.recipes[0].flow]);
    expect(
      RecipeRootOps.copiedIn([pkg("@acme/r", [organism])], (file) =>
        ["documents/tuned.yaml"].includes(file),
      ).map(RecipeRootOps.refOf),
    ).toEqual(["@acme/r/tuned"]);
  });

  // A TypeScript recipe's flow a repo copied, once the recipe is an
  // organism: the repo's own, which nothing updates, so said rather than
  // skipped. A file the recipe still ships, or one the repo deleted, isn't.
  test("a copy recorded from a recipe that no longer ships it has outgrown it", () => {
    const organism = RecipeRoot.make({
      ...recipe("@acme/r", "tuned", ["prompts/tuned.md"]),
      flow: "documents/tuned.yaml",
    });

    const packages = [pkg("@acme/r", [organism])];
    const from = { from: "@acme/r/tuned", version: "0.9.0" };

    const records = {
      "flows/tuned.ts": from,
      "flows/gone.ts": from,
      "prompts/tuned.md": from,
      "flows/elsewhere.ts": { from: "@globex/r/tuned", version: "1.0.0" },
    };

    // The repo has the old flow and the prompt, but not flows/gone.ts.
    const has = (file: string) =>
      ["flows/tuned.ts", "prompts/tuned.md", "flows/elsewhere.ts"].includes(file);

    expect(RecipeRootOps.outgrown(packages, records, has).map((copy) => copy.file)).toEqual([
      "flows/tuned.ts",
    ]);
    expect(RecipeRootOps.copiesIn(packages, records, has).map((copy) => copy.file)).toEqual([
      "prompts/tuned.md",
    ]);
  });

  // What a document compiles to is generated, named for the document.
  test("a flow document compiles to the flow file named for it, and nothing else does", () => {
    expect(RecipeRootOps.compiledFlowOf("documents/acme-tuned.yaml")).toEqual(
      Option.some("flows/acme-tuned.ts"),
    );
    expect(RecipeRootOps.compiledFlowOf("documents/review.yml")).toEqual(
      Option.some("flows/review.ts"),
    );
    expect(RecipeRootOps.compiledFlowOf("flows/review.ts")).toEqual(Option.none());
    expect(RecipeRootOps.compiledFlowOf("prompts/review.yaml")).toEqual(Option.none());
    expect([
      ...RecipeRootOps.compiledFlowsOf([
        "documents/plan.yaml",
        "flows/own.ts",
        "documents/notes.md",
      ]),
    ]).toEqual(["flows/plan.ts"]);
  });
});
