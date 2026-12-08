// Recipes: what each one copies into a repo from @chernabog/recipes, installed
// in its .chernabog/, that copying never overwrites the repo's own flows, and
// how the ones to copy are chosen.

import { fileURLToPath } from "node:url";

import { Claims, DEFAULT_LABELS, labelsOf, Plan, printJson, Repo, Settings } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import RecipesPackage from "../packages/recipes/package.json" with { type: "json" };
import { Asker } from "../src/interface/cli/asker.prompt.ts";
import {
  recipeEntryOf,
  RecipePackageManifest,
} from "../src/modules/recipes/domain/recipe/recipe-package.value-object.ts";
import { bakeRecipes, diffLines } from "../src/modules/recipes/interface/cli/recipes.endpoint.ts";
import { RecipesModule } from "../src/modules/recipes/recipes.module.ts";
import { RecipesQueries } from "../src/modules/recipes/recipes.query-handlers.ts";
import { HostEnvironment } from "../src/platform/environment.ts";
import { Exec } from "../src/platform/exec.ts";
import { RELEASED_SDK } from "../src/platform/flow-deps.ts";
import { FileStoresUnitOfWork } from "../src/platform/unit-of-work.ts";
import { scripted } from "./asker.ts";
import implement from "./compiled-organisms/implement.ts";
import { REVIEW_DOCUMENT } from "./compose-harness.ts";
import { effect } from "./effect-test.ts";
import { organismFlow } from "./organisms.ts";
import { type Fake, flowTriggered, ISSUE, makeFake, settings } from "./sdk-fakes.ts";

const PACKAGE = fileURLToPath(new URL("../packages/recipes", import.meta.url));

const MANIFEST = Schema.decodeSync(RecipePackageManifest)(RecipesPackage);

const RECIPES = Object.entries(MANIFEST.chernabog.recipes).map(([name, recipe]) => ({
  name,
  ...recipe,
}));

// A checkout whose .chernabog/ has @chernabog/recipes installed: this repo's
// packages/recipes/, linked, as bun links a workspace package, and as the
// alias its organisms' molecules come from (`@chernabog/recipes@0`).
const checkout = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-recipes-" });
  yield* fs.makeDirectory(`${root}/.chernabog/node_modules/@chernabog`, { recursive: true });
  yield* fs.writeFileString(
    `${root}/.chernabog/package.json`,
    printJson({
      dependencies: {
        "@chernabog/sdk": RELEASED_SDK,
        "@chernabog/recipes@0": "npm:@chernabog/recipes@^0",
      },
      devDependencies: { "@chernabog/recipes": MANIFEST.version },
    }),
  );
  yield* fs.symlink(PACKAGE, `${root}/.chernabog/node_modules/@chernabog/recipes`);
  yield* fs.symlink(PACKAGE, `${root}/.chernabog/node_modules/@chernabog/recipes@0`);
  yield* fs.symlink(`${PACKAGE}/../sdk`, `${root}/.chernabog/node_modules/@chernabog/sdk`);

  return root;
});

// A recipe file as @chernabog/recipes has it.
const recipeText = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(`${PACKAGE}/${file}`));

const recipes = (layer: Layer.Layer<Asker>) =>
  Layer.mergeAll(layer, RecipesModule.layer).pipe(
    Layer.provideMerge(Layer.mergeAll(Exec.layer, HostEnvironment.layer, FileStoresUnitOfWork)),
  );

// Copying the ones named, or, without names, the ones a person picks.
const baking = (
  layer: Layer.Layer<Asker>,
  repo: string,
  named: Option.Option<ReadonlyArray<string>>,
) => bakeRecipes(repo, named).pipe(Effect.provide(recipes(layer)));

const bake = (repo: string, ...names: ReadonlyArray<string>) =>
  baking(Asker.none, repo, Option.some(names));

const installed = (repo: string) =>
  RecipesQueries.use((queries) => queries.ListRecipesQuery({ root: repo })).pipe(
    Effect.map(({ recipes: listed }) =>
      listed.filter((recipe) => recipe.state === "copied").map((recipe) => recipe.ref),
    ),
    Effect.provide(recipes(Asker.none)),
  );

