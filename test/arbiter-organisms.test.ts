// The arbiter (#909): the re-review and address-review organisms, compiled,
// settle a dead end of the review loop before a person is asked. Each ruling
// runs over the SDK's fakes: approve, revise and person, and the limit
// arbiterRounds sets, past which the next dead end is a person's.

import { DEFAULT_LABELS, Phases } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import {
  ADDRESS_REVIEW_WORK_ITEM,
  type FlowInput,
  observe,
  RE_REVIEW_WORK_ITEM,
} from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import { organism } from "./organisms.ts";
import { type ArbiterFake, type Fake, HEAD, PULL, repoFake } from "./sdk-fakes.ts";

const ISSUE = 3;
const P = Phases.PHASES.pullRequest;

type Earlier = {
  readonly round: number;
  readonly arbiter?: boolean;
  readonly rulings?: number;
  readonly data?: { readonly [key: string]: string };
};

// A pull request this persona reviewed, and is asked to review again.
const askedAgain = (verdict: "approve" | "request-changes", earlier: Earlier = { round: 1 }) => {
  const { arbiter = false, data = {}, round, rulings = 0 } = earlier;
  const fake = repoFake(verdict);
  fake.people.me = "data-quail";
  fake.people.requested = ["data-quail"];
  fake.setLabels(PULL, []);

  fake.recordPhase(`pr-${PULL}`, P.reviewAskedAgain, {
    data: {
      review: {
        sha: HEAD,
        round,
        verdict: "request-changes",
        reviewer: "data-quail",
        sessionId: "earlier-session",
        adapter: "claude",
        arbiter,
        rulings,
      },
      ...data,
    },
  });

  return fake;
};

const reReview = (setup: () => Fake, settings: FlowInput = {}) =>
  Effect.gen(function* () {
    const flow = (yield* organism("re-review")).default;

    return yield* observe(flow, "re-review", setup, RE_REVIEW_WORK_ITEM, void 0, settings);
  });

const addressReview = (setup: () => Fake, settings: FlowInput = {}) =>
  Effect.gen(function* () {
    const flow = (yield* organism("address-review")).default;

    return yield* observe(
      flow,
      "address-review",
      setup,
      ADDRESS_REVIEW_WORK_ITEM,
      void 0,
      settings,
    );
  });

// Review 1 ran, asked for changes, and the author fixed it: a re-review whose
// check still finds a blocking finding open.
const stillOpen =
  (arbiter: Partial<ArbiterFake>, earlier: Earlier = { round: 1 }) =>
  () => {
    const fake = askedAgain("request-changes", earlier);
    fake.rechecked.findings = [
      { finding: "Mention the change", remediated: false, blocking: true },
    ];
    Object.assign(fake.arbiter, arbiter);

    return fake;
  };

// Re-reviewed twice already, with reviewRounds 1: the cap.
const capped =
  (arbiter: Partial<ArbiterFake>, earlier: Earlier = { round: 3 }) =>
  () => {
    const fake = askedAgain("approve", earlier);
    Object.assign(fake.arbiter, arbiter);

    return fake;
  };

