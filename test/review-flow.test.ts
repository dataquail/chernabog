// The review and re-review flows end to end through the engine, on an
// in-memory GitHub: who they pick up, the reviews they post, and where each
// ending leaves the pull request.

import { DEFAULT_LABELS, type Flow, Phases, reviewMarker } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import addressReview from "./compiled-organisms/address-review.ts";
import reReview from "./compiled-organisms/re-review.ts";
import review from "./compiled-organisms/review.ts";
import { inRepo } from "./compose-scenarios.ts";
import { effect } from "./effect-test.ts";
import {
  type Fake,
  flowTriggered,
  HEAD,
  item,
  makeFake,
  PULL,
  repo,
  runToEnd,
  stackOn,
  summaryOf,
  type Verdict,
} from "./sdk-fakes.ts";

const reviewing = flowHandle(repo, "review", review);

// These tests are of the dead ends that go to a person, so the arbiter that
// settles them first (#909, test/arbiter-organisms.test.ts) is off.
const withoutArbiter = inRepo({ arbiterRounds: 0 });
const reReviewing = flowHandle(withoutArbiter, "re-review", reReview);
const addressing = flowHandle(withoutArbiter, "address-review", addressReview);
const work = item(`pr-${PULL}`, { pullRequest: PULL, headRef: "auto/issue-3", agentWritten: true });

// A pull request that asks data-quail, the persona these runs act as, for a
// review; its reviews answer `verdicts` in turn.
const asked = (verdicts: ReadonlyArray<Verdict>, labels: ReadonlyArray<string> = []) => {
  const fake = makeFake(verdicts);
  fake.people.me = "data-quail";
  fake.people.requested = ["data-quail"];
  fake.setLabels(PULL, [...labels]);

  return fake;
};

// The review flows as a repo on git flow runs them: work targets develop.
const onDevelop = {
  ...repo,
  personas: [{ ...repo.personas[0], shared: { base: "develop" } }] as const,
};

const askAgain = (fake: Fake) => {
  fake.people.requested = ["data-quail"];
};

const keys = (fake: Fake, flow: Flow) =>
  Effect.map(flowTriggered(fake, flow), (items) => items.map((found) => found.key));

// The keys of the items a run may start, leaving out those held, with why.
const startable = (fake: Fake, flow: Flow) =>
  Effect.map(flowTriggered(fake, flow), (items) =>
    items
      .filter((found) => Option.isNone(Option.fromUndefinedOr(found.held)))
      .map((found) => found.key),
  );

