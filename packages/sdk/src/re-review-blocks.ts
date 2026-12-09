// The re-review's blocks: finding this persona's own earlier review, capping
// the re-reviews, re-checking the earlier findings in the reviewer's own
// session, and handing the pull request to a person with a reason.

import { reportAs } from "@chernabog/core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Arbiter from "./arbiter.ts";
import { Approved, defineAtom, defineSource, type PullRequestNumber } from "./block.ts";
import * as Events from "./events.ts";
import { PHASES } from "./phases.ts";
import * as PullRequest from "./pull-request.ts";
import * as Review from "./review.ts";
import * as Routing from "./routing.ts";
import * as Settings from "./settings.ts";

// An earlier review this persona can resume: one with the session it ran in.
export type Resumable = Review.ReviewResult & { readonly sessionId: string };

const resumable = (review: Review.ReviewResult): Option.Option<Resumable> =>
  Option.map(Option.fromUndefinedOr(review.sessionId), (sessionId) => ({ ...review, sessionId }));

const reReviews = (count: number) => {
  if (count === 1) {
    return "1 re-review";
  }

  return `${count} re-reviews`;
};

const nonBlocking = (finding: Review.Finding) => {
  if (finding.blocking === false) {
    return " (doesn't block the merge)";
  }

  return "";
};

const listed = (findings: ReadonlyArray<Review.Finding>, remediated: boolean) =>
  findings.flatMap((finding) =>
    Option.toArray(
      Option.liftPredicate(
        `- ${finding.finding}${nonBlocking(finding)}`,
        () => finding.remediated === remediated,
      ),
    ),
  );

// The re-reviews `review` has had and the limit, apart from the arbiter's:
// its ruling is a binding list the re-review checks, which no reviewRounds
// cap may skip, so a review that is the arbiter's is never past the limit.
const roundsOf = (review: Resumable) =>
  Effect.gen(function* () {
    const { rounds } = yield* Settings.reviewers;
    const had = (review.round ?? 1) - 1;

    if (review.arbiter === true) {
      return { reReviews: Math.min(had, rounds - 1), limit: rounds };
    }

    return { reReviews: had, limit: rounds };
  });

const exhaustedReason = (count: { readonly reReviews: number; readonly limit: number }) =>
  Option.liftPredicate(
    `asked to review again after ${reReviews(count.reReviews)}, and reviewRounds is ${count.limit}, so a person decides. Review ${count.reReviews + 1}'s findings are in its review above.`,
    () => count.reReviews >= count.limit,
  );

// The comment that says which of review `round`'s findings are remediated.
const reReviewed = (round: number, findings: ReadonlyArray<Review.Finding>) =>
  [
    `Review ${round}'s findings, re-reviewed.`,
    "",
    "Remediated:",
    ...listed(findings, true),
    "",
    "Still open:",
    ...listed(findings, false),
  ].join("\n");

