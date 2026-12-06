// The review-side organisms (ADR 25, #824), written over the molecules
// @chernabog/recipes ships in packages/recipes/molecules/, compile to ordinary
// flow files and run each of their recipe's scenarios as the recipe does,
// but for the differences each scenario names.

import {
  Claims,
  type Compose,
  DEFAULT_LABELS,
  type Flow,
  Molecules,
  Phases,
  PullRequest,
  Resume,
  Review,
} from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import YAML from "yaml";

import addressReview from "../packages/recipes/flows/address-review.ts";
import reReview from "../packages/recipes/flows/re-review.ts";
import review from "../packages/recipes/flows/review.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { DEFAULT_LIMITS } from "../src/repo-config.ts";
import {
  ADDRESS_REVIEW_LAYER_SCENARIOS,
  ADDRESS_REVIEW_LAYER_WORK_ITEM,
  ADDRESS_REVIEW_SCENARIOS,
  ADDRESS_REVIEW_WORK_ITEM,
  inRepo,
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
import {
  type Fake,
  flowTriggered,
  PULL,
  repo,
  repoFake,
  runToEnd,
  summaryOf,
} from "./sdk-fakes.ts";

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
// its wait for a merge's checks after the first reading of them, and the
// organism's park on its phase, and its move back to approved where the
// landing doesn't merge, which takes a held merge up off merge-held and
// writes nothing on a first run, whose review left it approved.
const PARKING_STEP =
  /^(held-since-pr-\d+|merge-hold-limit-pr-\d+|merge-held-pr-\d+-.+|merge-pr-\d+-\d+|merge-ci-pr-\d+-1-(?:[2-9]|\d{2,})|merge-ci-wait-pr-\d+-.+|park-.+|await-.+|progress-(unshipped|stacked|conflicts)Approved)$/;

// The record a park leaves where the recipe, waiting in its run, leaves the
// one before: the organism's wait for a merge's checks records merge-pending
// over approved (#859), and a merged pull request's record ends there.
const parkedRecord = (phase: string) => {
  if (phase === Phases.PHASES.pullRequest.mergePending) {
    return Phases.PHASES.pullRequest.approved;
  }

  return phase;
};

// What a run does apart from how it parks: the recipe's hold waits in its
// own steps, and the organism parks on its phase.
const parkingApart = (run: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !PARKING_STEP.test(step)),
  phases: Object.fromEntries(
    Object.entries(run.phases).map(([item, phase]) => [item, parkedRecord(phase)]),
  ),
  waitedInRun: false,
});

// address-review's intended differences from its recipe, apart from how it
// parks: the organism's own read of CI is named by its round alone (`ci-1-1`,
// the recipe's `ci-1-1#review-1`), and it says what changed as soon as the fix
// is pushed (`say-addressed-1`), since a run that takes the pull request up
// after CI has only what the park carries, so it says so on a pull request
// that then goes to a person too.
const ADDRESSED = /^Addressed review \d+:/;

