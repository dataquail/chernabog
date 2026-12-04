// The reviewer App's first review (#792): a pull request can't ask an App to
// review it, so the App finds its work by CI and its label, and reports each
// review as its `chernabog review` check beside the real review it posts.

import { Ci, defineFlow, PullRequest, reportAs, Review, StepFailed } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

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
  type Verdict,
} from "./sdk-fakes.ts";

const APP = "chernabog-review[bot]";
const LABEL = "chernabog:review";

// The team's reviewer App, the pool's only reviewer.
const withApp = {
  apps: { reviewer: { id: 5714350, slug: "chernabog-review", login: APP } },
  reviewers: ["app:reviewer"],
};

const flow = defineFlow({
  trigger: Review.requestedFirst.pipe(reportAs("trigger")),
  workflow: () =>
    Review.round(PULL, 1).pipe(
      Effect.map((review) => review.verdict),
      Effect.catchTags({
        NotFound: (gone) => Effect.fail(new StepFailed({ step: "review", message: gone.message })),
        PullRequestClosed: (closed) =>
          Effect.fail(new StepFailed({ step: "review", message: closed.message })),
      }),
    ),
});

const handle = flowHandle(repoAs({ ...settings, ...withApp }), "demo", flow);

// The fake, acting as the reviewer App, on a pull request the author handed
// off for review with green CI.
const asApp = (verdicts: Verdict | ReadonlyArray<Verdict> = "approve") => {
  const fake = makeFake(verdicts, withApp);
  fake.people.me = APP;
  fake.recordPhase(`pr-${PULL}`, "review-asked");

  return fake;
};

const found = (fake: Fake) =>
  Effect.map(triggered(fake, Review.requestedFirst), (items) => items.map((each) => each.key));

// The App's check on the head, as status and conclusion.
const checkOf = (fake: Fake) =>
  fake.checkRuns.map((run) => ({
    name: run.name,
    headSha: run.headSha,
    status: run.status,
    conclusion: Option.getOrElse(run.conclusion, () => "none"),
    app: Option.getOrElse(run.app, () => "none"),
  }));

describe("what asks the reviewer App for a review", () => {
  effect("green CI with no check of the App's on the head", () =>
    Effect.gen(function* () {
      const fake = asApp();

      expect(yield* found(fake)).toEqual([`pr-${PULL}`]);

      fake.merge.ci = { state: "pending", waitingOn: ["test"] };
      expect(yield* found(fake)).toEqual([]);
    }),
  );

  effect("not a head the App has reviewed, until a person adds the review label", () =>
    Effect.gen(function* () {
      const fake = asApp();
      expect((yield* runToEnd(handle, fake, item(`pr-${PULL}`))).status).toBe("done");

      expect(yield* found(fake)).toEqual([]);

      fake.setLabels(PULL, [LABEL]);
      fake.recordPhase(`pr-${PULL}`, "review-asked");
      expect(yield* found(fake)).toEqual([`pr-${PULL}`]);
    }),
  );

  effect("the review label, whatever CI says, on a pull request no run handed off", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", withApp);
      fake.people.me = APP;
      fake.merge.ci = { state: "red", failedChecks: ["test"] };

      expect(yield* found(fake)).toEqual([]);

      fake.setLabels(PULL, [LABEL]);
      expect(yield* found(fake)).toEqual([`pr-${PULL}`]);
    }),
  );

  effect("never the App's own pull request, nor one a person took over", () =>
    Effect.gen(function* () {
      const own = asApp();
      own.authored.author = APP;
      expect(yield* found(own)).toEqual([]);

      const taken = asApp();
      taken.recordPhase(`pr-${PULL}`, "with-person");
      taken.setLabels(PULL, [LABEL]);
      expect(yield* found(taken)).toEqual([]);
    }),
  );

  effect("never a person's review request: the App reviews by its check alone", () =>
    Effect.gen(function* () {
      const fake = asApp();
      fake.merge.ci = { state: "pending", waitingOn: ["test"] };
      fake.people.requested = [APP];

      expect(yield* found(fake)).toEqual([]);
    }),
  );
});

