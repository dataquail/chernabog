// The review-side organisms (ADR 25, #824), written over the molecules
// @chernabog/recipes ships in packages/recipes/molecules/, compile to ordinary
// flow files and run each of their recipe's scenarios as the recipe does,
// but for the differences each scenario names.

import {
  type Compose,
  DEFAULT_LABELS,
  type Flow,
  Molecules,
  PullRequest,
  Resume,
} from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import YAML from "yaml";

import reReview from "../packages/recipes/flows/re-review.ts";
import review from "../packages/recipes/flows/review.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import {
  observe,
  type Observed,
  RE_REVIEW_SCENARIOS,
  RE_REVIEW_WORK_ITEM,
  REVIEW_SCENARIOS,
  REVIEW_WORK_ITEM,
  reviewAsked,
  type Scenario,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { type Fake, flowTriggered, PULL, repo, runToEnd, summaryOf } from "./sdk-fakes.ts";

// The package the molecules in packages/recipes/molecules/ are from, at the
// major the organisms name them by.
const RECIPES = {
  kind: "package",
  package: "@chernabog/recipes",
  major: 0,
  version: "0.8.0",
} as const;

const jsonOf = (source: string) => Schema.decodeUnknownSync(Schema.Json)(YAML.parse(source));

// The organism `name` from packages/recipes/documents/, compiled over every
// molecule the package holds, written as a repo's .chernabog/ would hold it,
// and loaded.
const organism = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* path.fromFileUrl(new URL("../packages/recipes", import.meta.url));
    const files = yield* fs.readDirectory(path.join(root, "molecules"));

    const molecules = yield* Effect.forEach(
      files.filter((file) => file.endsWith(".yaml")).toSorted(),
      (file) =>
        Effect.map(fs.readFileString(path.join(root, "molecules", file)), (source) => ({
          origin: `molecules/${file}`,
          contents: jsonOf(source),
          scope: RECIPES,
        })),
    );

    const document = yield* fs.readFileString(path.join(root, "documents", `${name}.yaml`));

    const { flow, modules } = Result.getOrThrow(
      Molecules.compileFlow({ document: jsonOf(document), molecules }),
    );

    const cache = yield* path.fromFileUrl(new URL("../node_modules/.cache", import.meta.url));

    yield* fs.makeDirectory(cache, { recursive: true });

    const directory = yield* fs.makeTempDirectoryScoped({ directory: cache, prefix: "organism-" });
    const placed = path.join(directory, "flows", "molecules");

    yield* fs.makeDirectory(placed, { recursive: true });

    for (const module of modules) {
      yield* fs.writeFileString(path.join(placed, module.module), module.source);
    }

    const file = path.join(directory, "flows", `${name}.ts`);

    yield* fs.writeFileString(file, flow);

    return yield* Effect.promise(
      (): Promise<{ readonly default: Flow; readonly plan: Compose.FlowPlan }> => import(file),
    );
  });

// The steps that park, which each form names apart: the recipe's hold, and
// the organism's park on its phase.
const PARKING_STEP =
  /^(held-since-pr-\d+|merge-hold-limit-pr-\d+|merge-held-pr-\d+-.+|merge-pr-\d+-\d+|park-.+|await-.+)$/;

// What a run does apart from how it parks: the recipe's hold waits in its
// own steps, and the organism parks on its phase.
const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
  waitedInRun: false,
});

const runsAsTheRecipe = (
  name: string,
  recipe: Flow,
  scenario: Scenario,
  work: typeof REVIEW_WORK_ITEM,
) =>
  Effect.gen(function* () {
    const flow = (yield* organism(name)).default;
    const { did, ends, settings, setup, wake } = scenario;
    const fromRecipe = yield* observe(recipe, name, setup, work, wake, settings);
    const fromOrganism = yield* observe(flow, name, setup, work, wake, settings);

    expect(fromRecipe.status).toBe(ends);
    did(fromRecipe);
    expect(parkingApart(fromOrganism)).toEqual(parkingApart(fromRecipe));

    return { fromRecipe, fromOrganism };
  });

describe("the review organism runs as the recipe does", () => {
  for (const scenario of REVIEW_SCENARIOS) {
    effect(
      scenario.title,
      () => runsAsTheRecipe("review", review, scenario, REVIEW_WORK_ITEM),
      60_000,
    );
  }
});

// Only auto:ship merges, on every way to a merge: a run that takes a held
// merge up asks pr.landing again whether it ships. With the label taken off
// while the merge held, it leaves the pull request for a person to merge.
// The recipe merges nothing either, but its source offers only held merges
// that still ship, so its hold is never taken up: its run stays ended at the
// park, where the organism's ends.
const unshippedWhileHeld = {
  setup: () => {
    const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
    fake.merge.baseCi = Option.some({ state: "red", failedChecks: ["test"] });

    return fake;
  },
  wake: {
    signal: [PullRequest.BASE_GREEN, "merge-held"],
    change: (fake: ReturnType<typeof reviewAsked>) => {
      fake.merge.baseCi = Option.some({ state: "green" });
      fake.setLabels(PULL, []);
    },
  },
  settings: { holdMergesOnBrokenBase: true, mergeHoldTimeout: "8 seconds" },
};