const outOfReview = (step: string) => step.replace(/#review-\d+$/, "");

// The step only the organism takes: it says what changed once the fix is
// pushed.
const OWN_STEP = /^say-addressed-\d+$/;

const addressApart = (run: Observed, recipe: Observed): Observed => ({
  ...run,
  steps: run.steps.filter((step) => !OWN_STEP.test(step)).map(outOfReview),
  agentSteps: run.agentSteps.map(outOfReview),
  comments: Option.match(
    Option.liftPredicate(recipe.comments, (said) => said.some((body) => ADDRESSED.test(body))),
    {
      onNone: () => run.comments.filter((body) => !ADDRESSED.test(body)),
      onSome: () => run.comments,
    },
  ),
});

const runsAsTheRecipe = (
  name: string,
  recipe: Flow,
  scenario: Scenario,
  work: typeof REVIEW_WORK_ITEM,
  apart: (run: Observed, recipe: Observed) => Observed = (run) => run,
) =>
  Effect.gen(function* () {
    const flow = (yield* organism(name)).default;
    const { did, ends, settings, setup, wake } = scenario;
    const fromRecipe = yield* observe(recipe, name, setup, work, wake, settings);
    const fromOrganism = yield* observe(flow, name, setup, work, wake, settings);

    expect(fromRecipe.status).toBe(ends);
    did(fromRecipe);
    expect(parkingApart(apart(fromOrganism, fromRecipe))).toEqual(
      parkingApart(apart(fromRecipe, fromRecipe)),
    );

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
        // It took the pull request off merge-held, so its source doesn't
        // offer it again on every tick.
        expect(fromOrganism.phases[`pr-${PULL}`]).toBe("approved");
      }),
    60_000,
  );

  // The same of a merge that waited for its own checks (#859): the run that
  // takes it up from merge-pending asks pr.landing again whether it ships.
  effect(
    "when auto:ship comes off while the merge waits for its checks",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;

        const fromOrganism = yield* observe(
          flow,
          "review",
          () => {
            const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
            fake.merge.ciReads.push({ state: "pending", waitingOn: ["test"] });

            return fake;
          },
          REVIEW_WORK_ITEM,
          {
            signal: "merge-pending",
            change: (fake) => {
              fake.setLabels(PULL, []);
            },
          },
        );

        // It parked once, and the run that took the merge up merged nothing.
        expect(fromOrganism.steps).toContain("park-merge-pending");
        expect(fromOrganism.merges).toEqual([]);
        expect(fromOrganism.status).toBe("done");
        expect(fromOrganism.summary).toBe(`#${PULL} approved; a person merges`);
      }),
    60_000,
  );
});

// The record a review's run that parked on a held merge (or, with `phase`, a
// merge waiting for its checks) leaves on the pull request: the flow and the
// node that parked, the work item's key, the persona that parked, and since
// when, `since`. A park recorded before parks named their persona has none.
const heldSince = (
  fake: Fake,
  flow: string,
  key: string,
  node: string,
  since: number,
  persona: Option.Option<string> = Option.some("data-quail"),
  phase = "merge-held",
) => {
  fake.recordPhase(`pr-${PULL}`, phase, {
    at: DateTime.makeUnsafe(since),
    data: {
      since: DateTime.formatIso(DateTime.makeUnsafe(since)),
      flow,
      node,
      key,
      ...Option.match(persona, { onNone: () => ({}), onSome: (login) => ({ persona: login }) }),
      carried: {},
    },
  });
};

// The data of the record on the pull request, as a park wrote it.
const recordData = (fake: Fake) =>
  Option.getOrThrow(
    Option.flatMap(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)), (found) => found.data),
  );

// The record on the pull request, as its park wrote it, moved back to `since`.
const parkedSince = (fake: Fake, phase: string, since: number) => {
  const data = recordData(fake);

  fake.recordPhase(`pr-${PULL}`, phase, {
    at: DateTime.makeUnsafe(since),
    data: { ...data, since: DateTime.formatIso(DateTime.makeUnsafe(since)) },
  });
};

// The items a flow's trigger offers from its parks.
const parkedItems = (fake: Fake, flow: Flow, settings = {}) =>
  flowTriggered(fake, flow, settings).pipe(
    Effect.map((items) => items.filter((found) => Option.isSome(Resume.takenUp(found)))),
    Effect.orDie,
  );

const REVIEW_PARK = "steps[2].on.held.steps[1]";

const PENDING_PARK = "steps[2].on.pending.steps[0]";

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
    "past its time, goes to a person and merges nothing",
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
        // No mergeHoldTimeout or ciTimeout set: config.yaml's old limit, two hours.
        expect(summaryOf(finished)).toContain("The merge held for 2 hours");
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.phases()[`pr-${PULL}`]).toBe("with-person");
        expect(yield* parkedItems(fake, flow)).toEqual([]);
      }),
    60_000,
  );
});