export const reReviewBlocks = {
  "review.latestOwn": defineAtom({
    name: "review.latestOwn",
    about:
      "Finds this persona's latest review of the pull request, from the marker on it, to resume. It comes to none when there is no review of its own with a session to resume, such as one posted before markers named their reviewer: review afresh with review.round then.",
    inputKinds: { pr: "PullRequestNumber" },
    outputKinds: { review: "Option<the earlier review, with its session>" },
    outcomeKinds: {
      found:
        "the earlier review, with its round and the session to resume: for review.roundsLeft and review.recheck",
      none: "nothing",
    },
    inputs: { pr: "required" },
    run: (input: { readonly pr: PullRequestNumber }) =>
      Review.latestOwnReview(input.pr).pipe(
        Effect.map((earlier) => ({ review: Option.flatMap(earlier, resumable) })),
      ),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      found: (latest: { readonly review: Option.Option<Resumable> }) => latest.review,
      none: (latest: { readonly review: Option.Option<Resumable> }) =>
        Option.liftPredicate({}, () => Option.isNone(latest.review)),
    },
    mustRoute: ["found", "none"],
    exhaustive: true,
    contributes: {},
  }),

  "review.roundsLeft": defineAtom({
    name: "review.roundsLeft",
    about:
      "Counts the re-reviews the pull request has had against reviewRounds (1 by default, set in config.yaml). It comes to exhausted when none are left, with the reason to hand the pull request to a person by, without reviewing again.",
    inputKinds: { review: "the earlier review, from review.latestOwn's found" },
    outputKinds: { reReviews: "how many re-reviews it has had", limit: "reviewRounds" },
    outcomeKinds: {
      exhausted: "a reason, for pr.handToPerson: how many re-reviews it had, and the limit",
    },
    before: ["review.recheck"],
    inputs: { review: "required" },
    run: (input: { readonly review: Resumable }) => roundsOf(input.review),
    raises: [],
    outcomes: { exhausted: exhaustedReason },
    mustRoute: ["exhausted"],
    stepNames: [],
    contributes: { settings: Settings.Reviewers.fields },
  }),

  "review.recheck": defineAtom({
    name: "review.recheck",
    about:
      "Resumes the reviewer's session of the earlier review with the change since, posts the next review, and comments which of the earlier review's findings are remediated and which are still open. A finding that doesn't block the merge never requests changes.",
    inputKinds: {
      pr: "PullRequestNumber",
      review: "the earlier review, from review.latestOwn's found",
    },
    outputKinds: {
      verdict: "approve or request-changes",
      round: "the new review's round",
    },
    outcomeKinds: {
      approve: "an object: with as: verdict, verdict.approved is the Approved proof for pr.land",
      changes:
        "an object: with as: open, open.reason says the review still requests changes, for pr.handToPerson",
    },
    inputs: { pr: "required", review: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly review: Resumable }) =>
      Effect.gen(function* () {
        const rechecked = yield* Review.recheck(input.pr, input.review);
        yield* Review.doneReviewing(input.pr);
        yield* PullRequest.comment(
          input.pr,
          reReviewed(input.review.round ?? 1, rechecked.findings),
        );

        return { verdict: rechecked.verdict, round: rechecked.round ?? 2 };
      }),
    raises: ["NeedsHuman", "NotFound", "PullRequestClosed", "Skip", "StepFailed"],
    outcomes: {
      approve: (review: { readonly verdict: string }) =>
        Option.liftPredicate({ approved: new Approved({}) }, () => review.verdict === "approve"),
      changes: (review: { readonly verdict: string; readonly round: number }) =>
        Option.liftPredicate(
          { reason: `review ${review.round} still requests changes after a round of fixes` },
          () => review.verdict !== "approve",
        ),
    },
    mustRoute: ["approve", "changes"],
    exhaustive: true,
    records: [
      { item: "pull-request", phase: PHASES.pullRequest.changesAsked, on: "changes" },
      { item: "pull-request", phase: PHASES.pullRequest.approved, on: "approve" },
    ],
    contributes: { settings: { ...Settings.Reviewers.fields, ...Settings.Rules.fields } },
  }),

  "review.roundsRemain": defineAtom({
    name: "review.roundsRemain",
    about:
      "Counts the re-reviews the pull request has had against reviewRounds, as review.roundsLeft does, and routes both ways: exhausted, with the reason a dead end is settled by, or left, to review again. The arbiter's own ruling never counts, so a re-review checks its list. Use it where the exhausted way goes to review.arbitrate.",
    inputKinds: { review: "the earlier review, from review.latestOwn's found" },
    outputKinds: { reReviews: "how many re-reviews it has had", limit: "reviewRounds" },
    outcomeKinds: {
      exhausted: "a reason: how many re-reviews it had, and the limit",
      left: "a re-review is left",
    },
    before: ["review.recheck"],
    inputs: { review: "required" },
    run: (input: { readonly review: Resumable }) => roundsOf(input.review),
    raises: [],
    outcomes: {
      exhausted: exhaustedReason,
      left: (count: { readonly reReviews: number; readonly limit: number }) =>
        Option.liftPredicate({}, () => count.reReviews < count.limit),
    },
    mustRoute: ["exhausted", "left"],
    exhaustive: true,
    stepNames: [],
    contributes: { settings: Settings.Reviewers.fields },
  }),

  "review.arbiterAsked": defineAtom({
    name: "review.arbiterAsked",
    about:
      "Says whether the author disputed the earlier review and asked the reviewer to rule as its arbiter (review.askArbiter), which its record says. It comes to asked then, to review.arbitrate, with no new review of the code, and to unasked otherwise.",
    inputKinds: { review: "the earlier review, from review.latestOwn's found" },
    outputKinds: { disputed: "whether the author disputed the review" },
    outcomeKinds: {
      asked: "the author disputed the review: the arbiter rules",
      unasked: "no dispute: the re-review checks the code",
    },
    before: ["review.recheck"],
    inputs: { review: "required" },
    run: (input: { readonly review: Resumable }) =>
      Effect.succeed({ disputed: input.review.disputed === true }),
    raises: [],
    outcomes: {
      asked: (found: { readonly disputed: boolean }) =>
        Option.liftPredicate({}, () => found.disputed),
      unasked: (found: { readonly disputed: boolean }) =>
        Option.liftPredicate({}, () => !found.disputed),
    },
    mustRoute: ["asked", "unasked"],
    exhaustive: true,
    stepNames: [],
    contributes: {},
  }),

  "review.arbitrate": defineAtom({
    name: "review.arbitrate",
    either: ["why"],
    about:
      "Settles a dead end of the review loop before a person is asked: a fresh agent session, with none of the reviewer's or author's context, as this reviewer persona, reads the diff, the issue, every review and every reply or dispute, and rules. It approves (the findings left aren't worth another round: it approves the pull request and files each still worth doing as an auto:eligible follow-up issue), revises (it requests changes with a short, binding list, which address-review makes without disputing and the re-review checks alone), or leaves it to a person (it can't decide, and says why). After arbiterRounds rulings (1 by default, 0 for none) it is a person's without asking an agent. Its prompt is .chernabog/prompts/arbiter.md, or the SDK's own.",
    inputKinds: {
      pr: "PullRequestNumber",
      review: "the earlier review, from review.latestOwn's found, whose record counts the rulings",
      why: "why this is a dead end, as text the arbiter and a person read",
    },
    outputKinds: {
      ruling: "approve, revise or person",
      text: "its reasons, its list of changes or why a person decides",
    },
    outcomeKinds: {
      approve:
        "an object: with as: ruling, ruling.approved is the Approved proof for pr.landing, and the pull request goes on to merge as any approved one does",
      revise:
        "an object: with as: ruling, ruling.summary is the list of changes the arbiter made binding, which address-review takes up; end the run done",
      person:
        "an object: with as: ruling, ruling.reason is why a person decides, for pr.handToPerson; follow it with end: needs-human",
    },
    inputs: { pr: "required", review: "required", why: "required" },
    run: (input: {
      readonly pr: PullRequestNumber;
      readonly review: Resumable;
      readonly why: string;
    }) => Arbiter.arbitrate(input.pr, input.review, input.why),
    raises: ["NeedsHuman", "NotFound", "PullRequestClosed", "Skip", "StepFailed"],
    outcomes: {
      approve: (ruled: Arbiter.ArbiterRuling) =>
        Option.liftPredicate(
          { approved: new Approved({}), summary: ruled.text },
          () => ruled.ruling === "approve",
        ),
      revise: (ruled: Arbiter.ArbiterRuling) =>
        Option.liftPredicate(
          { summary: `the arbiter ruled changes, now the author's: ${ruled.text}` },
          () => ruled.ruling === "revise",
        ),
      person: (ruled: Arbiter.ArbiterRuling) =>
        Option.liftPredicate({ reason: ruled.text }, () => ruled.ruling === "person"),
    },
    mustRoute: ["approve", "revise", "person"],
    exhaustive: true,
    records: [
      { item: "pull-request", phase: PHASES.pullRequest.changesAsked, on: "revise" },
      { item: "pull-request", phase: PHASES.pullRequest.approved, on: "approve" },
    ],
    contributes: { settings: { ...Settings.Arbiter.fields, ...Settings.Rules.fields } },
  }),

  "pr.handToPerson": defineAtom({
    name: "pr.handToPerson",
    either: ["reason"],
    about:
      "Records the pull request with-person, which projects auto:needs-human (the repo's needs-human label), and comments why a person must take it over. Use it when the run couldn't do its part: a cap, a rule or a dispute stopped it, and the run ends needs-human. Its output is the reason to end with: follow it with end: needs-human. A way that ends so owes no hand-off, so it can follow pr.open in place of issue.handOff to give every pull request to a person. When the person is only asked to do the next ordinary thing, such as merge an approved pull request, use pr.readyForPerson, and end done.",
    inputKinds: {
      pr: "PullRequestNumber",
      reason: "why, as text a person reads on the pull request",
    },
    outputKinds: "the reason, for `end: needs-human`",
    outcomeKinds: {},
    inputs: { pr: "required", reason: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly reason: string }) =>
      PullRequest.handToPerson(input.pr, input.reason).pipe(
        Effect.catchTag("NeedsHuman", (told) => Effect.succeed(told.reason)),
      ),
    raises: ["Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "pr.readyForPerson": defineAtom({
    name: "pr.readyForPerson",
    fixed: ["message"],
    about:
      "Gives the pull request to a person as the run's success: labels it auto:ready-for-person (or the label the flow's settings name, labels.readyForPerson) and comments message, which says what they do next. Use it when the person is only asked to do the next ordinary thing, such as merge an approved pull request, and follow it with end: done. It hands off the pull request pr.open opens, in place of issue.handOff, and merges nothing. When a person must take over because the run couldn't do its part, use pr.handToPerson and end: needs-human.",
    inputKinds: {
      pr: "PullRequestNumber",
      message: "text a person reads on the pull request: what they do next, such as merge it",
    },
    outputKinds: "a summary, for `end`'s summary",
    outcomeKinds: {},
    closes: ["hand-off"],
    inputs: { pr: "required", message: "required" },
    run: (input: { readonly pr: PullRequestNumber; readonly message: string }) =>
      PullRequest.readyForPerson(input.pr, input.message),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    records: [{ item: "pull-request", phase: PHASES.pullRequest.readyForPerson }],
    contributes: { namedLabels: [Settings.readyForPersonLabel] },
  }),
};