const V = MANIFEST.version;

describe("the recipes", () => {
  effect("each is an organism, named for it, with a docs page", () =>
    Effect.sync(() => {
      for (const recipe of RECIPES) {
        expect(recipe.document).toBe(`documents/${recipe.name}.yaml`);
        expect(Option.fromUndefinedOr(recipe.flow)).toEqual(Option.none());
        expect(recipe.docs).toBe(`https://dataquail.github.io/chernabog/recipes/${recipe.name}/`);
      }
    }),
  );

  effect("@chernabog/recipes supports the SDK released with this binary", () =>
    Effect.sync(() => {
      expect(
        Bun.semver.satisfies(RELEASED_SDK, MANIFEST.peerDependencies?.["@chernabog/sdk"] ?? ""),
      ).toBe(true);
    }),
  );

  effect("every document and prompt of packages/recipes/ belongs to one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      const owned = new Set<string>(
        RECIPES.flatMap((recipe) => [recipeEntryOf(recipe), ...(recipe.prompts ?? [])]),
      );

      const files = [
        ...(yield* fs.readDirectory(`${PACKAGE}/documents`)).map((file) => `documents/${file}`),
        ...(yield* fs.readDirectory(`${PACKAGE}/prompts`)).map((file) => `prompts/${file}`),
      ];

      expect(files.filter((file) => !owned.has(file))).toEqual([]);
    }),
  );

  // Each recipe's flow, as its organism compiles to it.
  const flowOf = (recipe: (typeof RECIPES)[number]) => organismFlow(recipe.name);

  effect("each declares the SDK's settings it reads, and refuses a bad one when it loads", () =>
    Effect.gen(function* () {
      for (const recipe of RECIPES) {
        const flow = yield* flowOf(recipe);
        const declared = Option.getOrThrow(Option.fromUndefinedOr(flow.settings));

        expect(Schema.decodeResult(declared)({}).pipe(Result.isSuccess)).toBe(true);
        expect(
          Schema.decodeResult(declared)({ labels: { needsHuman: 3 } }).pipe(Result.isFailure),
        ).toBe(true);
      }
    }),
  );

  effect("each declares the labels it uses, under the names its settings give them", () =>
    Effect.gen(function* () {
      for (const recipe of RECIPES) {
        const labels = yield* labelsOf(yield* flowOf(recipe)).pipe(
          Effect.provideService(Repo, settings),
          Effect.provideService(Settings.FlowSettings, {
            input: { labels: { needsHuman: "team:needs-person" } },
          }),
        );

        const names = labels.map((label) => label.name);
        expect(names).toContain("team:needs-person");
        expect(names).not.toContain(DEFAULT_LABELS.needsHuman);
      }
    }),
  );
});