describe("the review organism's held merge waits as long as the team's mergeHoldTimeout", () => {
  // A held merge parked three hours ago, as the source offers it under
  // `settings`, in a repo whose config.yaml sets the old limits `limits`.
  const offeredAfterThreeHours = (
    settings: { readonly mergeHoldTimeout?: string; readonly ciTimeout?: string },
    limits: Partial<typeof DEFAULT_LIMITS> = {},
  ) =>
    Effect.gen(function* () {
      const flow = (yield* organism("review")).default;
      const fake = repoFake("approve", { limits: { ...DEFAULT_LIMITS, ...limits } });
      fake.people.me = "data-quail";
      fake.setLabels(PULL, [DEFAULT_LABELS.ship]);
      fake.merge.baseCi = Option.some({ state: "red", failedChecks: ["test"] });
      const now = yield* Clock.currentTimeMillis;
      heldSince(fake, "review", `pr-${PULL}`, REVIEW_PARK, now - 3 * 60 * 60 * 1000);

      const [item] = yield* parkedItems(fake, flow, { holdMergesOnBrokenBase: true, ...settings });

      return Option.getOrThrow(Resume.takenUp(item));
    });

  effect(
    "past a team's 2 hours, it is expired, and says so",
    () =>
      Effect.gen(function* () {
        const park = yield* offeredAfterThreeHours({ mergeHoldTimeout: "2 hours" });

        expect(park.expired).toBe(true);
        expect(park.within).toBe("2 hours");
      }),
    60_000,
  );

  effect(
    "with none set, as long as the team's ciTimeout, as pr.land's hold waits",
    () =>
      Effect.gen(function* () {
        const park = yield* offeredAfterThreeHours({ ciTimeout: "4 hours" });

        expect(park.expired).toBe(false);
        expect(park.within).toBe("4 hours");
      }),
    60_000,
  );

  effect(
    "with neither set, as long as config.yaml's old limits.ciTimeout, key by key",
    () =>
      Effect.gen(function* () {
        const longer = yield* offeredAfterThreeHours({}, { ciTimeout: Duration.hours(5) });

        expect(longer.expired).toBe(false);
        expect(longer.within).toBe("5 hours");

        // Two hours unless config.yaml says otherwise.
        const unset = yield* offeredAfterThreeHours({});

        expect(unset.expired).toBe(true);
        expect(unset.within).toBe("2 hours");
      }),
    60_000,
  );
});