describe("review", () => {
  effect(
    "picks up a pull request whose review is requested of this persona, until it has reviewed it",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"]);
        expect(yield* keys(fake, review)).toEqual([`pr-${PULL}`]);
        expect(yield* keys(fake, reReview)).toEqual([]);

        fake.people.me = "zach";
        expect(yield* keys(fake, review)).toEqual([]);
      }),
  );

  effect(
    "posts a real approval, and leaves a pull request off the automated path for a person to merge",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"]);
        const finished = yield* runToEnd(reviewing, fake, work);
        expect(finished.status).toBe("done");
        expect(summaryOf(finished)).toBe(`#${PULL} approved; a person merges`);
        expect(fake.submitted).toEqual([
          { author: "data-quail", state: "APPROVED", commitSha: HEAD },
        ]);
        expect(fake.merge.requests).toEqual([]);
        expect(fake.people.requested).toEqual([]);
      }),
  );

  effect("merges an approved auto:ship pull request, when that is safe", () =>
    Effect.gen(function* () {
      const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
      const finished = yield* runToEnd(reviewing, fake, work);
      expect(summaryOf(finished)).toBe(`#${PULL} merged (squash) as \`merged9\``);
      expect(fake.merge.requests).toEqual([{ method: "squash", sha: HEAD }]);
    }),
  );

  effect("hands an approved auto:ship pull request it may not merge to a person", () =>
    Effect.gen(function* () {
      const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
      fake.merge.ci = { state: "red", failedChecks: ["test"] };
      const finished = yield* runToEnd(reviewing, fake, work);
      expect(finished.status).toBe("needs-human");
      expect(summaryOf(finished)).toContain("not merged: checks failed: test");
      expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
      expect(fake.merge.requests).toEqual([]);
    }),
  );

  effect(
    "leaves an approved auto:ship pull request that conflicts with its base to resolve-conflicts",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
        fake.merge.refusal = Option.some("Pull Request is not mergeable");
        fake.merge.state = "dirty";
        const finished = yield* runToEnd(reviewing, fake, work);
        expect(finished.status).toBe("done");
        expect(summaryOf(finished)).toBe(
          `#${PULL} approved, but it conflicts with its base; resolve-conflicts takes it`,
        );
        expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
      }),
  );

  effect(
    "hands an approved auto:ship pull request GitHub refuses to merge for any other reason to a person",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
        fake.merge.refusal = Option.some("Required status check is expected");
        fake.merge.state = "blocked";
        const finished = yield* runToEnd(reviewing, fake, work);
        expect(finished.status).toBe("needs-human");
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
      }),
  );

  effect(
    "reviews a layer of a stack against the layer below, and leaves it approved to merge later",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
        stackOn(fake, "auto/issue-2");
        const finished = yield* runToEnd(reviewing, fake, work);
        expect(fake.requests[0]?.prompt).toContain("git diff origin/auto/issue-2...HEAD");
        expect(summaryOf(finished)).toContain(
          `#${PULL} approved; stacked on auto/issue-2 (#2); it merges after the layer below`,
        );
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
      }),
  );

  effect(
    "never merges a layer into the layer below that merged, while its branch stays and nothing retargets it",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
        stackOn(fake, "auto/issue-2", "merged");
        const finished = yield* runToEnd(reviewing, fake, work);
        expect(summaryOf(finished)).toContain(
          `#${PULL} approved; stacked on auto/issue-2, and the layer below (#2) merged; it waits to be retargeted onto main`,
        );
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
      }),
  );

  effect("merges an approved pull request into a base no open pull request comes from", () =>
    Effect.gen(function* () {
      const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
      fake.stack.base = "develop";
      const finished = yield* runToEnd(reviewing, fake, work);
      expect(summaryOf(finished)).toBe(`#${PULL} merged (squash) as \`merged9\``);
      expect(fake.merge.requests).toEqual([{ method: "squash", sha: HEAD }]);
    }),
  );

  effect(
    "merges into the flow's base, even while a pull request from it is open, as develop's promotion is",
    () =>
      Effect.gen(function* () {
        const fake = asked(["approve"], [DEFAULT_LABELS.ship]);
        stackOn(fake, "develop");
        const finished = yield* runToEnd(flowHandle(onDevelop, "review", review), fake, work);
        expect(summaryOf(finished)).toBe(`#${PULL} merged (squash) as \`merged9\``);

        // Without the setting, develop's open pull request makes it a layer.
        const other = asked(["approve"], [DEFAULT_LABELS.ship]);
        stackOn(other, "develop");
        const refused = yield* runToEnd(reviewing, other, work);
        expect(summaryOf(refused)).toContain("approved; stacked on develop (#2)");
      }),
  );

  effect("requests changes as a real review, for the author to answer", () =>
    Effect.gen(function* () {
      const fake = asked(["request-changes"]);
      const finished = yield* runToEnd(reviewing, fake, work);
      expect(summaryOf(finished)).toBe(`#${PULL}: review 1 requested changes`);
      expect(fake.submitted.map((submitted) => submitted.state)).toEqual(["CHANGES_REQUESTED"]);
      // The changes-asked record's projection, which nothing reads: the
      // author's address-review reads the review itself.
      expect(fake.labelsOf(PULL)).toEqual([DEFAULT_LABELS.changesRequested]);
    }),
  );
});