describe("installing recipes", () => {
  // The lines that say what was copied, leaving the compile's own aside.
  const copied = (lines: ReadonlyArray<string>) =>
    lines.filter((line) => line.startsWith("wrote ") || line.startsWith("kept "));

  effect("copies the organism and the prompts it renders, and compiles it to a flow", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* checkout;
      const lines = yield* bake(repo, "implement");
      expect(copied(lines)).toEqual([
        `wrote .chernabog/documents/implement.yaml (implement recipe, ${V})`,
        `wrote .chernabog/prompts/implement.md (implement recipe, ${V})`,
      ]);
      expect(lines).toContain(
        ".chernabog/flows/implement.ts: written (.chernabog/flows/molecules/@chernabog+recipes+change.check@0.ts, .chernabog/flows/molecules/@chernabog+recipes+change.publish@0.ts, .chernabog/flows/molecules/@chernabog+recipes+implement.attempt@0.ts too)",
      );
      expect(yield* fs.readFileString(`${repo}/.chernabog/documents/implement.yaml`)).toBe(
        yield* recipeText("documents/implement.yaml"),
      );
      expect(yield* installed(repo)).toEqual(["implement"]);
    }),
  );

  effect("resolve-conflicts copies its organism and its prompt", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* checkout;
      expect(copied(yield* bake(repo, "resolve-conflicts"))).toEqual([
        `wrote .chernabog/documents/resolve-conflicts.yaml (resolve-conflicts recipe, ${V})`,
        `wrote .chernabog/prompts/resolve-conflicts.md (resolve-conflicts recipe, ${V})`,
      ]);
      expect(yield* fs.readFileString(`${repo}/.chernabog/prompts/resolve-conflicts.md`)).toBe(
        yield* recipeText("prompts/resolve-conflicts.md"),
      );
      expect(yield* installed(repo)).toEqual(["resolve-conflicts"]);
    }),
  );

  effect("never overwrites a flow the repo has, nor a prompt another recipe brought", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* checkout;
      yield* fs.makeDirectory(`${repo}/.chernabog/flows`, { recursive: true });
      yield* fs.writeFileString(`${repo}/.chernabog/flows/review.ts`, "// ours\n");
      const lines = yield* bake(repo, "review", "re-review");
      expect(copied(lines)).toEqual([
        "kept .chernabog/flows/review.ts, which is already there",
        `wrote .chernabog/documents/re-review.yaml (re-review recipe, ${V})`,
        `wrote .chernabog/prompts/review.md (re-review recipe, ${V})`,
      ]);
      expect(yield* fs.readFileString(`${repo}/.chernabog/flows/review.ts`)).toBe("// ours\n");
    }),
  );

  effect("refuses a recipe that does not exist, naming the ones that do", () =>
    Effect.gen(function* () {
      const found = yield* Effect.flip(bake(yield* checkout, "implement", "ship"));
      expect(found.message).toBe(
        "no recipe named ship (there are: implement, review, land, re-review, address-review, resolve-conflicts, plan, epic, human-initiated, post-merge, triage)",
      );
    }),
  );
});

describe("choosing recipes", () => {
  effect("bakes the ones named, each once, without asking", () =>
    Effect.gen(function* () {
      const answers = scripted([]);

      const lines = yield* baking(
        answers.layer,
        yield* checkout,
        Option.some(["review", "implement", "review"]),
      );

      expect(lines.filter((line) => line.includes("/documents/"))).toEqual([
        `wrote .chernabog/documents/review.yaml (review recipe, ${V})`,
        `wrote .chernabog/documents/implement.yaml (implement recipe, ${V})`,
      ]);
      expect(answers.asked).toEqual([]);
    }),
  );

  effect("bakes none with no one to ask", () =>
    Effect.gen(function* () {
      expect(yield* baking(Asker.none, yield* checkout, Option.none())).toEqual([]);
    }),
  );

  effect(
    "in a terminal, offers the ones the repo lacks, each with its description and docs, none picked",
    () =>
      Effect.gen(function* () {
        const repo = yield* checkout;
        yield* bake(repo, "implement");
        const answers = scripted([["human-initiated"]]);
        yield* baking(answers.layer, repo, Option.none());

        expect(yield* installed(repo)).toEqual(["implement", "human-initiated"]);
        const offered = answers.asked[0]?.choices ?? [];
        expect(offered.map((choice) => choice.value)).toEqual([
          "review",
          "land",
          "re-review",
          "address-review",
          "resolve-conflicts",
          "plan",
          "epic",
          "human-initiated",
          "post-merge",
          "triage",
        ]);
        expect(offered.some((choice) => choice.selected === true)).toBe(false);
        expect(offered[7]?.description).toContain(
          "https://dataquail.github.io/chernabog/recipes/human-initiated/",
        );
      }),
  );

  effect("asks nothing once the repo has every recipe", () =>
    Effect.gen(function* () {
      const repo = yield* checkout;
      yield* bake(repo, ...RECIPES.map((recipe) => recipe.name));
      const answers = scripted([]);

      expect(yield* baking(answers.layer, repo, Option.none())).toEqual([]);
      expect(answers.asked).toEqual([]);
    }),
  );
});