describe("the reviewer App's check", () => {
  for (const [verdict, conclusion, phase] of [
    ["approve", "success", "approved"],
    ["request-changes", "action_required", "changes-asked"],
  ] as const) {
    effect(
      `is in progress while it reviews, then says ${conclusion}, as its record says ${phase}`,
      () =>
        Effect.gen(function* () {
          const fake = asApp(verdict);
          const atReview: Array<ReturnType<typeof checkOf>> = [];
          fake.reviewing.hooks.push(Effect.sync(() => atReview.push(checkOf(fake))));

          expect((yield* runToEnd(handle, fake, item(`pr-${PULL}`))).status).toBe("done");

          expect(atReview).toEqual([
            [
              {
                name: Ci.REVIEW_CHECK,
                headSha: HEAD,
                status: "in_progress",
                conclusion: "none",
                app: "chernabog-review",
              },
            ],
          ]);
          expect(checkOf(fake)).toEqual([
            {
              name: "chernabog review",
              headSha: HEAD,
              status: "completed",
              conclusion,
              app: "chernabog-review",
            },
          ]);
          expect(fake.records().get(`pr-${PULL}`)).toMatchObject({ phase });
          // The real review is posted too, for people.
          expect(fake.submitted.map((review) => review.author)).toEqual([APP]);
        }),
    );
  }

  effect("starts a review asked by the label, and takes the label off", () =>
    Effect.gen(function* () {
      const fake = asApp("request-changes");
      fake.setLabels(PULL, [LABEL]);

      expect((yield* runToEnd(handle, fake, item(`pr-${PULL}`))).status).toBe("done");

      expect(fake.labelsOf(PULL)).not.toContain(LABEL);
    }),
  );

  effect(
    "is one check on the head however often the head is reviewed, saying the last verdict",
    () =>
      Effect.gen(function* () {
        const fake = asApp(["request-changes", "approve"]);

        expect((yield* runToEnd(handle, fake, item(`pr-${PULL}`))).status).toBe("done");
        fake.setLabels(PULL, [LABEL]);
        fake.recordPhase(`pr-${PULL}`, "review-asked");
        expect((yield* runToEnd(handle, fake, item(`pr-${PULL}-again`))).status).toBe("done");

        expect(checkOf(fake).map((check) => [check.status, check.conclusion])).toEqual([
          ["completed", "success"],
        ]);
        expect(fake.records().get(`pr-${PULL}`)).toMatchObject({ phase: "approved" });
      }),
  );

  effect("isn't made by a person reviewing: the check is the App's alone", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      fake.people.me = "data-quail";

      expect((yield* runToEnd(handle, fake, item(`pr-${PULL}`))).status).toBe("done");

      expect(fake.checkRuns).toEqual([]);
    }),
  );
});

// Whether the run would merge the pull request it approved.
const ships = flowHandle(
  repoAs({ ...settings, ...withApp }),
  "demo",
  defineFlow({
    trigger: Effect.succeed([]),
    workflow: () =>
      Effect.map(PullRequest.shipping(PULL), (yes) => `ships: ${yes}`).pipe(
        Effect.catchTag("NotFound", (gone) =>
          Effect.fail(new StepFailed({ step: "ships", message: gone.message })),
        ),
      ),
  }),
);

effect("the reviewer App never merges what it approves, auto:ship or not: the author does", () =>
  Effect.gen(function* () {
    const app = asApp();
    app.setLabels(PULL, ["auto:ship"]);
    expect(summaryOf(yield* runToEnd(ships, app, item("ship")))).toBe("ships: false");

    const person = makeFake("approve", withApp);
    person.people.me = "data-quail";
    person.setLabels(PULL, ["auto:ship"]);
    expect(summaryOf(yield* runToEnd(ships, person, item("ship")))).toBe("ships: true");
  }),
);

describe("CI's verdict", () => {
  effect("never counts the reviewer App's check, required or not", () =>
    Effect.sync(() => {
      const facts = {
        headSha: HEAD,
        required: ["test", "chernabog review"],
        caveat: Option.none(),
        checks: [
          {
            name: "test",
            kind: "check-run" as const,
            state: "passed" as const,
            required: true,
            url: "",
          },
          {
            name: "chernabog review",
            kind: "check-run" as const,
            state: "failed" as const,
            required: true,
            url: "",
            app: "chernabog-review",
          },
        ],
      };

      expect(Ci.verdict(facts, Ci.DEFAULT_POLICY)).toEqual({ state: "green" });
      expect(
        Ci.verdict(
          {
            ...facts,
            checks: [{ ...facts.checks[1], state: "pending" as const }, facts.checks[0]],
          },
          { gates: "every", optionalFailures: "hold" },
        ),
      ).toEqual({ state: "green" });
    }),
  );
});