describe("re-review", () => {
  // Reviewed once with changes requested, then asked again after a push.
  const reviewedOnce = (verdicts: ReadonlyArray<Verdict>, labels: ReadonlyArray<string> = []) =>
    Effect.gen(function* () {
      const fake = asked(["request-changes", ...verdicts], labels);
      yield* runToEnd(reviewing, fake, work);
      fake.git.head = "fix20000000";
      askAgain(fake);

      return fake;
    });

  effect(
    "picks up a pull request this persona reviewed and is asked about again, unless a person has it",
    () =>
      Effect.gen(function* () {
        const fake = yield* reviewedOnce(["approve"]);
        // The review recorded changes asked; asking again moves the record on, and keys the work.
        expect(yield* keys(fake, reReview)).toEqual([`pr-${PULL}-review-asked-again-v2`]);
        expect(yield* keys(fake, review)).toEqual([]);

        // With a person by its record (ADR 21, decision 1), the label its projection.
        fake.recordPhase(`pr-${PULL}`, "with-person");
        fake.setLabels(PULL, [DEFAULT_LABELS.needsHuman]);
        expect(yield* keys(fake, reReview)).toEqual([]);
      }),
  );

  effect(
    "resumes its own review session, and an approval of an auto:ship pull request merges it",
    () =>
      Effect.gen(function* () {
        const fake = yield* reviewedOnce(["approve"], [DEFAULT_LABELS.ship]);

        const finished = yield* runToEnd(
          reReviewing,
          fake,
          item(`pr-${PULL}-review-2`, {
            pullRequest: PULL,
            headRef: "auto/issue-3",
            agentWritten: true,
          }),
        );

        expect(summaryOf(finished)).toBe(`#${PULL} merged (squash) as \`merged9\``);

        const [first, again] = fake.requests;
        expect(again.sessionId).toBe(first.sessionId);
        // The agent knows each call's step, which a rehearsal's stand-ins are keyed by.
        expect(fake.steps).toEqual([Option.some("review-1"), Option.some("review-2")]);
        expect(Option.isSome(again.resumePrompt)).toBe(true);
        expect(fake.submitted.map((submitted) => submitted.state)).toEqual([
          "CHANGES_REQUESTED",
          "APPROVED",
        ]);
        expect(fake.merge.requests).toEqual([{ method: "squash", sha: "fix20000000" }]);
        expect(
          fake.comments.some((comment) =>
            comment.body.includes("Review 1's findings, re-reviewed."),
          ),
        ).toBe(true);
      }),
  );

  // The review comment is for people: deleting it changes nothing a re-review resumes (#564).
  effect("resumes the review its record names, when its review comment is deleted", () =>
    Effect.gen(function* () {
      const fake = yield* reviewedOnce(["approve"], [DEFAULT_LABELS.ship]);
      fake.comments.splice(0);

      const finished = yield* runToEnd(
        reReviewing,
        fake,
        item(`pr-${PULL}-review-2`, {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          agentWritten: true,
        }),
      );

      expect(summaryOf(finished)).toBe(`#${PULL} merged (squash) as \`merged9\``);
      const [first, again] = fake.requests;
      expect(again.sessionId).toBe(first.sessionId);
      expect(Option.isSome(again.resumePrompt)).toBe(true);
    }),
  );

  effect(
    "never merges an approved layer of a stack into the layer below, and leaves it approved",
    () =>
      Effect.gen(function* () {
        const fake = yield* reviewedOnce(["approve"], [DEFAULT_LABELS.ship]);
        stackOn(fake, "auto/issue-2");

        const finished = yield* runToEnd(
          reReviewing,
          fake,
          item(`pr-${PULL}-review-2`, {
            pullRequest: PULL,
            headRef: "auto/issue-3",
            agentWritten: true,
          }),
        );

        expect(summaryOf(finished)).toContain(
          `#${PULL} approved; stacked on auto/issue-2 (#2); it merges after the layer below`,
        );
        expect(fake.merge.requests).toEqual([]);
        expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
      }),
  );

  // Approved on the re-review, with GitHub refusing the merge: `state` is the pull request's mergeable_state.
  const refusedAfterApproval = (state: string) =>
    Effect.gen(function* () {
      const fake = yield* reviewedOnce(["approve"], [DEFAULT_LABELS.ship]);
      fake.merge.refusal = Option.some("Pull Request is not mergeable");
      fake.merge.state = state;

      const finished = yield* runToEnd(
        reReviewing,
        fake,
        item(`pr-${PULL}-review-2`, {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          agentWritten: true,
        }),
      );

      return { fake, finished };
    });

  effect("leaves an approval it can't merge for a conflict to resolve-conflicts", () =>
    Effect.gen(function* () {
      const { fake, finished } = yield* refusedAfterApproval("dirty");
      expect(finished.status).toBe("done");
      expect(summaryOf(finished)).toBe(
        `#${PULL} approved, but it conflicts with its base; resolve-conflicts takes it`,
      );
      expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
    }),
  );

  effect("hands an approval GitHub refuses to merge for any other reason to a person", () =>
    Effect.gen(function* () {
      const { fake, finished } = yield* refusedAfterApproval("blocked");
      expect(finished.status).toBe("needs-human");
      expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
    }),
  );

  effect("requests changes again and hands the pull request to a person", () =>
    Effect.gen(function* () {
      const fake = yield* reviewedOnce(["request-changes"], [DEFAULT_LABELS.ship]);
      fake.rechecked.findings = [
        { finding: "Mention the change", remediated: false, blocking: true },
      ];

      const finished = yield* runToEnd(
        reReviewing,
        fake,
        item(`pr-${PULL}-review-2`, {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          agentWritten: true,
        }),
      );

      expect(finished.status).toBe("needs-human");
      expect(summaryOf(finished)).toContain("review 2 still requests changes");
      expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
      expect(fake.merge.requests).toEqual([]);
    }),
  );

  // A point the approval made was left open, and the reviewer asked for it
  // anyway once a merge of the base brought it back.
  effect("approves and merges when only a point that didn't block is open", () =>
    Effect.gen(function* () {
      const fake = yield* reviewedOnce(["request-changes"], [DEFAULT_LABELS.ship]);
      fake.rechecked.findings = [
        { finding: "Fix the description", remediated: false, blocking: false },
      ];

      const finished = yield* runToEnd(
        reReviewing,
        fake,
        item(`pr-${PULL}-review-2`, {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          agentWritten: true,
        }),
      );

      expect(finished.status).toBe("done");
      expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
      expect(fake.merge.requests).toHaveLength(1);
      expect(
        fake.comments.some((comment) =>
          comment.body.includes("- Fix the description (doesn't block the merge)"),
        ),
      ).toBe(true);
    }),
  );

  effect("stops past reviewRounds, without another review", () =>
    Effect.gen(function* () {
      const fake = asked(["approve"]);
      fake.recordReview(
        {
          sha: HEAD,
          round: 2,
          verdict: "request-changes",
          reviewer: "data-quail",
          sessionId: "earlier-session",
          adapter: "claude",
        },
        "review-asked-again",
      );

      const finished = yield* runToEnd(
        reReviewing,
        fake,
        item(`pr-${PULL}-review-3`, {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          agentWritten: true,
        }),
      );

      expect(finished.status).toBe("needs-human");
      expect(summaryOf(finished)).toContain("after 1 re-review, and reviewRounds is 1");
      expect(fake.requests).toEqual([]);
      expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
    }),
  );

  effect("reads reviewRounds from its own settings, over config.yaml's limits", () =>
    Effect.gen(function* () {
      const fake = asked(["approve"]);
      fake.recordReview(
        {
          sha: HEAD,
          round: 1,
          verdict: "request-changes",
          reviewer: "data-quail",
          sessionId: "earlier-session",
          adapter: "claude",
        },
        "review-asked-again",
      );

      // The team allows no re-review of a pull request for re-review alone.
      const [own] = repo.personas;

      const strict = flowHandle(
        {
          ...repo,
          personas: [
            {
              ...own,
              flows: { "re-review": { settings: { reviewRounds: 0, arbiterRounds: 0 } } },
            },
          ],
        },
        "re-review",
        reReview,
      );

      const finished = yield* runToEnd(
        strict,
        fake,
        item(`pr-${PULL}-review-2`, {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          agentWritten: true,
        }),
      );

      expect(finished.status).toBe("needs-human");
      expect(summaryOf(finished)).toContain("after 0 re-reviews, and reviewRounds is 0");
      expect(fake.requests).toEqual([]);
    }),
  );
});