const TUNED = REVIEW_DOCUMENT.replace("flow: review", "flow: tuned");

const BROKEN = "flow: broken\nsteps:\n  - use: nothing.here\n";

// A checkout that also has a company's package of flow documents installed:
// tuned, which compiles, and broken, which doesn't.
const withOrganisms = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* checkout;
  const acme = `${root}/.chernabog/node_modules/@acme/recipes`;

  yield* fs.makeDirectory(`${acme}/documents`, { recursive: true });
  yield* fs.writeFileString(
    `${acme}/package.json`,
    printJson({
      name: "@acme/recipes",
      version: "1.0.0",
      peerDependencies: { "@chernabog/sdk": RELEASED_SDK },
      chernabog: {
        recipes: {
          tuned: { description: "Reviews, tuned", document: "documents/tuned.yaml" },
          broken: { description: "Won't compile", document: "documents/broken.yaml" },
        },
      },
    }),
  );
  yield* fs.writeFileString(`${acme}/documents/tuned.yaml`, TUNED);
  yield* fs.writeFileString(`${acme}/documents/broken.yaml`, BROKEN);
  yield* fs.writeFileString(
    `${root}/.chernabog/package.json`,
    printJson({
      dependencies: { "@chernabog/sdk": RELEASED_SDK },
      devDependencies: { "@chernabog/recipes": MANIFEST.version, "@acme/recipes": "1.0.0" },
    }),
  );

  return root;
});

const exists = (path: string) => FileSystem.FileSystem.use((fs) => fs.exists(path));

describe("copying a flow document", () => {
  effect("compiles the document it copied, and none of the repo's others", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* withOrganisms;
      // A document of the repo's own that won't compile, which isn't this add's.
      yield* fs.makeDirectory(`${repo}/.chernabog/documents`, { recursive: true });
      yield* fs.writeFileString(
        `${repo}/.chernabog/documents/mine.yaml`,
        BROKEN.replace("broken", "mine"),
      );

      const lines = yield* bake(repo, "@acme/recipes/tuned");

      expect(lines).toContain(".chernabog/flows/tuned.ts: written");
      expect(lines.some((line) => /mine\.yaml|flows\/mine\.ts/.test(line))).toBe(false);
      expect(yield* exists(`${repo}/.chernabog/flows/mine.ts`)).toBe(false);
    }),
  );

  effect("fails when the document it copied won't compile", () =>
    Effect.gen(function* () {
      const repo = yield* withOrganisms;

      const refused = yield* Effect.flip(bake(repo, "@acme/recipes/broken"));

      expect(refused.message).toContain("1 of the flow documents named need attention");
      expect(yield* exists(`${repo}/.chernabog/flows/broken.ts`)).toBe(false);
    }),
  );

  effect("compiles a document it keeps whose flow file is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* withOrganisms;
      yield* fs.makeDirectory(`${repo}/.chernabog/documents`, { recursive: true });
      yield* fs.writeFileString(`${repo}/.chernabog/documents/tuned.yaml`, TUNED);

      yield* bake(repo, "@acme/recipes/tuned");

      expect(yield* exists(`${repo}/.chernabog/flows/tuned.ts`)).toBe(true);
    }),
  );

  effect("keeps a flow file the repo has, copying no document to compile over it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* withOrganisms;
      yield* fs.makeDirectory(`${repo}/.chernabog/flows`, { recursive: true });
      yield* fs.writeFileString(`${repo}/.chernabog/flows/tuned.ts`, "ours\n");

      const lines = yield* bake(repo, "@acme/recipes/tuned");

      expect(lines).toEqual(["kept .chernabog/flows/tuned.ts, which is already there"]);
      expect(yield* fs.readFileString(`${repo}/.chernabog/flows/tuned.ts`)).toBe("ours\n");
      expect(yield* exists(`${repo}/.chernabog/documents/tuned.yaml`)).toBe(false);
    }),
  );
});