describe("the review organism's held merge is taken up only by the persona that parked", () => {
  // The repo's personas, as its committed config lists them.
  const PERSONAS = ["data-quail", "zach"];

  // A held merge on a red base, parked by `persona` `ago` milliseconds ago,
  // offered to data-quail in a repo of `personas`.
  const offeredOf = (
    persona: Option.Option<string>,
    setup: (fake: Fake) => void = () => {},
    personas: ReadonlyArray<string> = PERSONAS,
    ago = 0,
  ) =>
    Effect.gen(function* () {
      const flow = (yield* organism("review")).default;
      const fake = reviewAsked("approve", [DEFAULT_LABELS.ship], personas);
      fake.people.requested = [];
      fake.merge.baseCi = Option.some({ state: "red", failedChecks: ["test"] });
      const now = yield* Clock.currentTimeMillis;
      heldSince(fake, "review", `pr-${PULL}`, REVIEW_PARK, now - ago, persona);
      setup(fake);

      return yield* parkedItems(fake, flow, { holdMergesOnBrokenBase: true });
    });

  effect(
    "records the persona that parked",
    () =>
      Effect.gen(function* () {
        const fake = unshippedWhileHeld.setup();
        const flow = (yield* organism("review")).default;
        const handle = flowHandle(inRepo(unshippedWhileHeld.settings), "review", flow);

        const parked = yield* runToEnd(handle, fake, REVIEW_WORK_ITEM);

        expect(parked.status).toBe("ended-at-park");
        expect(recordData(fake)).toMatchObject({ persona: "data-quail" });
      }),
    60_000,
  );

  effect(
    "is the parking persona's, though no review of it is requested any more",
    () =>
      Effect.gen(function* () {
        const items = yield* offeredOf(Option.some("data-quail"));

        expect(items).toHaveLength(1);
        expect(items[0].elsewhere).toBeUndefined();
      }),
    60_000,
  );

  effect(
    "is left for the persona that parked by any other",
    () =>
      Effect.gen(function* () {
        const [item] = yield* offeredOf(Option.some("zach"));

        expect(item.elsewhere).toBe("parked by zach");
      }),
    60_000,
  );

  effect(
    "recorded before parks named their persona, goes to the persona whose approval is on the head",
    () =>
      Effect.gen(function* () {
        const approvedBy = (login: string) => (fake: Fake) => {
          fake.submitted.push({ author: login, state: "APPROVED", commitSha: fake.git.head });
        };

        const [mine] = yield* offeredOf(Option.none(), approvedBy("data-quail"));
        const [theirs] = yield* offeredOf(Option.none(), approvedBy("zach"));

        expect(mine.elsewhere).toBeUndefined();
        expect(mine.held).toBe(`holds the merge of #${PULL}: CI failing on main`);
        expect(theirs.elsewhere).toBe("parked by zach");
      }),
    60_000,
  );

  effect(
    "recorded before parks named their persona, with no approval on the head, is held for a person",
    () =>
      Effect.gen(function* () {
        const [item] = yield* offeredOf(Option.none());

        expect(item.held).toBe(Review.parkedByNoOneWhy("merge-held"));
        expect(item.elsewhere).toBeUndefined();
      }),
    60_000,
  );

  effect(
    "parked by a persona the repo no longer has, goes as any item is routed, never stranded",
    () =>
      Effect.gen(function* () {
        const [item] = yield* offeredOf(Option.some("zach"), () => {}, ["data-quail"]);

        expect(item.elsewhere).toBeUndefined();
        expect(item.held).toBe(`holds the merge of #${PULL}: CI failing on main`);
      }),
    60_000,
  );

  effect(
    "past its within, goes as any item is routed, so its expired steps run somewhere",
    () =>
      Effect.gen(function* () {
        const [item] = yield* offeredOf(
          Option.some("zach"),
          () => {},
          PERSONAS,
          3 * 24 * 60 * 60 * 1000,
        );

        expect(Option.map(Resume.takenUp(item), (park) => park.expired)).toEqual(Option.some(true));
        expect(item.elsewhere).toBeUndefined();
      }),
    60_000,
  );

  effect(
    "recorded before parks named their persona, approved by someone no persona here is, is held for a person",
    () =>
      Effect.gen(function* () {
        const [item] = yield* offeredOf(Option.none(), (fake) => {
          fake.submitted.push({ author: "a-person", state: "APPROVED", commitSha: fake.git.head });
        });

        expect(item.held).toBe(Review.parkedByNoOneWhy("merge-held"));
        expect(item.elsewhere).toBeUndefined();
      }),
    60_000,
  );

  effect(
    "recorded before parks named their persona and held for a person, stays held past its within",
    () =>
      Effect.gen(function* () {
        const [item] = yield* offeredOf(Option.none(), () => {}, PERSONAS, 3 * 24 * 60 * 60 * 1000);

        expect(Option.map(Resume.takenUp(item), (park) => park.expired)).toEqual(Option.some(true));
        expect(item.held).toBe(Review.parkedByNoOneWhy("merge-held"));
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
        expect(
          [...fake.refs.keys()].filter((ref) => ref.includes(RE_REVIEW_WORK_ITEM.key)),
        ).toEqual([]);

        fake.merge.baseCi = Option.some({ state: "green" });
        fake.people.requested = [];

        const offered = yield* parkedItems(fake, flow, settings);

        expect(offered).toHaveLength(1);

        const [again] = offered;

        expect(again.held).toBeUndefined();
        expect(again.key).toBe(RE_REVIEW_WORK_ITEM.key);
        expect(again.data).toMatchObject({ pullRequest: PULL });
        expect(Option.map(Resume.takenUp(again), (park) => park.phase)).toEqual(
          Option.some("merge-held"),
        );
      }),
    60_000,
  );
});