describe("address-review", () => {
  // A pull request this persona, the author, wrote, whose latest review, by data-quail, asks for changes on its head.
  const changesAsked = (consider: "address" | "decline" = "address", round = 1) => {
    const fake = makeFake(["approve"]);
    fake.author.consider = consider;
    fake.submitted.push({ author: "data-quail", state: "CHANGES_REQUESTED", commitSha: HEAD });
    // As review.round recorded it.
    fake.recordReview({
      sha: HEAD,
      round,
      verdict: "request-changes",
      reviewer: "data-quail",
      sessionId: "review-session",
      adapter: "codex",
    });

    return fake;
  };

  const addressWork = item(`pr-${PULL}-changes-1`, {
    pullRequest: PULL,
    headRef: "auto/issue-3",
    agentWritten: true,
    reviewer: "data-quail",
    reviewedSha: HEAD,
  });

  effect(
    "picks up its own pull request with changes asked on the head, until it's pushed, approved or a person has it",
    () =>
      Effect.gen(function* () {
        const fake = changesAsked();
        const pullItem = Phases.pullRequestItem(PULL);

        // Keyed by its changes-asked record.
        expect(yield* keys(fake, addressReview)).toEqual([`${pullItem}-changes-asked-v1`]);
        expect(fake.phases()).toEqual({ [pullItem]: "changes-asked" });

        fake.people.me = "zach";
        expect(yield* startable(fake, addressReview)).toEqual([]);
        fake.people.me = "chernabog-bot";

        fake.git.head = "fix20000000";
        expect(yield* startable(fake, addressReview)).toEqual([]);
        fake.git.head = HEAD;

        // With a person by its record (ADR 21, decision 1), the label its projection.
        fake.recordPhase(pullItem, "with-person");
        fake.setLabels(PULL, [DEFAULT_LABELS.needsHuman]);
        expect(yield* startable(fake, addressReview)).toEqual([]);
        fake.recordPhase(pullItem, "changes-asked");
        fake.setLabels(PULL, []);

        fake.submitted.push({ author: "data-quail", state: "APPROVED", commitSha: HEAD });
        expect(yield* startable(fake, addressReview)).toEqual([]);
      }),
  );

  effect("records the pull request's base in its work", () =>
    Effect.gen(function* () {
      const fake = changesAsked();
      fake.stack.base = "auto/issue-2";
      const items = yield* flowTriggered(fake, addressReview);
      expect(items.map((found) => found.data)).toEqual([
        {
          pullRequest: PULL,
          headRef: "auto/issue-3",
          baseRef: "auto/issue-2",
          agentWritten: true,
          reviewer: "data-quail",
          reviewedSha: HEAD,
        },
      ]);
    }),
  );

  // The implement run's session, in the issue's record, and its push.
  const implemented = (fake: Fake) => {
    fake.handedOff({
      adapter: "claude",
      sessionId: "implement-session",
      issue: 3,
      branch: "auto/issue-3",
    });
    fake.git.pushes = 1;
  };

  effect(
    "on a layer of a stack, checks only the layer's own commits and files, so the layers below don't count",
    () =>
      Effect.gen(function* () {
        const fake = changesAsked();
        implemented(fake);
        fake.stack.base = "auto/issue-2";
        fake.stack.below = [".github/workflows/ci.yml"];

        const finished = yield* runToEnd(
          addressing,
          fake,
          item(`pr-${PULL}-changes-1`, {
            pullRequest: PULL,
            headRef: "auto/issue-3",
            baseRef: "auto/issue-2",
            agentWritten: true,
            reviewer: "data-quail",
            reviewedSha: HEAD,
          }),
        );

        expect(finished.status).toBe("done");
        expect(fake.git.pushes).toBe(2);
        expect(fake.based.checkedAgainst).toEqual(["auto/issue-2", "auto/issue-2"]);
      }),
  );

  effect("checks work saved without a base against the repo's base branch", () =>
    Effect.gen(function* () {
      const fake = changesAsked();
      implemented(fake);
      const finished = yield* runToEnd(addressing, fake, addressWork);
      expect(finished.status).toBe("done");
      expect(fake.based.checkedAgainst).toEqual(["main", "main"]);
    }),
  );

  effect(
    "agrees: fixes in the implementing session, pushes with green CI, and asks the reviewer again",
    () =>
      Effect.gen(function* () {
        const fake = changesAsked();
        fake.handedOff({
          adapter: "claude",
          sessionId: "implement-session",
          issue: 3,
          branch: "auto/issue-3",
        });
        // The fix moves the head; the fake's first push is the implement run's.
        fake.git.pushes = 1;
        const finished = yield* runToEnd(addressing, fake, addressWork);
        expect(finished.status).toBe("done");
        expect(summaryOf(finished)).toBe(
          `#${PULL}: addressed review 1; asked data-quail to review again`,
        );
        expect(fake.requests.map((request) => request.sessionId)).toEqual([
          "implement-session",
          "implement-session",
        ]);
        expect(fake.requests[0]?.prompt).toContain("Review 1 of pull request #7 asks for changes");
        expect(fake.git.pushes).toBe(2);
        expect(fake.people.requested).toEqual(["data-quail"]);
        expect(fake.labelsOf(PULL)).not.toContain(DEFAULT_LABELS.needsHuman);
      }),
  );

  // The review comment is for people: editing or deleting it changes nothing
  // about which review address-review answers (#564).
  const answersRound2 = (edit: (fake: Fake) => void) =>
    Effect.gen(function* () {
      const fake = changesAsked("address", 2);
      fake.comment(
        `Changes requested by codex at \`${HEAD.slice(0, 7)}\`. ${reviewMarker.write({
          sha: HEAD,
          round: 2,
          verdict: "request-changes",
          reviewer: "data-quail",
        })}`,
      );
      implemented(fake);
      edit(fake);
      const finished = yield* runToEnd(addressing, fake, addressWork);
      expect(finished.status).toBe("done");
      expect(summaryOf(finished)).toBe(
        `#${PULL}: addressed review 2; asked data-quail to review again`,
      );
    });

  effect("answers the review its record names, when the review comment names another sha", () =>
    answersRound2((fake) => {
      const edited = fake.comments.map((comment) => ({
        ...comment,
        body: comment.body.replace(`"sha":"${HEAD}"`, '"sha":"other5678ab"'),
      }));

      fake.comments.splice(0, fake.comments.length, ...edited);
    }),
  );

  effect("answers the review its record names, when the review comment is deleted", () =>
    answersRound2((fake) => {
      fake.comments.splice(0, 1);
    }),
  );

  effect(
    "hands a fix that leaves edits uncommitted to a person, without pushing or asking again",
    () =>
      Effect.gen(function* () {
        const fake = changesAsked();
        implemented(fake);
        // The author commits one change and leaves another in the worktree.
        fake.git.uncommitted = [" M src/b.ts", "?? src/c.ts"];
        const finished = yield* runToEnd(addressing, fake, addressWork);
        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain(
          "the author agent left changes it didn't commit in answer to review 1: `src/b.ts`, `src/c.ts`",
        );
        expect(fake.git.pushes).toBe(1);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.people.requested).toEqual([]);
      }),
  );

  effect(
    "hands a fix that touches humanOnlyPaths to a person, on a pull request nobody worked on",
    () =>
      Effect.gen(function* () {
        const fake = changesAsked();
        fake.handedOff({
          adapter: "claude",
          sessionId: "implement-session",
          issue: 3,
          branch: "auto/issue-3",
        });
        fake.git.pushes = 1;
        fake.merge.files = ["src/a.ts", ".github/workflows/ci.yml"];
        const finished = yield* runToEnd(addressing, fake, addressWork);
        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain(
          "the change touches paths a person must handle: `.github/workflows/ci.yml`",
        );
        expect(fake.git.pushes).toBe(1);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.people.requested).toEqual([]);
      }),
  );

  effect(
    "disagrees: replies with its reasons and hands the pull request to a person, without pushing or asking again",
    () =>
      Effect.gen(function* () {
        const fake = changesAsked("decline");
        const finished = yield* runToEnd(addressing, fake, addressWork);
        expect(finished.status).toBe("needs-human");
        expect(summaryOf(finished)).toContain("the author disputes review 1");
        expect(
          fake.comments.some((comment) => comment.body.startsWith("Not addressing review 1:")),
        ).toBe(true);
        expect(fake.labelsOf(PULL)).toContain(DEFAULT_LABELS.needsHuman);
        expect(fake.git.pushes).toBe(0);
        expect(fake.people.requested).toEqual([]);
      }),
  );
});