describe("the implement recipe's trigger", () => {
  effect(
    "queues auto:eligible issues, then auto:ship ones, saying so for claim and openPullRequest",
    () =>
      Effect.gen(function* () {
        const fake = makeFake("approve");
        fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
        expect((yield* flowTriggered(fake, implement)).map((work) => work.data)).toEqual([
          { issue: ISSUE },
        ]);
        fake.setLabels(ISSUE, [DEFAULT_LABELS.ship]);
        expect((yield* flowTriggered(fake, implement)).map((work) => work.data)).toEqual([
          { issue: ISSUE, label: DEFAULT_LABELS.ship },
        ]);
        fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible, DEFAULT_LABELS.ship]);
        expect((yield* flowTriggered(fake, implement)).map((work) => work.data)).toEqual([
          { issue: ISSUE },
        ]);
        fake.setLabels(ISSUE, []);
        expect(yield* flowTriggered(fake, implement)).toEqual([]);
      }),
  );

  // Another open or closed issue, labelled as given.
  const other = (
    fake: Fake,
    number: number,
    labels: Array<string> = [],
    state: "open" | "closed" = "open",
  ) => {
    fake.graph.made.set(number, {
      number,
      title: `Issue ${number}`,
      body: "",
      url: `https://github.com/dataquail/demo/issues/${number}`,
      createdAt: "2026-10-21T00:00:00Z",
      labels: [],
      assignees: [],
      state,
    });
    fake.setLabels(number, labels);
  };

  // An epic, labelled auto:epic, whose tasks include the queued issue.
  const epicOf = (fake: Fake, epic: number) => {
    other(fake, epic, [Plan.LABELS.epic]);
    fake.graph.subIssues.set(epic, [ISSUE]);
  };

  // The epic run's claim on `epic`.
  const claimed = (fake: Fake, epic: number) => {
    fake.commits.set(
      "epic-claim",
      Claims.messageOf({
        runId: "epic-run",
        persona: "data-quail",
        flow: "epic",
        claimedAt: "2026-10-26T14:00:00Z",
        withPerson: false,
      }),
    );
    fake.refs.set(Claims.refFor(Claims.epic(epic)), "epic-claim");
  };

  const triggeredWith = (fake: Fake) =>
    flowTriggered(fake, implement).pipe(
      Effect.map((work) =>
        work.map((found) => ({ data: found.data, held: Option.fromUndefinedOr(found.held) })),
      ),
    );

  effect("holds an issue open issues block, naming them, and starts one with none open", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
      other(fake, 12);
      other(fake, 13);
      other(fake, 14, [], "closed");
      fake.graph.blockedBy.set(ISSUE, [12, 13, 14]);
      expect(yield* triggeredWith(fake)).toEqual([
        { data: { issue: ISSUE }, held: Option.some("waits on #12, #13") },
      ]);

      fake.graph.blockedBy.set(ISSUE, [14]);
      expect(yield* triggeredWith(fake)).toEqual([{ data: { issue: ISSUE }, held: Option.none() }]);
    }),
  );

  effect("holds an auto:ship issue an open issue blocks, too", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      fake.setLabels(ISSUE, [DEFAULT_LABELS.ship]);
      other(fake, 12);
      fake.graph.blockedBy.set(ISSUE, [12]);
      expect(yield* triggeredWith(fake)).toEqual([
        { data: { issue: ISSUE, label: DEFAULT_LABELS.ship }, held: Option.some("waits on #12") },
      ]);
    }),
  );

  effect("leaves a task of an epic an epic run holds to that run", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
      epicOf(fake, 136);
      claimed(fake, 136);
      expect(yield* triggeredWith(fake)).toEqual([
        { data: { issue: ISSUE }, held: Option.some("belongs to the epic run on #136") },
      ]);
    }),
  );

  effect("starts a task of an epic no epic run holds", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
      epicOf(fake, 136);
      expect(yield* triggeredWith(fake)).toEqual([{ data: { issue: ISSUE }, held: Option.none() }]);
    }),
  );
});

const diffing = (repo: string, names: ReadonlyArray<string>) =>
  diffLines(repo, names).pipe(Effect.provide(recipes(Asker.none)));