describe("the re-review organism, at the end of reviewRounds", () => {
  effect(
    "approves what the arbiter approves, files the findings worth doing as auto:eligible issues, and lands it",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(
          capped({
            ruling: "approve",
            followUps: [{ title: "Tidy the helper", body: "It is long." }],
          }),
        );

        expect(run.status).toBe("done");
        expect(run.steps).toContain("arbiter-1");
        expect(run.steps).not.toContain("review-4");
        expect(run.pullLabels).not.toContain(DEFAULT_LABELS.needsHuman);
        expect(run.phases[`pr-${PULL}`]).toBe(P.approved);
        expect(run.filed.map(([title]) => title)).toEqual(["Tidy the helper"]);
        expect(run.filed.map(([, body]) => body).join("")).toContain("It is long.");
        expect(run.labels.flatMap(([, each]) => each)).toContain(DEFAULT_LABELS.eligible);
        expect(run.comments.join("\n")).toContain("Tidy the helper");
        expect(run.prompts[0]?.[0]).toContain("reviewRounds is 1");
      }),
    60_000,
  );

  effect(
    "asks the author for the changes the arbiter lists, which is the next round's findings",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(capped({ ruling: "revise", changes: ["Rename the helper"] }));

        expect(run.status).toBe("done");
        expect(run.steps).toContain("arbiter-1");
        expect(run.pullLabels).not.toContain(DEFAULT_LABELS.needsHuman);
        expect(run.phases[`pr-${PULL}`]).toBe(P.changesAsked);
        expect(run.merges).toEqual([]);
        expect(run.filed).toEqual([]);
      }),
    60_000,
  );

  effect(
    "hands it to a person, with the arbiter's reasons, when it can't decide",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(capped({ ruling: "person", summary: "Needs a product call." }));

        expect(run.status).toBe("needs-human");
        expect(run.pullLabels).toContain(DEFAULT_LABELS.needsHuman);
        expect(run.comments.join("\n")).toContain("Needs a product call.");
        expect(run.phases[`pr-${PULL}`]).toBe(P.withPerson);
        expect(run.merges).toEqual([]);
      }),
    60_000,
  );

  effect(
    "is a person's, with no agent asked, once the arbiter has ruled arbiterRounds times",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(capped({}, { round: 3, rulings: 1 }));

        expect(run.status).toBe("needs-human");
        expect(run.steps).not.toContain("arbiter-1");
        expect(run.steps).not.toContain("arbiter-2");
        expect(run.agentSteps).toEqual([]);
        expect(run.comments.join("\n")).toContain("The arbiter has already ruled on it 1 time");
      }),
    60_000,
  );

  effect(
    "is a person's when arbiterRounds allows no ruling",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(capped({}), { arbiterRounds: 0 });

        expect(run.status).toBe("needs-human");
        expect(run.agentSteps).toEqual([]);
      }),
    60_000,
  );
});

describe("the re-review organism, when a round of fixes didn't settle the review", () => {
  effect(
    "has the arbiter rule on the review that still asks for changes",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(stillOpen({ ruling: "approve" }));

        expect(run.status).toBe("done");
        expect(run.steps).toContain("review-2");
        expect(run.steps).toContain("arbiter-1");
        expect(run.phases[`pr-${PULL}`]).toBe(P.approved);
        expect(run.pullLabels).not.toContain(DEFAULT_LABELS.needsHuman);
        expect(run.prompts.at(-1)?.[0]).toContain("still requests changes");
      }),
    60_000,
  );

  effect(
    "goes to a person once the arbiter has ruled arbiterRounds times",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(stillOpen({}, { round: 1, rulings: 1 }));

        expect(run.status).toBe("needs-human");
        expect(run.steps).toContain("review-2");
        expect(run.steps).not.toContain("arbiter-2");
      }),
    60_000,
  );

  effect(
    "checks only the arbiter's list when asked again after it, however many re-reviews it has had",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(() => {
          const fake = askedAgain("approve", { round: 4, arbiter: true, rulings: 1 });
          fake.rechecked.findings = [
            { finding: "Rename the helper", remediated: true, blocking: true },
          ];

          return fake;
        });

        expect(run.status).toBe("done");
        expect(run.steps).toContain("review-5");
        expect(run.steps).not.toContain("arbiter-2");
        expect(run.prompts[0]?.[0]).toContain("arbiter");
        expect(run.prompts[0]?.[0]).toContain("Check only that list");
      }),
    60_000,
  );

  effect(
    "goes to a person when the arbiter's list isn't made, since the arbiter has ruled",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(() => {
          const fake = askedAgain("request-changes", { round: 4, arbiter: true, rulings: 1 });
          fake.rechecked.findings = [
            { finding: "Rename the helper", remediated: false, blocking: true },
          ];

          return fake;
        });

        expect(run.status).toBe("needs-human");
        expect(run.steps).toContain("review-5");
        expect(run.steps).not.toContain("arbiter-2");
      }),
    60_000,
  );
});