describe("the review organism merges only what ships", () => {
  effect(
    "when auto:ship comes off while the merge holds",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;
        const { settings, setup, wake } = unshippedWhileHeld;

        const fromRecipe = yield* observe(
          review,
          "review",
          setup,
          REVIEW_WORK_ITEM,
          wake,
          settings,
        );

        const fromOrganism = yield* observe(
          flow,
          "review",
          setup,
          REVIEW_WORK_ITEM,
          wake,
          settings,
        );

        expect(fromRecipe.merges).toEqual([]);
        expect(fromRecipe.status).toBe("ended-at-park");

        // It parked once, and the run that took the merge up merged nothing.
        expect(fromOrganism.steps).toContain("park-merge-held");
        expect(fromOrganism.merges).toEqual([]);
        expect(fromOrganism.status).toBe("done");
        expect(fromOrganism.summary).toBe(`#${PULL} approved; a person merges`);
      }),
    60_000,
  );
});

// The record a review's run that parked on a held merge leaves on the pull
// request: the flow and the node that parked, the work item's key, and since
// when, `since`.
const heldSince = (fake: Fake, flow: string, key: string, node: string, since: number) => {
  fake.recordPhase(`pr-${PULL}`, "merge-held", {
    at: DateTime.makeUnsafe(since),
    data: {
      since: DateTime.formatIso(DateTime.makeUnsafe(since)),
      flow,
      node,
      key,
      carried: {},
    },
  });
};

// The items a flow's trigger offers from its parks.
const parkedItems = (fake: Fake, flow: Flow, settings = {}) =>
  flowTriggered(fake, flow, settings).pipe(
    Effect.map((items) => items.filter((found) => Option.isSome(Resume.takenUp(found)))),
    Effect.orDie,
  );

const REVIEW_PARK = "steps[2].on.held.steps[1]";

describe("the review organism's held merge", () => {
  effect(
    "is held while CI on the base is red, saying why",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;
        const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
        fake.people.requested = [];
        fake.merge.baseCi = Option.some({ state: "red", failedChecks: ["test"] });
        heldSince(fake, "review", `pr-${PULL}`, REVIEW_PARK, yield* Clock.currentTimeMillis);

        const [held] = yield* parkedItems(fake, flow, { holdMergesOnBrokenBase: true });

        expect(held.key).toBe(`pr-${PULL}`);
        expect(held.held).toBe(`holds the merge of #${PULL}: CI failing on main`);
      }),
    60_000,
  );

  effect(
    "past a day, goes to a person and merges nothing",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;
        const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
        fake.people.requested = [];
        fake.merge.baseCi = Option.some({ state: "red", failedChecks: ["test"] });
        heldSince(fake, "review", `pr-${PULL}`, REVIEW_PARK, 0);

        const late = yield* Effect.fromOption(Arr.head(yield* parkedItems(fake, flow))).pipe(
          Effect.orDie,
        );

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(flowHandle(repo, "review", flow), fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("CI on its base stayed red for a day");
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.phases()[`pr-${PULL}`]).toBe("with-person");
        expect(yield* parkedItems(fake, flow)).toEqual([]);
      }),
    60_000,
  );
});

describe("the re-review organism runs as the recipe does", () => {
  for (const scenario of RE_REVIEW_SCENARIOS) {
    effect(
      scenario.title,
      () => runsAsTheRecipe("re-review", reReview, scenario, RE_REVIEW_WORK_ITEM),
      60_000,
    );
  }
});

describe("the re-review organism's held merge", () => {
  effect(
    "is kept on the pull request's record, and offered again under the re-review's own work item",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("re-review")).default;

        const { settings, setup } = Option.getOrThrow(
          Arr.findFirst(RE_REVIEW_SCENARIOS, (each) => each.title.includes("merge holds")),
        );

        // The fake the run parks on, kept to read its record and offer it again.
        const made: Array<Fake> = [];

        const run = yield* observe(
          flow,
          "re-review",
          () => {
            const fake = setup();
            made.push(fake);

            return fake;
          },
          RE_REVIEW_WORK_ITEM,
          void 0,
          settings,
        );

        const fake = Option.getOrThrow(Arr.head(made));

        expect(run.status).toBe("ended-at-park");
        // The record is the pull request's, pr-7, never the work item's key:
        // nothing is kept, or claimed, under that.
        expect(fake.phases()[`pr-${PULL}`]).toBe("merge-held");
        expect(Object.keys(fake.phases())).not.toContain(RE_REVIEW_WORK_ITEM.key);

        fake.merge.baseCi = Option.some({ state: "green" });
        fake.people.requested = [];

        const [again] = yield* parkedItems(fake, flow, settings);

        expect(again.key).toBe(RE_REVIEW_WORK_ITEM.key);
        expect(again.data).toMatchObject({ pullRequest: PULL });
        expect(Option.map(Resume.takenUp(again), (park) => park.phase)).toEqual(
          Option.some("merge-held"),
        );
      }),
    60_000,
  );
});