describe("diffing against the recipes", () => {
  // A repo that baked review and re-review, edited review's organism, and has a flow of its own.
  const baked = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const repo = yield* checkout;
    yield* bake(repo, "review", "re-review");
    yield* fs.writeFileString(
      `${repo}/.chernabog/documents/review.yaml`,
      (yield* recipeText("documents/review.yaml")).replace("concurrency: 1", "concurrency: 2"),
    );
    yield* fs.writeFileString(`${repo}/.chernabog/flows/security.ts`, "export default {};\n");

    return repo;
  });

  effect(
    "shows each of the repo's flows against the recipe it came from, and the flows from none",
    () =>
      Effect.gen(function* () {
        const lines = yield* diffing(yield* baked, []);
        expect(lines[0]).toBe(
          `.chernabog/documents/review.yaml: differs from the review recipe in @chernabog/recipes@${V} (https://dataquail.github.io/chernabog/recipes/review/)`,
        );
        expect(lines[1]).toContain(
          "--- recipe/.chernabog/documents/review.yaml\n+++ repo/.chernabog/documents/review.yaml",
        );
        expect(lines[1]).toContain("-concurrency: 1\n+concurrency: 2");
        // The flows the organisms compile to are theirs, not flows from no recipe.
        expect(lines.slice(2)).toEqual([
          `.chernabog/prompts/review.md: the same as the review recipe in @chernabog/recipes@${V}`,
          `.chernabog/documents/re-review.yaml: the same as the re-review recipe in @chernabog/recipes@${V}`,
          ".chernabog/flows/security.ts: from no recipe",
        ]);
      }),
  );

  effect("with names, only those recipes, including one the repo lacks", () =>
    Effect.gen(function* () {
      const lines = yield* diffing(yield* baked, ["re-review", "implement"]);
      expect(lines).toEqual([
        `.chernabog/documents/re-review.yaml: the same as the re-review recipe in @chernabog/recipes@${V}`,
        `.chernabog/prompts/review.md: the same as the re-review recipe in @chernabog/recipes@${V}`,
        ".chernabog/documents/implement.yaml: not in the repo; chernabog recipes add implement copies it",
        ".chernabog/prompts/implement.md: not in the repo; chernabog recipes add implement copies it",
      ]);
    }),
  );

  effect(
    "in a repo an earlier chernabog baked, with no recipe package, points to init to install one",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const repo = yield* fs.makeTempDirectoryScoped({ prefix: "chernabog-recipes-" });
        yield* fs.makeDirectory(`${repo}/.chernabog/flows`, { recursive: true });
        yield* fs.makeDirectory(`${repo}/.chernabog/node_modules/@chernabog`, { recursive: true });
        yield* fs.writeFileString(
          `${repo}/.chernabog/package.json`,
          printJson({ dependencies: { "@chernabog/sdk": RELEASED_SDK } }),
        );
        // The SDK linked, as in a checkout, so nothing installs it from npm.
        yield* fs.symlink(`${PACKAGE}/../sdk`, `${repo}/.chernabog/node_modules/@chernabog/sdk`);
        yield* fs.writeFileString(
          `${repo}/.chernabog/flows/implement.ts`,
          yield* FileSystem.FileSystem.use((files) =>
            files.readFileString(`${PACKAGE}/../../test/copied-recipes/implement.ts`),
          ),
        );

        expect(yield* diffing(repo, [])).toEqual([
          ".chernabog/flows/implement.ts: from no recipe",
          "No recipe package is installed in .chernabog/, so none of its flows can be told from a recipe. If an earlier chernabog baked them, chernabog init installs @chernabog/recipes, keeping every file, and then chernabog recipes diff compares them.",
        ]);
      }),
  );

  effect("says when the repo has no flows", () =>
    Effect.gen(function* () {
      expect(yield* diffing(yield* checkout, [])).toEqual([
        ".chernabog/flows/ has no flows; chernabog recipes list shows the recipes",
      ]);
    }),
  );
});
