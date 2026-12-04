// The land recipe (#794): the reviewer App never merges what it approves, so
// the author lands an auto:ship pull request the App approved on its head. A
// person reviewer's approval stays their review run's to merge.

import { PullRequest } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import landRecipe from "../packages/recipes/flows/land.ts";
import reviewRecipe from "../packages/recipes/flows/review.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { effect } from "./effect-test.ts";
import {
  type Fake,
  HEAD,
  item,
  makeFake,
  PULL,
  repoAs,
  runToEnd,
  settings,
  summaryOf,
  triggered,
} from "./sdk-fakes.ts";

const APP = "chernabog-review[bot]";
const AUTHOR = "chernabog-author[bot]";

const withApp = {
  apps: {
    author: { id: 5714322, slug: "chernabog-author", login: AUTHOR },
    reviewer: { id: 5714350, slug: "chernabog-review", login: APP },
  },
  reviewers: ["app:reviewer"],
};

const repo = repoAs({ ...settings, ...withApp });
const land = flowHandle(repo, "land", landRecipe);
const review = flowHandle(repo, "review", reviewRecipe);

// The author App's auto:ship pull request, approved on its head by `reviewer`.
const approvedBy = (reviewer: string, sha: string = HEAD) => {
  const fake = makeFake("approve", withApp);
  fake.people.me = AUTHOR;
  fake.authored.author = AUTHOR;
  fake.setLabels(PULL, ["auto:ship"]);
  fake.recordPhase(`pr-${PULL}`, "approved", {
    data: {
      review: {
        sha,
        round: 1,
        verdict: "approve",
        reviewer,
        sessionId: "s-1",
        adapter: "claude",
      },
    },
  });

  return fake;
};

const found = (fake: Fake) =>
  Effect.map(triggered(fake, PullRequest.approvedToLand), (items) => items.map((each) => each.key));

describe("what the author lands", () => {
  effect("its own auto:ship pull request the reviewer App approved on its head", () =>
    Effect.gen(function* () {
      expect(yield* found(approvedBy(APP))).toEqual([`land-pr-${PULL}`]);
    }),
  );

  effect("not one a person approved, whose review run merges it", () =>
    Effect.gen(function* () {
      expect(yield* found(approvedBy("data-quail"))).toEqual([]);
    }),
  );

  effect("not an approval of an earlier head, nor one off the automated path", () =>
    Effect.gen(function* () {
      expect(yield* found(approvedBy(APP, "older00000"))).toEqual([]);

      const unshipped = approvedBy(APP);
      unshipped.setLabels(PULL, []);
      expect(yield* found(unshipped)).toEqual([]);
    }),
  );

  effect("not another persona's pull request", () =>
    Effect.gen(function* () {
      const fake = approvedBy(APP);
      fake.authored.author = "alice";

      expect(yield* found(fake)).toEqual([]);
    }),
  );
});

describe("landing", () => {
  effect("merges the App's approval, as the author", () =>
    Effect.gen(function* () {
      const fake = approvedBy(APP);

      const finished = yield* runToEnd(
        land,
        fake,
        item(`land-pr-${PULL}`, {
          pullRequest: PULL,
          headRef: `auto/issue-1`,
          agentWritten: true,
        }),
      );

      expect(finished.status).toBe("done");
      expect(fake.acts.merges.map((merge) => [merge.by, merge.pullRequest])).toEqual([
        [AUTHOR, PULL],
      ]);
    }),
  );

  effect("the App's own review run approves an auto:ship pull request without merging it", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", withApp);
      fake.people.me = APP;
      fake.authored.author = AUTHOR;
      fake.setLabels(PULL, ["auto:ship"]);
      fake.recordPhase(`pr-${PULL}`, "review-asked");

      const finished = yield* runToEnd(
        review,
        fake,
        item(`pr-${PULL}`, {
          pullRequest: PULL,
          headRef: "auto/issue-1",
          agentWritten: true,
        }),
      );

      expect(summaryOf(finished)).toBe(`#${PULL} approved; a person merges`);
      expect(fake.acts.merges).toEqual([]);
      // What the author's land flow then finds.
      fake.people.me = AUTHOR;
      expect(yield* found(fake)).toEqual([`land-pr-${PULL}`]);
    }),
  );
});