describe("the re-review organism, asked to rule on the author's dispute", () => {
  const disputed = () => askedAgain("request-changes", { round: 1, data: { arbiter: "dispute" } });

  effect(
    "rules on the dispute without reviewing the code again",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(() => {
          const fake = disputed();
          Object.assign(fake.arbiter, { ruling: "revise", changes: ["Keep the old name"] });

          return fake;
        });

        expect(run.status).toBe("done");
        expect(run.steps).toContain("arbiter-1");
        expect(run.steps).not.toContain("review-2");
        expect(run.phases[`pr-${PULL}`]).toBe(P.changesAsked);
        expect(run.prompts[0]?.[0]).toContain("disputed");
      }),
    60_000,
  );

  effect(
    "approves a pull request whose dispute the arbiter upholds, and lands it",
    () =>
      Effect.gen(function* () {
        const run = yield* reReview(() => {
          const fake = disputed();
          fake.arbiter.ruling = "approve";

          return fake;
        });

        expect(run.status).toBe("done");
        expect(run.phases[`pr-${PULL}`]).toBe(P.approved);
        expect(run.steps).not.toContain("review-2");
      }),
    60_000,
  );
});

// Review 1 asks for changes; the author weighs it.
const changesAsked =
  (consider: "address" | "decline", earlier: Partial<Earlier> = {}) =>
  () => {
    const { arbiter = false, round = 1, rulings = 0 } = earlier;
    const fake = repoFake(["approve"]);
    fake.author.consider = consider;
    fake.submitted.push({ author: "data-quail", state: "CHANGES_REQUESTED", commitSha: HEAD });

    fake.recordReview(
      {
        sha: HEAD,
        round,
        verdict: "request-changes",
        reviewer: "data-quail",
        sessionId: "review-session",
        adapter: "codex",
        arbiter,
        rulings,
      },
      P.changesAsked,
    );

    fake.handedOff({
      sessionId: "implement-session",
      adapter: "claude",
      issue: ISSUE,
      branch: `auto/issue-${ISSUE}`,
    });

    fake.git.pushes = 1;

    return fake;
  };

describe("the address-review organism, when the author disputes the review", () => {
  effect(
    "asks the reviewer to rule as the arbiter, pushing nothing and asking no person",
    () =>
      Effect.gen(function* () {
        const run = yield* addressReview(changesAsked("decline"));

        expect(run.status).toBe("done");
        expect(run.summary).toBe(
          `#${PULL}: disputed review 1; asked data-quail to rule as the arbiter`,
        );
        expect(run.steps).toContain("ask-arbiter-1");
        expect(run.steps).not.toContain("ask-again-1");
        expect(run.comments).toContainEqual("Not addressing review 1:\n\nThe review is right.");
        expect(run.pullLabels).not.toContain(DEFAULT_LABELS.needsHuman);
        expect(run.phases[`pr-${PULL}`]).toBe(P.reviewAskedAgain);
        expect(run.pushes).toBe(1);
      }),
    60_000,
  );

  effect(
    "is a person's once the arbiter has ruled arbiterRounds times",
    () =>
      Effect.gen(function* () {
        const run = yield* addressReview(changesAsked("decline", { rulings: 1 }));

        expect(run.status).toBe("needs-human");
        expect(run.steps).not.toContain("ask-arbiter-1");
        expect(run.pullLabels).toContain(DEFAULT_LABELS.needsHuman);
        expect(run.comments.join("\n")).toContain("The arbiter has already ruled on it 1 time");
      }),
    60_000,
  );

  effect(
    "is a person's, as before, when arbiterRounds is 0",
    () =>
      Effect.gen(function* () {
        const run = yield* addressReview(changesAsked("decline"), { arbiterRounds: 0 });

        expect(run.status).toBe("needs-human");
        expect(run.steps).not.toContain("ask-arbiter-1");
      }),
    60_000,
  );
});

describe("the address-review organism, when the review is the arbiter's list", () => {
  effect(
    "makes the changes without weighing them, so the author can't dispute them",
    () =>
      Effect.gen(function* () {
        // The author would decline, if asked.
        const run = yield* addressReview(
          changesAsked("decline", { round: 3, arbiter: true, rulings: 1 }),
        );

        expect(run.status).toBe("done");
        expect(run.steps).toContain("ask-again-3");
        expect(run.steps).not.toContain("ask-arbiter-3");
        expect(run.pullLabels).not.toContain(DEFAULT_LABELS.needsHuman);
        expect(run.comments.join("\n")).not.toContain("Not addressing review");
        expect(run.pushes).toBe(2);
      }),
    60_000,
  );
});