export const reReviewSources = {
  // Pull requests whose record says a review is asked again of this persona,
  // one item per request, unless a person has them (their record is
  // with-person): asking again during a dispute doesn't restart the loop.
  // Each item's key carries the record it reads, so each request is a run of
  // its own. A request that finds the record at changes asked or approved,
  // such as a person asking after a fix of their own, or handed back from
  // review-asked-again or changes-asked, moves it on first
  // (Review.requestedAgain).
  "review.requestedAgain": defineSource(
    "review.requestedAgain",
    "pull-request",
    () => ({
      trigger: Review.requestedAgain.pipe(reportAs("trigger")),
      contributes: {
        settings: Routing.Settings.fields,
        doctor: [Review.reviewerCheck],
        ownWork: true,
      },
    }),
    {
      reads: [{ item: "pull-request", phases: [PHASES.pullRequest.reviewAskedAgain] }],
      reconciles: [
        {
          item: "pull-request",
          from: [
            PHASES.pullRequest.reviewAsked,
            PHASES.pullRequest.changesAsked,
            PHASES.pullRequest.approved,
            PHASES.pullRequest.draft,
            PHASES.pullRequest.readyForPerson,
            // Handed back from review-asked-again or changes-asked.
            PHASES.pullRequest.handedBack,
          ],
          to: PHASES.pullRequest.reviewAskedAgain,
        },
      ],
      events: [Events.reviewRequestedAgain],
    },
  ),
};