describe("the re-review organism's held merge, past the team's mergeHoldTimeout", () => {
  effect(
    "goes to a person, saying how long it held, and merges nothing",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("re-review")).default;

        const { settings, setup } = Option.getOrThrow(
          Arr.findFirst(RE_REVIEW_SCENARIOS, (each) => each.title.includes("merge holds")),
        );

        const handle = flowHandle(inRepo(settings), "re-review", flow);

        const fake = setup();
        const parked = yield* runToEnd(handle, fake, RE_REVIEW_WORK_ITEM);

        expect(parked.status).toBe("ended-at-park");

        parkedSince(fake, "merge-held", 0);
        fake.people.requested = [];

        const late = yield* Effect.fromOption(
          Arr.head(yield* parkedItems(fake, flow, settings)),
        ).pipe(Effect.orDie);

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        // The scenario's team sets mergeHoldTimeout to 8 seconds.
        expect(summaryOf(finished)).toContain("The merge held for 8 seconds");
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.phases()[`pr-${PULL}`]).toBe("with-person");
        expect(yield* parkedItems(fake, flow, settings)).toEqual([]);
      }),
    60_000,
  );
});

describe("the address-review organism runs as the recipe does", () => {
  for (const scenario of ADDRESS_REVIEW_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        runsAsTheRecipe(
          "address-review",
          addressReview,
          scenario,
          ADDRESS_REVIEW_WORK_ITEM,
          addressApart,
        ),
      60_000,
    );
  }

  for (const scenario of ADDRESS_REVIEW_LAYER_SCENARIOS) {
    effect(
      scenario.title,
      () =>
        runsAsTheRecipe(
          "address-review",
          addressReview,
          scenario,
          ADDRESS_REVIEW_LAYER_WORK_ITEM,
          addressApart,
        ),
      60_000,
    );
  }
});

describe("the address-review organism's wait for its fix's CI", () => {
  const greenFix = Option.getOrThrow(
    Arr.findFirst(ADDRESS_REVIEW_SCENARIOS, (each) => each.title.includes("CI is green")),
  );

  // The fix pushed while CI runs on it.
  const pending = () => {
    const fake = greenFix.setup();
    fake.merge.ci = { state: "pending", waitingOn: ["test"] };

    return fake;
  };

  effect(
    "parks on the pull request's record, and a new run asks the reviewer again once CI is green",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("address-review")).default;

        const run = yield* observe(flow, "address-review", pending, ADDRESS_REVIEW_WORK_ITEM, {
          signal: "awaiting-fix-ci",
          change: (fake) => {
            fake.merge.ci = { state: "green" };
          },
        });

        expect(run.status).toBe("done");
        expect(run.summary).toBe(`#${PULL}: addressed review 1; asked data-quail to review again`);
        expect(run.steps).toContain("ask-again-1");
        expect(run.pushes).toBe(2);
        expect(run.comments.filter((body) => body.startsWith("Addressed review 1:"))).toHaveLength(
          1,
        );
      }),
    60_000,
  );

  effect(
    "carries the rounds, the scope and the author's session, and is taken up only by a run that holds the pull request's claim",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("address-review")).default;
        const handle = flowHandle(repo, "address-review", flow);
        const fake = pending();

        const parked = yield* runToEnd(handle, fake, ADDRESS_REVIEW_WORK_ITEM);

        expect(parked.status).toBe("ended-at-park");
        expect(fake.phases()[`pr-${PULL}`]).toBe("awaiting-fix-ci");
        expect(Object.keys(fake.phases())).not.toContain(ADDRESS_REVIEW_WORK_ITEM.key);

        const data = Option.getOrThrow(
          Option.flatMap(
            Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)),
            (found) => found.data,
          ),
        );

        expect(data).toMatchObject({
          flow: "address-review",
          key: ADDRESS_REVIEW_WORK_ITEM.key,
          carried: {
            round: 1,
            "asked.round": 1,
            scope: "review-1",
            author: {
              $record: {
                sessionId: { $option: "some", value: "implement-session" },
                adapter: { $option: "some", value: "claude" },
                withPerson: false,
              },
            },
          },
        });
        // Well under the 4 KB a record's data may hold.
        const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(data);

        expect(encoded.length).toBeLessThan(1024);
        // The claim lasts the run that parked (ADR 25, decision 13).
        expect(fake.refs.has(Claims.refFor(Claims.pullRequest(PULL)))).toBe(false);

        fake.merge.ci = { state: "green" };

        const [again] = yield* parkedItems(fake, flow);

        expect(again.key).toBe(ADDRESS_REVIEW_WORK_ITEM.key);
        expect(Option.map(Resume.takenUp(again), (park) => park.phase)).toEqual(
          Option.some("awaiting-fix-ci"),
        );

        // Another run takes the pull request after the item was offered: the
        // run that takes the park up claims the pull request, pr-7, not its
        // work item's key, so it finds the claim taken and does nothing.
        fake.refs.set(Claims.refFor(Claims.pullRequest(PULL)), "held0000");

        const lost = yield* runToEnd(handle, fake, again);

        expect(lost.status).toBe("skipped");
        expect(fake.phases()[`pr-${PULL}`]).toBe("awaiting-fix-ci");
        expect(fake.git.pushes).toBe(2);
      }),
    60_000,
  );

  effect(
    "taken up from a park an earlier document recorded, carrying only the rounds, fixes CI in its own session",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("address-review")).default;
        const handle = flowHandle(repo, "address-review", flow);
        const fake = pending();

        yield* runToEnd(handle, fake, ADDRESS_REVIEW_WORK_ITEM);

        // As #863's document recorded it: no scope, no session.
        const record = Option.getOrThrow(Option.fromUndefinedOr(fake.records().get(`pr-${PULL}`)));
        fake.recordPhase(`pr-${PULL}`, "awaiting-fix-ci", {
          at: record.at,
          by: record.by,
          data: {
            ...Option.getOrElse(record.data, () => ({})),
            carried: { round: 1, "asked.round": 1 },
          },
        });
        fake.merge.ci = { state: "red", failedChecks: ["test"] };

        const pushed = fake.git.pushes;
        const [again] = yield* parkedItems(fake, flow);
        const resumed = yield* runToEnd(handle, fake, again);

        // It fixed, pushed, and went on to read CI again, rather than fail
        // on a session it wasn't carried.
        expect(resumed.status).not.toBe("failed");
        expect(fake.git.pushes).toBeGreaterThan(pushed);
      }),
    60_000,
  );
});

describe("the address-review organism's parked fix", () => {
  const greenFix = Option.getOrThrow(
    Arr.findFirst(ADDRESS_REVIEW_SCENARIOS, (each) => each.title.includes("CI is green")),
  );

  // A fix parked on its pending CI, by the run `setup`'s fake starts.
  const parkedFix = (setup: () => Fake = greenFix.setup) =>
    Effect.gen(function* () {
      const flow = (yield* organism("address-review")).default;
      const handle = flowHandle(repo, "address-review", flow);
      const fake = setup();
      fake.merge.ci = { state: "pending", waitingOn: ["test"] };

      const parked = yield* runToEnd(handle, fake, ADDRESS_REVIEW_WORK_ITEM);

      expect(parked.status).toBe("ended-at-park");
      expect(recordData(fake)).toMatchObject({ persona: fake.people.me });

      return { fake, flow, handle };
    });

  effect(
    "is taken up by none but its author, and of them the persona that parked",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFix();
        const author = fake.people.me;
        fake.merge.ci = { state: "green" };

        // The reviewer runs address-review too, and isn't the pull request's author.
        fake.people.me = "data-quail";
        const [byReviewer] = yield* parkedItems(fake, flow);

        expect(byReviewer.elsewhere).toBe("not this persona's pull request");

        fake.people.me = author;
        const [byAuthor] = yield* parkedItems(fake, flow);

        expect(byAuthor.elsewhere).toBeUndefined();
      }),
    60_000,
  );

  effect(
    "recorded before parks named their persona, is still offered to its author as routing says",
    () =>
      Effect.gen(function* () {
        const { fake, flow } = yield* parkedFix();
        fake.merge.ci = { state: "green" };
        const { persona: _parker, ...data } = recordData(fake);
        fake.recordPhase(`pr-${PULL}`, "awaiting-fix-ci", { at: yield* DateTime.now, data });

        const [item] = yield* parkedItems(fake, flow);

        expect(item.elsewhere).toBeUndefined();
        expect(item.held).toBeUndefined();
      }),
    60_000,
  );

  effect(
    "whose review moved on is held, and once its wait's time is up, goes to a person",
    () =>
      Effect.gen(function* () {
        const { fake, flow, handle } = yield* parkedFix();

        // The review the fix answers is dismissed while CI runs: no decisive
        // review is left, so nothing else takes the pull request up.
        fake.submitted.splice(0);

        const [held] = yield* parkedItems(fake, flow);

        expect(held.held).toBe(Review.fixMovedOnWhy);
        expect(fake.phases()[`pr-${PULL}`]).toBe("awaiting-fix-ci");

        parkedSince(fake, "awaiting-fix-ci", 0);

        const late = yield* Effect.fromOption(Arr.head(yield* parkedItems(fake, flow))).pipe(
          Effect.orDie,
        );

        expect(late.held).toBeUndefined();
        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(handle, fake, late);

        expect(finished.status).toBe("needs-human");
        expect(fake.phases()[`pr-${PULL}`]).toBe("with-person");
        expect(yield* parkedItems(fake, flow)).toEqual([]);
      }),
    60_000,
  );

  effect(
    "with no session a run left, fixes CI in the fresh session it answered in",
    () =>
      Effect.gen(function* () {
        const fresh = Option.getOrThrow(
          Arr.findFirst(ADDRESS_REVIEW_SCENARIOS, (each) => each.title.includes("a fresh one")),
        );

        const { fake, flow, handle } = yield* parkedFix(fresh.setup);
        fake.merge.ci = { state: "red", failedChecks: ["test"] };
        fake.agent.during.push(() => {
          fake.merge.ci = { state: "green" };
        });

        const [again] = yield* parkedItems(fake, flow);
        const finished = yield* runToEnd(handle, fake, again);

        expect(finished.status).toBe("done");

        const sessions = new Set(fake.acts.sessions.map((each) => each.sessionId));

        expect(fake.acts.sessions.length).toBeGreaterThan(1);
        expect(sessions.size).toBe(1);
      }),
    60_000,
  );
});

describe("the review organism's merge waiting for its checks", () => {
  effect(
    "is held while its checks run, saying why",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;
        const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
        fake.people.requested = [];
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        heldSince(
          fake,
          "review",
          `pr-${PULL}`,
          PENDING_PARK,
          yield* Clock.currentTimeMillis,
          Option.some("data-quail"),
          "merge-pending",
        );

        const [held] = yield* parkedItems(fake, flow);

        expect(held.key).toBe(`pr-${PULL}`);
        expect(held.held).toBe(`waits on CI for #${PULL}`);
      }),
    60_000,
  );

  effect(
    "recorded before parks named their persona, with no persona's approval on the head, is held saying it waited on its checks",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;
        const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
        fake.people.requested = [];
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        heldSince(
          fake,
          "review",
          `pr-${PULL}`,
          PENDING_PARK,
          yield* Clock.currentTimeMillis,
          Option.none(),
          "merge-pending",
        );

        const [held] = yield* parkedItems(fake, flow);

        expect(held.held).toBe(Review.parkedByNoOneWhy("merge-pending"));
      }),
    60_000,
  );

  // A park waits for nothing in the run: past its two hours, the run that
  // takes it up hands the pull request to a person, merging nothing.
  effect(
    "past two hours, goes to a person and merges nothing",
    () =>
      Effect.gen(function* () {
        const flow = (yield* organism("review")).default;
        const fake = reviewAsked("approve", [DEFAULT_LABELS.ship]);
        fake.people.requested = [];
        fake.merge.ci = { state: "pending", waitingOn: ["test"] };
        heldSince(
          fake,
          "review",
          `pr-${PULL}`,
          PENDING_PARK,
          0,
          Option.some("data-quail"),
          "merge-pending",
        );

        const late = yield* Effect.fromOption(Arr.head(yield* parkedItems(fake, flow))).pipe(
          Effect.orDie,
        );

        expect(Option.map(Resume.takenUp(late), (park) => park.expired)).toEqual(Option.some(true));

        const finished = yield* runToEnd(flowHandle(repo, "review", flow), fake, late);

        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("Its checks were still running two hours after");
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.phases()[`pr-${PULL}`]).toBe("with-person");
      }),
    60_000,
  );
});
