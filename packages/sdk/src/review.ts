// The building blocks of the `review`, `re-review` and `address-review`
// recipes, which work through GitHub's own review requests: a pull request asks one reviewer
// from the team's pool once its CI is green (Implement.handOff), `review` runs
// as a persona whose review is requested on a pull request it hasn't reviewed,
// and `re-review` as one asked again, resuming its own review session. On the
// automated path (auto:ship), the approving reviewer merges, when that's safe.
// `address-review` is the author's side: it answers a review that asks for
// changes in the session that wrote the code, and asks the reviewer again.

import {
  activity,
  adapterFor,
  Agent,
  type AppIdentity,
  type DoctorCheck,
  Git,
  GitHub,
  type Json,
  Machine,
  NeedsHuman,
  type PhaseRecord,
  type PullRequest,
  Repo,
  ReviewerSeat,
  type ReviewEvent,
  type ReviewNote,
  type RoleOptions,
  Run,
  SessionMarker,
  StepFailed,
  type SubmittedReview,
  type WorkItem,
  Worktree,
} from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as Ci from "./ci.ts";
import { RECHECK } from "./default-prompts.ts";
import { type CiWait, heldOnCi, sessionIdFor } from "./implement.ts";
import type { Observed } from "./ledger-check.ts";
import * as Phases from "./phases.ts";
import { renderPrompt, renderPromptOr } from "./prompt.ts";
import * as PullRequestSteps from "./pull-request.ts";
import * as Resume from "./resume.ts";
import * as Routing from "./routing.ts";
import * as Settings from "./settings.ts";
import * as StatusLabels from "./status-labels.ts";
import { pullRequestValidity } from "./still-valid.ts";

export {
  type ReviewMarker,
  reviewMarker,
  type SessionMarker,
  sessionMarker,
} from "@chernabog/core";

// Agent-written pull requests come from claim branches.
export const isAgentBranch = (branch: string) => branch.startsWith("auto/");

export const ReviewItem = Schema.Struct({
  pullRequest: Schema.Finite,
  headRef: Schema.String,
  agentWritten: Schema.Boolean,
});

export type ReviewItem = typeof ReviewItem.Type;

const itemData =
  <A>(schema: Schema.Codec<A, Json>) =>
  (item: WorkItem) =>
    Schema.decodeEffect(schema)(item.data).pipe(
      Effect.mapError(
        (issue) => new StepFailed({ step: "work item", message: `${item.key}: ${issue.message}` }),
      ),
    );

export const pullRequestOf = itemData(ReviewItem);

// Any work item on a pull request: review's, re-review's, address-review's,
// resolve-conflicts'.
const OnPullRequest = Schema.Struct({ pullRequest: Schema.Finite });

// Whether the pull request is still there to work on, for a flow's
// stillValid: it is open, and no other run holds its claim. A run whose pull
// request was closed or merged ends as superseded.
export const stillValid = (item: WorkItem) =>
  itemData(OnPullRequest)(item).pipe(
    Effect.flatMap(({ pullRequest }) => pullRequestValidity(pullRequest)),
  );

// A pull request as a work item, keyed by `key`, for a trigger to report.
export const reviewItem = (pull: PullRequest, key: string): WorkItem => ({
  key,
  title: pull.title,
  url: pull.url,
  data: {
    pullRequest: pull.number,
    headRef: pull.headRef,
    agentWritten: isAgentBranch(pull.headRef),
  },
});

// A work item of the pull request, left for others when the flow's routing
// (Routing's settings) says it isn't this persona's, by the pull request's
// assignees and requested reviewers.
export const routed = (pull: PullRequest, item: WorkItem) =>
  Routing.route(item, { assignees: pull.assignees, reviewers: pull.requestedReviewers });

// The pull request a record names (`pr-7`), if it names one.
const pullRequestNamed = (name: string) =>
  Option.map(Option.fromNullOr(/^pr-(\d+)$/.exec(name)), (found) => Number(found[1]));

// Whether a run of another flow owns the pull request, by its claim ref; the standalone flows leave it alone.
export const ownedByARun = (pull: PullRequest) =>
  PullRequestSteps.owner(pull.number).pipe(Effect.map(Option.isSome));

const sameLogin = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

// The login this persona reviews as, from its seat in the reviewer pool. A
// flow that uses it, or any block that reviews, requires ReviewerSeat.
export const reviewerLogin = ReviewerSeat.use((seat) => seat.login);

// The team's reviewer App this persona is (app:<role> in reviewers:), by its
// login: none for a person, or an App not in the pool. A pull request can't
// ask an App for a review, so the App reviews through its check (#477).
export const reviewerApp = Effect.gen(function* () {
  const me = yield* reviewerLogin;
  const { apps } = yield* Settings.reviewers;

  return Arr.findFirst(apps, (app) => sameLogin(app.login, me));
});

// The reviewer App's own check on a commit, newest first.
const ownChecks = (app: AppIdentity, sha: string) =>
  GitHub.use((github) => github.checkRuns(sha, { name: Ci.REVIEW_CHECK })).pipe(
    Effect.map((runs) => runs.filter((run) => Option.contains(run.app, app.slug))),
  );

// Whether a pull request asks the reviewer App for a review: one a person
// labelled with the review label, or one whose CI is green with no check of
// the App's on its head. Never one the App opened. One a person has is left
// to them by its record (askedOf), as a review request's is.
const asksApp = (pull: PullRequest, app: AppIdentity) =>
  Effect.gen(function* () {
    if (sameLogin(pull.author, app.login)) {
      return false;
    }

    if (pull.labels.includes(yield* Settings.reviewLabel)) {
      return true;
    }

    if ((yield* ownChecks(app, pull.headSha)).length > 0) {
      return false;
    }

    return (yield* Ci.pullRequestState(pull.number)).state === "green";
  });

// Whether a pull request asks this persona for a review: by GitHub's review
// request, or, for the reviewer App, by its label or its CI.
const asksFor = (pull: PullRequest, me: string, app: Option.Option<AppIdentity>) =>
  Option.match(app, {
    onNone: () => Effect.succeed(pull.requestedReviewers.some((login) => sameLogin(login, me))),
    onSome: (own) => asksApp(pull, own),
  });

// An open pull request that asks this persona for a review, and its record,
// none for one with no phase recorded, such as one a person opened.
export type ReviewRequest = {
  readonly pull: PullRequest;
  readonly record: Option.Option<PhaseRecord>;
  // Whether a person asked the reviewer App with its label, which asks for a
  // review from scratch whatever the record says (#527).
  readonly labelled?: boolean;
};

// Open pull requests that ask this persona for a review, each with its
// record: by GitHub's review request, or, for the reviewer App, which can't
// be asked, by its label or its CI (asksApp). One a run of another flow owns
// is left out. It requires the persona's seat in the reviewer pool.
export const reviewRequests = Effect.gen(function* () {
  const github = yield* GitHub;
  const me = yield* reviewerLogin;
  const app = yield* reviewerApp;
  const label = yield* Settings.reviewLabel;
  const all = yield* Phases.records;
  const found: Array<ReviewRequest> = [];

  for (const pull of yield* github.openPullRequests) {
    if (!(yield* asksFor(pull, me, app))) {
      continue;
    }

    if (yield* ownedByARun(pull)) {
      continue;
    }

    found.push({
      pull,
      record: Phases.recordOf(all, Phases.pullRequestItem(pull.number)),
      labelled: Option.isSome(app) && pull.labels.includes(label),
    });
  }

  return found;
});

// What a review request asks of this persona, by the pull request's phase:
// its first review (review's), a review again (re-review's), one whose
// record moves on to review-asked-again first, a record GitHub disagrees
// with, which status shows rather than starting either, or nothing, while a
// person has it or while this persona's own review of the head is posting.
type Asked =
  | { readonly kind: "withPerson" }
  | { readonly kind: "posting" }
  | { readonly kind: "first" }
  | { readonly kind: "again"; readonly record: PhaseRecord }
  | { readonly kind: "reconcile"; readonly record: PhaseRecord }
  | { readonly kind: "disagrees"; readonly reason: string };

const P = Phases.PHASES.pullRequest;

// A pull request is read by its record alone, not by how many times this
// persona reviewed it (ADR 21, decision 3). One with no record is one a
// person opened, which no run handed off: a review asked of it is a first.
// Every open pull request from before phases were recorded has one from
// `chernabog progress backfill`.
const askedOf = (request: ReviewRequest, me: string): Asked =>
  Option.match(request.record, {
    onNone: (): Asked => ({ kind: "first" }),
    onSome: (found): Asked => {
      // With a person (ADR 21, decision 1), by its record, whatever its
      // label says: no review starts until they hand it back.
      if (Phases.isWithPerson(Option.some(found))) {
        return { kind: "withPerson" };
      }

      // The reviewer App's label asks for a full review from scratch, of a
      // head it reviewed already too, whose verdict replaces its check's.
      if (request.labelled === true) {
        return { kind: "first" };
      }

      // Handed back by a person (Phases.reconcileHandedBack), by the phase it
      // went to them from: a review again from review-asked-again, or from
      // changes-asked, as a request of one recorded changes-asked is; a first
      // from any other, or none, as of one with no record.
      if (found.phase === P.handedBack) {
        const again = Option.exists(
          Phases.handedBackFrom(found),
          (left) => left === P.reviewAskedAgain || left === P.changesAsked,
        );

        if (again) {
          return { kind: "reconcile", record: found };
        }

        return { kind: "first" };
      }

      if (found.phase === P.reviewAskedAgain) {
        return { kind: "again", record: found };
      }

      // This persona's own review of the head, recorded and about to be
      // posted (postReview records first, #698): GitHub lists the persona as
      // a requested reviewer until the post lands, which isn't a request to
      // review again. A request on the same head after the post is left
      // alone too; a push moves the head and asks again.
      if (
        Phases.holds(found, [P.changesAsked, P.approved]) &&
        Option.exists(
          Phases.reviewOf(found),
          (kept) => sameLogin(kept.reviewer, me) && kept.sha === request.pull.headSha,
        )
      ) {
        return { kind: "posting" };
      }

      // Waiting on a first review, or a person's turn, then a review asked of
      // this persona: its first, or, when the record says it had reviewed
      // already when it was written, again. An adopted pull request it
      // reviewed before the hand-off is one (Phases.reviewedBefore).
      if (
        Phases.holds(found, [P.reviewAsked, P.draft, P.readyForPerson]) &&
        !Phases.reviewedBefore(found, me)
      ) {
        return { kind: "first" };
      }

      if (
        Phases.holds(found, [P.reviewAsked, P.changesAsked, P.approved, P.draft, P.readyForPerson])
      ) {
        return { kind: "reconcile", record: found };
      }

      // resolve-conflicts parked on CI for its merge, over the review phase
      // it records again once that settles (Conflict.waitForCi).
      if (
        Option.isSome(Phases.roundOf(Phases.PHASES.pullRequest.awaitingConflictCi, found.phase))
      ) {
        return {
          kind: "disagrees",
          reason: "it waits on CI for the merge that resolved its conflicts",
        };
      }

      return {
        kind: "disagrees",
        reason: `its record says ${found.phase}, but GitHub asks ${me} for a review`,
      };
    },
  });

// review.requested's items: open pull requests that ask this persona for its
// first review, routed by their assignees and reviewers, as `pr-7`. One whose
// record GitHub disagrees with is held, with why, for status to show.
export const requestedFirst = Effect.gen(function* () {
  const me = yield* reviewerLogin;
  const items: Array<WorkItem> = [];

  for (const request of yield* reviewRequests) {
    const asked = askedOf(request, me);
    const item = reviewItem(request.pull, `pr-${request.pull.number}`);

    if (asked.kind === "first") {
      items.push(yield* routed(request.pull, item));
    }

    if (asked.kind === "disagrees") {
      items.push({ ...item, held: `#${request.pull.number}: ${asked.reason}` });
    }
  }

  return items;
});

// Who moves a record from what a source reads on GitHub, outside any run.
const observer = (source: string) => `observer:${source}`;

// What this module reconciles outside any source a document uses, for the
// ledger's check (ADR 21, decision 5): address-review's recipe, taking up a
// fix's wait for CI, finds the review it answers is now an approval.
export const OBSERVED: ReadonlyArray<Observed> = [
  {
    by: observer("review.approved"),
    item: "pull-request",
    from: [P.awaitingFixCi],
    to: P.approved,
  },
];

// The key a request to review again runs under: the record it reads, or the
// one reconciling moves it to. None for a request that isn't to review
// again, or whose record another writer moved elsewhere first.
const againKey = (request: ReviewRequest, asked: Asked) => {
  const item = Phases.pullRequestItem(request.pull.number);

  if (asked.kind === "again") {
    return Effect.succeedSome(Phases.keyFor(item, asked.record));
  }

  if (asked.kind !== "reconcile") {
    return Effect.succeedNone;
  }

  return Phases.reconcile(
    item,
    Option.some(asked.record),
    P.reviewAskedAgain,
    observer("review.requestedAgain"),
  ).pipe(
    Effect.map((found) =>
      Option.map(
        Option.filter(found, (record) => record.phase === P.reviewAskedAgain),
        (record) => Phases.keyFor(item, record),
      ),
    ),
  );
};

// review.requestedAgain's items: open pull requests that ask this persona to
// review again, unless a person has them (their record is with-person), routed by their
// assignees and reviewers. Each item's key carries the record it reads,
// `pr-7-review-asked-again-1a2b3c4`, so each request is a run of its own. A
// review asked again of a pull request whose record says changes asked or
// approved, such as a person asking after a fix of their own, moves the record
// to review-asked-again first. One with no record is a first review's
// (review.requested).
export const requestedAgain = Effect.gen(function* () {
  const me = yield* reviewerLogin;
  const items: Array<WorkItem> = [];

  for (const request of yield* reviewRequests) {
    const key = yield* againKey(request, askedOf(request, me));

    for (const found of Option.toArray(key)) {
      items.push(yield* routed(request.pull, reviewItem(request.pull, found)));
    }
  }

  return items;
});

// Whether this machine acts as the login, among the logins it acts as.
const actsAs = (here: ReadonlyArray<string>, login: string) =>
  here.some((own) => sameLogin(own, login));

// Open pull requests that wait on a review from a login no persona on this
// machine acts as, as work items that wait on those logins, for `chernabog
// status` to list: this persona's trigger never finds them, and another
// person's machine may serve them. One that asks this persona too is the
// trigger's own work. None from a binary that doesn't say which logins it
// acts as. It requires the persona's seat in the reviewer pool.
export const waitingElsewhere = Effect.gen(function* () {
  const machine = yield* Effect.serviceOption(Machine);

  if (Option.isNone(machine)) {
    return [];
  }

  const me = yield* reviewerLogin;
  const pulls = yield* (yield* GitHub).openPullRequests;

  return pulls.flatMap((pull): ReadonlyArray<WorkItem> => {
    if (pull.requestedReviewers.some((login) => sameLogin(login, me))) {
      return [];
    }

    const others = pull.requestedReviewers.filter(
      (login) => !actsAs(machine.value.personas, login),
    );

    if (others.length === 0) {
      return [];
    }

    return [
      {
        ...reviewItem(pull, `pr-${pull.number}`),
        waitsOn: { who: others.join(", "), why: "not on this machine" },
      },
    ];
  });
});

// Doctor's check for a flow that reviews the pull requests asked of its
// persona, such as review: a persona that runs it holds a seat in the
// reviewer pool, since no pull request asks one that doesn't. Its presence
// also marks the flow as one that reviews, for the pool check of the flows
// that ask for reviews.
export const reviewerCheck: DoctorCheck = (context) =>
  Effect.gen(function* () {
    const { apps, pool } = yield* Settings.reviewers;
    const seated = [...pool, ...apps.map((app) => app.login)];

    const unseated = Option.filter(
      context.login,
      (login) => context.runs && seated.length > 0 && !actsAs(seated, login),
    );

    return Option.match(unseated, {
      onNone: () => [],
      onSome: (login) => [
        {
          warning: `${login} runs ${context.flow}, but the reviewer pool (${seated.join(", ")}) doesn't list it, so no pull request asks it to review`,
          fix: `add ${login} to reviewers: in .chernabog/config.yaml, or turn ${context.flow} off for ${login}`,
        },
      ],
    });
  });

// Doctor's check for a flow that asks the reviewer pool to review its pull
// requests, such as implement: some reviewer the persona's pull requests may
// ask (the pool, less the persona) is a persona on this machine, and runs a
// flow that reviews here, one with reviewerCheck. A warning, since another
// person's machine may serve that login.
export const poolCheck: DoctorCheck = (context) =>
  Effect.gen(function* () {
    if (!context.runs) {
      return [];
    }

    const { pool } = yield* Settings.reviewers;

    const asked = pool.filter(
      (login) => !Option.exists(context.login, (own) => sameLogin(own, login)),
    );

    if (asked.length === 0) {
      return [];
    }

    const author = Option.getOrElse(context.login, () => "the implicit account");
    const reviewers = asked.join(", ");

    if (!asked.some((login) => actsAs(context.personas, login))) {
      return [
        {
          warning: `pull requests authored as ${author} go to ${reviewers}, which this machine doesn't act as; they wait until another machine reviews them`,
          fix: `run a flow that reviews, such as review, as one of ${reviewers} on this machine (chernabog setup, then chernabog enroll), or make sure another machine does`,
        },
      ];
    }

    const reviewing = context.flows.filter((flow) => flow.doctor.includes(reviewerCheck));

    if (asked.some((login) => reviewing.some((flow) => actsAs(flow.runners, login)))) {
      return [];
    }

    const flows = Option.getOrElse(
      Option.liftPredicate(
        reviewing.map((flow) => flow.name).join(", "),
        (names) => names.length > 0,
      ),
      () => "such as review",
    );

    return [
      {
        warning: `pull requests authored as ${author} go to ${reviewers}, which no persona here reviews as: none of them runs a flow that reviews (${flows}) here`,
        fix: `turn a flow that reviews on for one of ${reviewers} (chernabog enroll --persona <login> --flows ...), or make sure another machine reviews as them`,
      },
    ];
  });

export const Verdict = Schema.Struct({
  verdict: Schema.Literals(["approve", "request-changes"]),
  summary: Schema.String,
  comments: Schema.Array(
    Schema.Struct({ path: Schema.String, line: Schema.Finite, body: Schema.String }),
  ),
});

export type Verdict = typeof Verdict.Type;

export const verdictJsonSchema = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["approve", "request-changes"] },
    summary: {
      type: "string",
      description: "The review: what is right, what must change and why, in Markdown",
    },
    comments: {
      type: "array",
      description: "Comments on lines the pull request changed",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          line: { type: "number" },
          body: { type: "string" },
        },
        required: ["path", "line", "body"],
        additionalProperties: false,
      },
    },
  },
  required: ["verdict", "summary", "comments"],
  additionalProperties: false,
} satisfies Json;

const ReviewComments = Schema.Array(
  Schema.Struct({ path: Schema.String, line: Schema.Finite, body: Schema.String }),
);

// A posted review: its verdict and the head it saw, and, from Review.round and
// Review.recheck, what it said and the session to resume it in. Those are
// optional only so that results saved before they existed still read back.
export const ReviewResult = Schema.Struct({
  verdict: Schema.Literals(["approve", "request-changes"]),
  sha: Schema.String,
  round: Schema.optionalKey(Schema.Finite),
  summary: Schema.optionalKey(Schema.String),
  comments: Schema.optionalKey(ReviewComments),
  sessionId: Schema.optionalKey(Schema.String),
  adapter: Schema.optionalKey(Schema.String),
  // Set on the arbiter's binding list of changes, and how many times it has
  // ruled on the pull request (Phases.Reviewed).
  arbiter: Schema.optionalKey(Schema.Boolean),
  rulings: Schema.optionalKey(Schema.Finite),
  // That the author disputed the review and asked the arbiter to rule, which
  // the record of a review asked again says (Review.askArbiter).
  disputed: Schema.optionalKey(Schema.Boolean),
});

export type ReviewResult = typeof ReviewResult.Type;

// What a re-check found of each earlier finding, and of each new one. A
// blocking finding left open requests changes; a point an approving review
// made never blocks. Absent, from results saved before it existed, it blocks.
export const Finding = Schema.Struct({
  finding: Schema.String,
  remediated: Schema.Boolean,
  blocking: Schema.optionalKey(Schema.Boolean),
});

export type Finding = typeof Finding.Type;

export const RecheckResult = Schema.Struct({
  ...ReviewResult.fields,
  findings: Schema.Array(Finding),
});

export type RecheckResult = typeof RecheckResult.Type;

const RecheckVerdict = Schema.Struct({ ...Verdict.fields, findings: Schema.Array(Finding) });

// A re-check requests changes only for a blocking finding still open,
// whatever verdict the reviewer gave: so a point it let an approval through
// with can't turn into a hand-off when it is asked again. With no findings
// listed there is nothing to settle it by, and the reviewer's verdict stands.
export const settledVerdict = (
  findings: ReadonlyArray<Finding>,
  given: Verdict["verdict"],
): Verdict["verdict"] => {
  if (findings.length === 0) {
    return given;
  }

  if (findings.some((finding) => !finding.remediated && finding.blocking !== false)) {
    return "request-changes";
  }

  return "approve";
};

const earlierVerdict = (verdict: Verdict["verdict"], arbiter: boolean) => {
  if (arbiter) {
    return "ruled as the arbiter of this pull request, whose binding list of changes is the whole of what it asks. Check only that list: say for each change whether it is made, raise no new finding, and request changes only for a change still not made";
  }

  if (verdict === "approve") {
    return "approved it. Its points did not block that approval, so none of them blocks now";
  }

  return "asked for changes";
};

export const recheckJsonSchema = {
  ...verdictJsonSchema,
  properties: {
    ...verdictJsonSchema.properties,
    findings: {
      type: "array",
      description:
        "Each finding of the earlier review, then each new one: whether the new code remediates it, and whether it blocks the merge",
      items: {
        type: "object",
        properties: {
          finding: { type: "string" },
          remediated: { type: "boolean" },
          blocking: { type: "boolean" },
        },
        required: ["finding", "remediated", "blocking"],
        additionalProperties: false,
      },
    },
  },
  required: [...verdictJsonSchema.required, "findings"],
} satisfies Json;

// Cuts out each <!-- … --> and looks again from the start, so a marker nested
// in another can't survive the outer one's removal. An unclosed one hides the
// rest of the body, as it would in the rendered comment.
const withoutMarkers = (body: string): string => {
  const start = body.indexOf("<!--");

  if (start === -1) {
    return body.trim();
  }

  const end = body.indexOf("-->", start + "<!--".length);

  if (end === -1) {
    return body.slice(0, start).trim();
  }

  return withoutMarkers(body.slice(0, start) + body.slice(end + "-->".length));
};

export const describeNote = (note: ReviewNote) =>
  Option.match(note.location, {
    onNone: () => `${note.author}: ${withoutMarkers(note.body)}`,
    onSome: (location) =>
      `${note.author} on ${location.path}:${location.line}: ${withoutMarkers(note.body)}`,
  });

export const headingFor = (verdict: Verdict["verdict"], reviewer: string) => {
  if (verdict === "approve") {
    return `Approved by ${reviewer}`;
  }

  return `Changes requested by ${reviewer}`;
};

// The phase a review leaves its pull request in.
const phaseAfter = (verdict: Verdict["verdict"]): Phases.Phase => {
  if (verdict === "approve") {
    return Phases.PHASES.pullRequest.approved;
  }

  return Phases.PHASES.pullRequest.changesAsked;
};

const eventOf = (verdict: Verdict["verdict"]): ReviewEvent => {
  if (verdict === "approve") {
    return "APPROVE";
  }

  return "REQUEST_CHANGES";
};

// How many times the arbiter has ruled, which a recheck carries on.
export const rulingsKept = (review: { readonly rulings?: number }) =>
  Option.match(Option.fromUndefinedOr(review.rulings), {
    onNone: () => ({}),
    onSome: (rulings) => ({ rulings }),
  });

// What a review keeps of the arbiter, for a result read back from a record:
// the count, and whether the review is the arbiter's own binding list.
export const arbiterKept = (review: { readonly arbiter?: boolean; readonly rulings?: number }) => ({
  ...rulingsKept(review),
  ...Option.match(Option.fromUndefinedOr(review.arbiter), {
    onNone: () => ({}),
    onSome: (arbiter) => ({ arbiter }),
  }),
});

// Posts a review of the head: as a real review, approving or requesting
// changes, and as a plain comment, both for people. The pull request's record
// keeps what the review saw and who gave it in which session (ADR 21,
// decision 7), which the merge gate reads and a re-review resumes by; it is
// written again over a record at the same phase that keeps another review,
// such as a recheck's earlier round. The record is written first (#698): a
// persona's review on GitHub always finds its run's record there, so the
// author's address-review source never takes it for a person's, which no run
// records, and reconciles it as an observer's. A post that then fails for
// good leaves the record with no review behind it, which changesByRecord
// holds; a retry finds this review's record and posts without writing again.
// Until the post lands, GitHub still asks this persona for the review, which
// askedOf reads as its own review posting rather than a request to review
// again; and the status label already shows the verdict the post will carry.
export const postReview = (
  pull: PullRequest,
  review: Phases.Reviewed,
  verdict: Verdict,
  heading: string,
) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const item = Phases.pullRequestItem(pull.number);
    const to = phaseAfter(verdict.verdict);

    const recorded = Option.exists(
      yield* Phases.current(item),
      (found) =>
        found.phase === to &&
        Option.exists(
          Phases.reviewOf(found),
          (kept) => kept.sha === review.sha && kept.round === review.round,
        ),
    );

    yield* Phases.record(item, to, Phases.reviewData(review), { always: !recorded });

    yield* github.review(pull.number, {
      body: `**${heading}** (review ${review.round})\n\n${verdict.summary}`,
      commitSha: pull.headSha,
      comments: verdict.comments,
      event: eventOf(verdict.verdict),
    });
    yield* github.comment(pull.number, `${heading} at \`${pull.headSha.slice(0, 7)}\`.`);
  });

// The reviewer App's check on the pull request's head, opened for a review
// and in progress, with the review label taken off: the App's own on the head
// when there is one, as a retry's or a review asked again by the label, else
// a new one, queued first. None for a persona that isn't the reviewer App.
const openReviewCheck = (pull: PullRequest) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const label = yield* Settings.reviewLabel;
    const app = yield* reviewerApp;

    if (Option.isNone(app)) {
      return Option.none<number>();
    }

    if (pull.labels.includes(label)) {
      yield* github.removeLabel(pull.number, label);
    }

    const id = yield* Option.match(Arr.head(yield* ownChecks(app.value, pull.headSha)), {
      onSome: (run) => Effect.succeed(run.id),
      onNone: () =>
        Effect.map(
          github.createCheckRun({
            name: Ci.REVIEW_CHECK,
            headSha: pull.headSha,
            status: "queued",
          }),
          (run) => run.id,
        ),
    });

    yield* github.updateCheckRun(id, {
      status: "in_progress",
      output: { title: "Reviewing", summary: `Reviewing \`${pull.headSha.slice(0, 7)}\`.` },
    });

    return Option.some(id);
  });

const conclusionOf = (verdict: Verdict["verdict"]) => {
  if (verdict === "approve") {
    return "success";
  }

  return "action_required";
};

// Completes the reviewer App's check with the review's verdict, once the
// review is recorded and posted, so the check never says what the record
// doesn't: success for an approval, action required for changes asked.
const closeReviewCheck = (check: Option.Option<number>, heading: string, verdict: Verdict) =>
  Effect.forEach(Option.toArray(check), (id) =>
    GitHub.use((github) =>
      github.updateCheckRun(id, {
        status: "completed",
        conclusion: conclusionOf(verdict.verdict),
        output: { title: heading, summary: verdict.summary },
      }),
    ),
  );

// A review that fails leaves its check failed, saying why, rather than in
// progress for good; the review label asks for it again.
const failReviewCheck = (check: Option.Option<number>, why: string) =>
  Effect.forEach(Option.toArray(check), (id) =>
    GitHub.use((github) =>
      github.updateCheckRun(id, {
        status: "completed",
        conclusion: "failure",
        output: { title: "The review failed", summary: why },
      }),
    ),
  ).pipe(Effect.ignore);

const reviewing = (
  pull: PullRequest,
  round: number,
  role: Option.Option<string>,
  check: Option.Option<number>,
  context: {
    readonly github: GitHub["Service"];
    readonly repo: Repo["Service"];
    readonly rules: Effect.Success<typeof Settings.rules>;
    readonly run: Run["Service"];
  },
) =>
  Effect.gen(function* () {
    const { github, repo, rules, run } = context;
    const pullRequest = pull.number;

    const worktree = yield* (yield* Worktree).checkout(
      `review-pr-${pullRequest}`,
      `origin/${pull.headRef}`,
    );

    const earlier = (yield* github.reviewComments(pullRequest)).filter((note) => note.trusted);

    const prompt = yield* renderPrompt("review", {
      repo: repo.slug,
      pullRequest,
      title: pull.title,
      body: pull.body,
      base: pull.baseRef,
      round,
      earlier: earlier.map(describeNote),
      humanOnly: rules.humanOnly,
      notes: rules.notes,
    });

    const adapter = yield* adapterFor(role);
    const sessionId = sessionIdFor(run.runId, `review-${round}`);

    const result = yield* (yield* Agent).run({
      cwd: worktree,
      prompt,
      sessionId,
      resumePrompt: Option.none(),
      outputSchema: Option.some(verdictJsonSchema),
      adapter,
    });

    const verdict = yield* Schema.decodeUnknownEffect(Verdict)(result.output).pipe(
      Effect.mapError(
        (issue) =>
          new StepFailed({ step: `review-${round}`, message: `reviewer answer: ${issue.message}` }),
      ),
    );

    const by = Option.getOrElse(adapter, () => repo.agent);
    const me = yield* reviewerLogin;
    const heading = headingFor(verdict.verdict, by);
    yield* postReview(
      pull,
      { sha: pull.headSha, round, verdict: verdict.verdict, reviewer: me, sessionId, adapter: by },
      verdict,
      heading,
    );
    yield* closeReviewCheck(check, heading, verdict);

    return {
      verdict: verdict.verdict,
      sha: pull.headSha,
      round,
      summary: verdict.summary,
      comments: verdict.comments,
      sessionId,
      adapter: by,
    };
  });

const reviewAndPost = (pullRequest: number, round: number, role: Option.Option<string>) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const repo = yield* Repo;
    const rules = yield* Settings.rules;
    const run = yield* Run;
    const pull = yield* github.pullRequest(pullRequest);
    const check = yield* openReviewCheck(pull);

    return yield* reviewing(pull, round, role, check, { github, repo, rules, run }).pipe(
      Effect.tapError((failed) => failReviewCheck(check, failed.message)),
    );
  });

// One review of the pull request's current head, in a detached worktree, in a
// fresh session that is given the earlier reviews. The reviewer is the role's
// adapter (the persona's roles pick, or flows.<flow>.agents), else the flow's
// agent (flows.<flow>.agent). Posts it as a real review.
const reviewOnly = (pullRequest: number, round: number, options: RoleOptions = {}) =>
  activity(
    `review-${round}`,
    reviewAndPost(pullRequest, round, Option.fromUndefinedOr(options.role)),
    ReviewResult,
  );

export { reviewOnly as round };

// A recheck of the head in the session of `review`, posted, with the
// reviewer App's check completed by its verdict.
const rechecking = (
  pull: PullRequest,
  review: ReviewResult,
  round: number,
  sessionId: string,
  check: Option.Option<number>,
) =>
  Effect.gen(function* () {
    const repo = yield* Repo;
    const pullRequest = pull.number;

    const worktree = yield* (yield* Worktree).checkout(
      `review-pr-${pullRequest}`,
      `origin/${pull.headRef}`,
    );

    const prompt = yield* renderPromptOr("recheck", RECHECK, {
      pullRequest,
      round: round - 1,
      earlier: earlierVerdict(review.verdict, review.arbiter === true),
      reviewedSha: review.sha,
      headSha: pull.headSha,
    });

    const adapter = Option.fromUndefinedOr(review.adapter);

    const result = yield* (yield* Agent).run({
      cwd: worktree,
      prompt,
      sessionId,
      resumePrompt: Option.some(prompt),
      outputSchema: Option.some(recheckJsonSchema),
      adapter,
    });

    const answer = yield* Schema.decodeUnknownEffect(RecheckVerdict)(result.output).pipe(
      Effect.mapError(
        (issue) =>
          new StepFailed({
            step: `review-${round}`,
            message: `reviewer answer: ${issue.message}`,
          }),
      ),
    );

    const verdict = { ...answer, verdict: settledVerdict(answer.findings, answer.verdict) };

    const by = Option.getOrElse(adapter, () => repo.agent);
    const me = yield* reviewerLogin;
    const heading = headingFor(verdict.verdict, by);
    yield* postReview(
      pull,
      {
        sha: pull.headSha,
        round,
        verdict: verdict.verdict,
        reviewer: me,
        sessionId,
        adapter: by,
        ...rulingsKept(review),
      },
      verdict,
      heading,
    );
    yield* closeReviewCheck(check, heading, verdict);

    return {
      verdict: verdict.verdict,
      sha: pull.headSha,
      round,
      summary: verdict.summary,
      comments: verdict.comments,
      sessionId,
      adapter: by,
      findings: verdict.findings,
      ...rulingsKept(review),
    };
  });

// Resumes the reviewer's session from `review` with the change since the head
// it saw, and posts what it finds as the next review: a verdict, and whether
// each finding of `review` is remediated. Its prompt is
// .chernabog/prompts/recheck.md, or the SDK's own.
export const recheck = (pullRequest: number, review: ReviewResult) => {
  const round = (review.round ?? 1) + 1;

  return activity(
    `review-${round}`,
    Effect.gen(function* () {
      const github = yield* GitHub;

      const sessionId = Option.fromUndefinedOr(review.sessionId);

      if (Option.isNone(sessionId)) {
        return yield* new StepFailed({
          step: `review-${round}`,
          message:
            "the review carries no session to resume; re-check a review from Review.round or Review.recheck",
        });
      }

      const pull = yield* github.pullRequest(pullRequest);
      const check = yield* openReviewCheck(pull);

      return yield* rechecking(pull, review, round, sessionId.value, check).pipe(
        Effect.tapError((failed) => failReviewCheck(check, failed.message)),
      );
    }),
    RecheckResult,
  );
};

// Removes the review's checkout of the pull request, once the run is done
// with it; a re-review checks it out again. Review.round and Review.recheck
// leave it, for a flow of your own to remove when it's done.
export const doneReviewing = (pullRequest: number) =>
  activity(
    `clean-up-review-pr-${pullRequest}`,
    Worktree.use((worktree) => worktree.remove(`review-pr-${pullRequest}`)),
  );

// The data a review asked again of the arbiter carries, which a re-review
// reads as the author's dispute of the review it resumes.
const ARBITER_ASKED = { arbiter: "dispute" };

const askedForArbiter = (found: PhaseRecord) =>
  found.phase === P.reviewAskedAgain &&
  Option.exists(found.data, (data) => data.arbiter === ARBITER_ASKED.arbiter);

// This persona's latest review of the pull request, as its record keeps it
// (Phases.reviewOf), to resume: none when the record keeps none, or another
// persona's.
export const latestOwnReview = (pullRequest: number) =>
  activity(
    "find-review",
    Effect.gen(function* () {
      const me = yield* reviewerLogin;
      const current = yield* Phases.current(Phases.pullRequestItem(pullRequest));

      const mine = Option.filter(Option.flatMap(current, Phases.reviewOf), (review) =>
        sameLogin(review.reviewer, me),
      );

      const disputed = Option.exists(current, askedForArbiter);

      return Option.map(mine, (review): ReviewResult => ({
        verdict: review.verdict,
        sha: review.sha,
        round: review.round,
        ...Option.match(Option.fromUndefinedOr(review.sessionId), {
          onNone: () => ({}),
          onSome: (sessionId) => ({ sessionId }),
        }),
        ...Option.match(Option.fromUndefinedOr(review.adapter), {
          onNone: () => ({}),
          onSome: (adapter) => ({ adapter }),
        }),
        ...arbiterKept(review),
        ...Option.match(
          Option.liftPredicate(disputed, (asked) => asked),
          {
            onNone: () => ({}),
            onSome: () => ({ disputed: true }),
          },
        ),
      }));
    }),
    Schema.Option(ReviewResult),
  );

// Whether `me` wrote the pull request, or adopted it for an issue it closes.
const mine = (pull: PullRequest, me: string, all: ReadonlyMap<string, PhaseRecord>) =>
  sameLogin(pull.author, me) ||
  (StatusLabels.saysAdopted(Phases.recordOf(all, Phases.pullRequestItem(pull.number))) &&
    pull.assignees.some((login) => sameLogin(login, me)));

// Open pull requests this persona wrote, and those it adopted for an issue
// they close: the pull request's record says adopted (StatusLabels.saysAdopted),
// with the persona assigned. Not its auto:adopted label, the record's
// projection (audit R1).
export const authoredByMe = Effect.gen(function* () {
  const github = yield* GitHub;
  const me = yield* github.login;
  const all = yield* Phases.records;

  return (yield* github.openPullRequests).filter((pull) => mine(pull, me, all));
});

// Whether this persona wrote the pull request, or adopted it, as authoredByMe
// says, by the records the caller read.
const isMine = (pull: PullRequest, all: ReadonlyMap<string, PhaseRecord>) =>
  Effect.map(
    GitHub.use((github) => github.login),
    (me) => mine(pull, me, all),
  );

// The pull request's approvals and requests for changes, oldest first; comments don't count.
export const decisiveReviews = (pullRequest: number) =>
  GitHub.use((github) => github.reviews(pullRequest)).pipe(
    Effect.map((reviews) =>
      reviews.filter(
        (review) => review.state === "APPROVED" || review.state === "CHANGES_REQUESTED",
      ),
    ),
  );

// What address-review needs of the pull request and the review it answers.
const addressData = (pull: PullRequest, review: SubmittedReview) => ({
  pullRequest: pull.number,
  headRef: pull.headRef,
  baseRef: pull.baseRef,
  agentWritten: isAgentBranch(pull.headRef),
  reviewer: review.author,
  reviewedSha: review.commitSha,
});

// address-review's work item for a review that asks for changes, keyed by
// the pull request's changes-asked record (Phases.keyFor).
export const addressItem = (pull: PullRequest, review: SubmittedReview, key: string): WorkItem => ({
  key,
  title: pull.title,
  url: pull.url,
  data: addressData(pull, review),
});

// The round of CI a CI job's address-review run parked on (awaitingCi),
// which the job that resumes the work waits on.
export const ResumingCi = Schema.Struct({ round: Schema.Finite });

export type ResumingCi = typeof ResumingCi.Type;

// baseRef: the pull request's base, which a layer of a stack has as the
// layer below's branch. An item saved without it pushes against the repo's
// base branch. resumeCi: the fix is pushed, and a CI job ended while its CI
// ran (fixesAwaitingCi).
export const AddressItem = Schema.Struct({
  ...ReviewItem.fields,
  baseRef: Schema.optionalKey(Schema.String),
  reviewer: Schema.String,
  reviewedSha: Schema.String,
  resumeCi: Schema.optionalKey(ResumingCi),
});

export type AddressItem = typeof AddressItem.Type;

export const addressItemOf = itemData(AddressItem);

// The latest approval or request for changes, when it asks for changes on
// the pull request's head: nothing was pushed since.
const changesOnHead = (pull: PullRequest, decisive: ReadonlyArray<SubmittedReview>) =>
  Option.filter(
    Arr.last(decisive),
    (review) => review.state === "CHANGES_REQUESTED" && review.commitSha === pull.headSha,
  );

// The phases a review that asks for changes on the head moves a pull request
// on from: a person's review, which no run was there to record.
const CHANGES_FROM = [P.reviewAsked, P.reviewAskedAgain, P.approved, P.draft, P.readyForPerson];

// The parks a review organism's landing makes (merge-held, merge-pending),
// which a request for changes since is held over rather than addressed.
const MERGE_WAITS = [P.mergeHeld, P.mergePending];

const shortSha = (sha: string) => sha.slice(0, 7);

// Why a pull request whose record says changes asked isn't one to address,
// by its latest approval or request for changes.
const changesDisagree = (pull: PullRequest, latest: Option.Option<SubmittedReview>) =>
  Option.match(
    Option.filter(latest, (review) => review.state === "CHANGES_REQUESTED"),
    {
      onNone: () =>
        `#${pull.number}: its record says changes asked, but its latest review asks for none`,
      onSome: (review) =>
        `#${pull.number}: changes were asked at ${shortSha(review.commitSha)}, but its head has moved to ${shortSha(pull.headSha)} since; ask ${review.author} to review again`,
    },
  );

// The record a pull request with changes asked on its head holds: its own
// when it says so, or else the one reconciling it moves it to.
const changesAskedRecord = (item: string, found: PhaseRecord) => {
  if (found.phase === P.changesAsked) {
    return Effect.succeedSome(found);
  }

  return Phases.reconcile(
    item,
    Option.some(found),
    P.changesAsked,
    observer("review.changesRequested"),
  );
};

// One pull request with a record, for changesToAddress: an item to address
// when its record says changes asked and the review it names is on the head;
// held, with why, when GitHub disagrees; moved to changes-asked first when a
// review asks for changes on the head of one in a phase before it, or of one
// a person handed back that went to them from changes-asked.
const changesByRecord = (pull: PullRequest, found: PhaseRecord) =>
  Effect.gen(function* () {
    const item = Phases.pullRequestItem(pull.number);
    const asks = found.phase === P.changesAsked;
    // A fix whose CI a CI job left pending (awaitingCi): a review asking for
    // changes on its head is new work, as it is after a hand-off.
    const fixPending = Option.isSome(Phases.roundOf(P.awaitingFixCi, found.phase));
    // Handed back from changes-asked: the latest review asking for changes on
    // the head is answered, read again from GitHub, as nothing carries over.
    const handedBack = Option.contains(Phases.handedBackFrom(found), P.changesAsked);

    if (
      !asks &&
      !fixPending &&
      !handedBack &&
      !Phases.holds(found, [...CHANGES_FROM, ...MERGE_WAITS])
    ) {
      return Option.none<WorkItem>();
    }

    const decisive = yield* decisiveReviews(pull.number);
    const latest = changesOnHead(pull, decisive);

    if ((!asks && Option.isNone(latest)) || (yield* ownedByARun(pull))) {
      return Option.none<WorkItem>();
    }

    if (Option.isNone(latest)) {
      return Option.some<WorkItem>({
        ...reviewItem(pull, Phases.keyFor(item, found)),
        held: changesDisagree(pull, Arr.last(decisive)),
      });
    }

    if (found.phase === P.mergeHeld) {
      return Option.some<WorkItem>({
        ...reviewItem(pull, Phases.keyFor(item, found)),
        held: `#${pull.number}: its merge is held for a green base, but ${latest.value.author} has asked for changes since`,
      });
    }

    if (found.phase === P.mergePending) {
      return Option.some<WorkItem>({
        ...reviewItem(pull, Phases.keyFor(item, found)),
        held: `#${pull.number}: its merge waits for its checks, but ${latest.value.author} has asked for changes since`,
      });
    }

    const now = Option.filter(
      yield* changesAskedRecord(item, found),
      (record) => record.phase === P.changesAsked,
    );

    return Option.map(now, (record) =>
      addressItem(pull, latest.value, Phases.keyFor(item, record)),
    );
  });

// A held item stays here, for status to show why; any other is routed.
const routedUnlessHeld = (pull: PullRequest, item: WorkItem) => {
  if (Option.isSome(Option.fromUndefinedOr(item.held))) {
    return Effect.succeed(item);
  }

  return routed(pull, item);
};

// review.changesRequested's items: pull requests this persona wrote whose
// record says changes asked, by the review that asks them, on the current
// head, so nothing was pushed since. Each item's key carries the record,
// `pr-7-changes-asked-1a2b3c4`. A person's review that asks for changes on
// the head of one whose record is before it moves the record on first. One a
// person has (its record is with-person), or a run of another flow owns, is left
// alone; one whose record GitHub disagrees with is held, with why, for status
// to show. One with no record isn't one a run of this persona's opened
// (backfill gave one to those from before records). Each is routed by its
// assignees and reviewers.
export const changesToAddress = Effect.gen(function* () {
  const all = yield* Phases.records;
  const items: Array<WorkItem> = [];

  for (const pull of yield* authoredByMe) {
    const found = yield* Option.match(Phases.recordOf(all, Phases.pullRequestItem(pull.number)), {
      onNone: () => Effect.succeedNone,
      onSome: (record) => changesByRecord(pull, record),
    });

    for (const item of Option.toArray(found)) {
      items.push(yield* routedUnlessHeld(pull, item));
    }
  }

  return items;
});

// Where address-review parks in a CI job while the CI of its pushed fix
// runs: on the pull request's record, which fixesAwaitingCi reads to resume.
export const parkOnPullRequest = (pullRequest: number): CiWait => ({
  park: (round) => ({
    item: Phases.pullRequestItem(pullRequest),
    phase: Phases.inRound(P.awaitingFixCi, round),
    data: {},
  }),
});

// What a pull request a CI job parked on its fix's CI is waiting for, by its
// latest decisive review: the review the fix was pushed over still stands,
// so the wait resumes; or the reviewer has moved on since, on the fix's own
// head. Changes asked there are new work, which changesByRecord takes up; an
// approval there moves the record to approved, as no run was there to
// record it. Nothing else is this source's.
type FixWaits =
  | { readonly kind: "resume"; readonly review: SubmittedReview }
  | { readonly kind: "approved" }
  | { readonly kind: "other" };

const fixWaits = (pull: PullRequest, latest: Option.Option<SubmittedReview>): FixWaits =>
  Option.match(latest, {
    onNone: (): FixWaits => ({ kind: "other" }),
    onSome: (review): FixWaits => {
      const onHead = review.commitSha === pull.headSha;

      if (review.state === "CHANGES_REQUESTED" && !onHead) {
        return { kind: "resume", review };
      }

      if (review.state === "APPROVED" && onHead) {
        return { kind: "approved" };
      }

      return { kind: "other" };
    },
  });

// One pull request whose record says a CI job parked on its fix's CI, as a
// work item that resumes the wait, when the review it answers is still the
// latest decisive one (fixWaits). Held while the checks are pending.
const fixAwaitingCi = (pull: PullRequest, found: PhaseRecord, round: number) =>
  Effect.gen(function* () {
    if (yield* ownedByARun(pull)) {
      return Option.none<WorkItem>();
    }

    const item = Phases.pullRequestItem(pull.number);
    const waits = fixWaits(pull, Arr.last(yield* decisiveReviews(pull.number)));

    if (waits.kind === "approved") {
      yield* Phases.reconcile(item, Option.some(found), P.approved, observer("review.approved"));
    }

    if (waits.kind !== "resume") {
      return Option.none<WorkItem>();
    }

    const resumed: WorkItem = {
      ...reviewItem(pull, Phases.keyFor(item, found)),
      data: { ...addressData(pull, waits.review), resumeCi: { round } },
    };

    return Option.some(
      Option.match(yield* heldOnCi(pull.number, found.data), {
        onNone: () => resumed,
        onSome: (held) => ({ ...resumed, held }),
      }),
    );
  });

// The open pull request a record `name` names; none for one closed or gone.
const openPullRequestNamed = (name: string) =>
  Effect.gen(function* () {
    for (const number of Option.toArray(pullRequestNamed(name))) {
      const pull = yield* GitHub.use((github) => github.pullRequest(number)).pipe(
        Effect.asSome,
        Effect.catchTag("NotFound", () => Effect.succeedNone),
      );

      return Option.filter(pull, (found) => found.state === "open");
    }

    return Option.none<PullRequest>();
  });

// Why a park recorded before parks named their persona, with nothing on the
// pull request to say whose it is, is held: a person moves it on.
export const parkedByNoOneWhy = (phase: string) =>
  `parked on ${phase} before parks named their persona, and nothing on the pull request says whose it is: a person moves it on`;

// For a flow document on a pull request whose organism parked (ADR 25,
// decision 11): the open pull request its record `name` is kept for, as the
// work item of the run that parked, by its `key` (a re-review's is
// `pr-7-review-2`, not the record's). Only the persona that parked takes it
// up while its wait lasts (Resume.routeParked). A park recorded before parks
// named it goes to the persona whose approval is on the head, which is what
// parked a held merge, when that is one of the repo's personas; otherwise it
// is held for a person, saying why. None for one closed or gone.
export const parkedPullRequest = (name: string, parked: Resume.Parked) =>
  Effect.gen(function* () {
    for (const open of Option.toArray(yield* openPullRequestNamed(name))) {
      const item = reviewItem(
        open,
        Option.getOrElse(parked.key, () => name),
      );

      if (Option.isSome(parked.persona)) {
        return Option.some(yield* Resume.routeParked(item, parked, routed(open, item)));
      }

      const personas = (yield* Repo).personas;

      const approver = Option.map(
        Arr.findLast(
          yield* decisiveReviews(open.number),
          (review) =>
            review.state === "APPROVED" &&
            review.commitSha === open.headSha &&
            personas.some((persona) => sameLogin(persona, review.author)),
        ),
        (review) => review.author,
      );

      return Option.some(
        yield* Option.match(approver, {
          onSome: (persona) =>
            Resume.routeParked(
              item,
              { ...parked, persona: Option.some(persona) },
              routed(open, item),
            ),
          onNone: () => Effect.succeed<WorkItem>({ ...item, held: parkedByNoOneWhy(parked.phase) }),
        }),
      );
    }

    return Option.none<WorkItem>();
  });

// For a resolve-conflicts organism that parked on its merge's CI (ADR 25,
// decision 11): the pull request its record `name` is kept for, as the work
// item of the run that parked, by its `key`, with the branch and base a
// conflict's run reads. Only its author (authoredByMe) takes it up, and of
// them the persona that parked. None for one closed, gone, or that another
// run owns.
export const parkedConflict = (name: string, parked: Resume.Parked) =>
  Effect.gen(function* () {
    for (const open of Option.toArray(yield* openPullRequestNamed(name))) {
      if (yield* ownedByARun(open)) {
        return Option.none<WorkItem>();
      }

      const item: WorkItem = {
        key: Option.getOrElse(parked.key, () => name),
        title: open.title,
        url: open.url,
        data: { pullRequest: open.number, headRef: open.headRef, baseRef: open.baseRef },
      };

      if (!(yield* isMine(open, parked.records))) {
        return Option.some<WorkItem>({ ...item, elsewhere: "not this persona's pull request" });
      }

      // Its author's, unrouted, as pr.conflicting offers a conflict: routing
      // by review requests or assignees could leave an expired park for a
      // persona that never takes it, and its late hand-off would never run.
      return Option.some(yield* Resume.routeParked(item, parked, Effect.succeed(item)));
    }

    return Option.none<WorkItem>();
  });

// The review an address-review item names when the review its fix answers
// is no longer the latest decisive one: the latest that asked for changes.
// One with none left (each dismissed) names the head, with no reviewer, which
// only the park's expired steps read, by the pull request alone.
const lastChangesAsked = (pull: PullRequest, reviews: ReadonlyArray<SubmittedReview>) =>
  Option.getOrElse(
    Arr.findLast(reviews, (review) => review.state === "CHANGES_REQUESTED"),
    (): SubmittedReview => ({ author: "", state: "CHANGES_REQUESTED", commitSha: pull.headSha }),
  );

// Why a parked fix whose review moved on is held until its park expires.
export const fixMovedOnWhy =
  "the review its fix answers is no longer the latest decisive one: once its wait's time is up, it goes to a person";

// The item a parked fix is offered as: the review it answers while that
// stands; held while another moved it on, until the park's within passes.
const fixItem = (
  open: PullRequest,
  waits: FixWaits,
  reviews: ReadonlyArray<SubmittedReview>,
  key: string,
  expired: boolean,
): WorkItem => {
  if (waits.kind === "resume") {
    return addressItem(open, waits.review, key);
  }

  const answered = addressItem(open, lastChangesAsked(open, reviews), key);

  if (expired) {
    return answered;
  }

  return { ...answered, held: fixMovedOnWhy };
};

// For an address-review organism that parked on its fix's CI (ADR 25,
// decision 11): the pull request its record `name` is kept for, as the work
// item of the run that parked, by its `key`, while the review the fix
// answers is still the latest decisive one (fixWaits). Only its author
// (authoredByMe) takes it up, and of them the persona that parked. An
// approval of the fix since moves the record to approved, as fixAwaitingCi
// does. Any other review since holds it until the park's within has passed,
// when it is offered so its expired steps tell a person, never stranded.
// None for one another run owns.
export const parkedFix = (name: string, parked: Resume.Parked) =>
  Effect.gen(function* () {
    for (const open of Option.toArray(yield* openPullRequestNamed(name))) {
      if (yield* ownedByARun(open)) {
        return Option.none<WorkItem>();
      }

      // Only its author reads it further, its reviews and its CI.
      if (!(yield* isMine(open, parked.records))) {
        return Option.some<WorkItem>({
          ...addressItem(
            open,
            lastChangesAsked(open, []),
            Option.getOrElse(parked.key, () => name),
          ),
          elsewhere: "not this persona's pull request",
        });
      }

      const reviews = yield* decisiveReviews(open.number);
      const waits = fixWaits(open, Arr.last(reviews));
      const key = Option.getOrElse(parked.key, () => name);

      if (waits.kind === "approved") {
        const found = yield* Phases.current(name);

        yield* Phases.reconcile(name, found, P.approved, observer("review.approved"));

        return Option.none<WorkItem>();
      }

      const item = fixItem(open, waits, reviews, key, parked.expired);

      return Option.some(yield* Resume.routeParked(item, parked, routed(open, item)));
    }

    return Option.none<WorkItem>();
  });

// Pull requests this persona wrote whose fix for a review a CI job pushed,
// and ended the job while its CI ran (their record is awaitingCi), as work
// items that resume that wait: held while the checks are pending, and free to
// start once they're green or red. One a person has (its record is with-person), or a
// run of another flow owns, is left alone. Each is routed by its assignees
// and reviewers.
export const fixesAwaitingCi = Effect.gen(function* () {
  const all = yield* Phases.records;
  const items: Array<WorkItem> = [];

  for (const pull of yield* authoredByMe) {
    const parked = Option.flatMap(
      Phases.recordOf(all, Phases.pullRequestItem(pull.number)),
      (found) =>
        Option.map(Phases.roundOf(P.awaitingFixCi, found.phase), (round) => ({ found, round })),
    );

    for (const { found, round } of Option.toArray(parked)) {
      for (const resumed of Option.toArray(yield* fixAwaitingCi(pull, found, round))) {
        items.push(yield* routedUnlessHeld(pull, resumed));
      }
    }
  }

  return items;
});

// The wait an address-review item from fixesAwaitingCi resumes; none for any other.
export const resumingCi = (address: AddressItem): Option.Option<ResumingCi> =>
  Option.fromUndefinedOr(address.resumeCi);

// The author's session, from the issue's handed-off record that names the
// pull request (Phases.authorOf), not from the comment that tells people; a
// fresh one for `purpose` if no record names it, keyed by the run, or by its
// work item for address-review, whose runs across a park share it (a refresh
// of a stack's layer keeps its run's, so a later run starts its own
// conversation). Outside an activity, for a block that reads it under a name
// of its own.
export const findAuthorSession = (
  pullRequest: number,
  purpose: string,
  keyedBy: "run" | "item" = "run",
) =>
  Effect.gen(function* () {
    const run = yield* Run;
    const repo = yield* Repo;
    const found = Phases.authorOf(yield* Phases.records, pullRequest);

    // By the run, or by its work item, which a run that takes a park up
    // shares with the run that parked, so the two find the same fresh session.
    const keyed = Match.value(keyedBy).pipe(
      Match.when("item", () => `${repo.slug}#${run.item.key}`),
      Match.when("run", () => run.runId),
      Match.exhaustive,
    );

    return Option.getOrElse(found, (): SessionMarker => ({
      adapter: repo.agent,
      sessionId: sessionIdFor(keyed, purpose),
      issue: 0,
      branch: "",
    }));
  });

// The author's session, from the issue's record; a fresh one if there is none.
// The author's session, in a step of the caller's naming, as a CI fix finds
// it again in its round.
export const authorSessionIn = (pullRequest: number, step: string) =>
  activity(step, findAuthorSession(pullRequest, "address-review", "item"), SessionMarker);

export const authorSession = (pullRequest: number) => authorSessionIn(pullRequest, "find-author");

// The author's worktree on the pull request's branch, brought up to date.
export const prepareAuthorWorktree = (headRef: string) =>
  activity(
    "prepare-worktree",
    Effect.gen(function* () {
      const path = yield* (yield* Worktree).ensure(headRef);
      yield* (yield* Git).pull(path, headRef);

      return path;
    }),
    Schema.String,
  );

const describeReviewLine = (note: ReviewNote) =>
  Option.match(note.location, {
    onNone: () => withoutMarkers(note.body),
    onSome: (location) => `${location.path}:${location.line}: ${withoutMarkers(note.body)}`,
  });

// The review that asks for changes, as the author considers it: its round,
// from the review the pull request's record keeps when it saw the same head
// (Phases.reviewOf), and what the reviewer said.
export const changesAsked = (
  address: Pick<AddressItem, "pullRequest" | "reviewer" | "reviewedSha">,
) =>
  activity(
    "read-review",
    Effect.gen(function* () {
      const github = yield* GitHub;

      const kept = Option.filter(
        Option.flatMap(
          yield* Phases.current(Phases.pullRequestItem(address.pullRequest)),
          Phases.reviewOf,
        ),
        (found) => found.sha === address.reviewedSha,
      );

      const notes = (yield* github.reviewComments(address.pullRequest)).filter(
        (note) => note.trusted && sameLogin(note.author, address.reviewer),
      );

      const round = Option.getOrElse(
        Option.map(kept, (found) => found.round),
        () => 1,
      );

      return {
        verdict: "request-changes" as const,
        sha: address.reviewedSha,
        round,
        summary: notes.map(describeReviewLine).join("\n\n"),
        ...Option.match(kept, { onNone: () => ({}), onSome: arbiterKept }),
      };
    }),
    ReviewResult,
  );

// Fails with NeedsHuman when the author committed nothing since the review,
// or left edits it didn't commit, which the push would leave behind. Ignored
// files don't count, as `git status --porcelain` doesn't list them.
export const checkChanged = (
  pullRequest: number,
  round: number,
  reviewedSha: string,
  worktree: string,
) =>
  activity(
    `check-changed-${round}`,
    Effect.gen(function* () {
      const git = yield* Git;

      if ((yield* git.headSha(worktree)) === reviewedSha) {
        return yield* new NeedsHuman({
          reason: `#${pullRequest}: the author agent committed nothing in answer to review ${round}`,
        });
      }

      const uncommitted = (yield* git.run(["status", "--porcelain"], worktree))
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => `\`${line.slice(3)}\``);

      if (uncommitted.length > 0) {
        return yield* new NeedsHuman({
          reason: `#${pullRequest}: the author agent left changes it didn't commit in answer to review ${round}: ${uncommitted.join(", ")}`,
        });
      }
    }),
  );

// Asks a reviewer again by GitHub's review request: never a reviewer App,
// which GitHub can't ask. Its new head asks it, by its check (#793).
const askReviewer = (pullRequest: number, reviewer: string) =>
  Effect.gen(function* () {
    const { apps } = yield* Settings.reviewers;

    if (apps.some((app) => sameLogin(app.login, reviewer))) {
      return;
    }

    yield* (yield* GitHub).requestReviewers(pullRequest, [reviewer]);
  });

// Says why on the pull request, and asks the reviewer to review again,
// outside an activity, for a block that asks under a name of its own.
export const requestAgain = (pullRequest: number, reviewer: string, said: string) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    yield* github.comment(pullRequest, said);
    yield* askReviewer(pullRequest, reviewer);
    yield* Phases.record(
      Phases.pullRequestItem(pullRequest),
      Phases.PHASES.pullRequest.reviewAskedAgain,
    );
  });

// Asks the reviewer who requested the changes to review again, which starts
// their re-review.
export const askAgain = (pullRequest: number, round: number, reviewer: string, summary: string) =>
  activity(
    `ask-again-${round}`,
    requestAgain(pullRequest, reviewer, `Addressed review ${round}: ${summary}`),
  );

// The author disputes review `round`: asks the reviewer, as the arbiter, to
// rule, which starts its re-review, and records review-asked-again with the
// dispute in its data, so the re-review rules instead of checking the code.
export const askArbiter = (pullRequest: number, round: number, reviewer: string) =>
  activity(
    `ask-arbiter-${round}`,
    Effect.gen(function* () {
      yield* askReviewer(pullRequest, reviewer);
      yield* Phases.record(
        Phases.pullRequestItem(pullRequest),
        Phases.PHASES.pullRequest.reviewAskedAgain,
        ARBITER_ASKED,
      );
    }),
  );

// Asks the reviewer who requested the changes to review again, and records
// review-asked-again, saying nothing: review.sayAddressed said what changed
// when the fix was pushed.
export const askReviewerAgain = (pullRequest: number, round: number, reviewer: string) =>
  activity(
    `ask-again-${round}`,
    Effect.gen(function* () {
      yield* askReviewer(pullRequest, reviewer);
      yield* Phases.record(
        Phases.pullRequestItem(pullRequest),
        Phases.PHASES.pullRequest.reviewAskedAgain,
      );
    }),
  );

// After resolve-conflicts merged the base in: when the pull request's latest
// approval or request for changes is an approval, asks its reviewer to review
// again, since they approved the code before the merge, and records
// review-asked-again. The approver, or none, with no approval to ask again.
export const askApproverAgain = (pullRequest: number) =>
  activity(
    "ask-approver-again",
    Effect.gen(function* () {
      const approval = Option.filter(
        Arr.last(yield* decisiveReviews(pullRequest)),
        (review) => review.state === "APPROVED",
      );

      if (Option.isNone(approval)) {
        return Option.none<string>();
      }

      yield* askReviewer(pullRequest, approval.value.author);
      yield* Phases.record(Phases.pullRequestItem(pullRequest), P.reviewAskedAgain);

      return Option.some(approval.value.author);
    }),
    Schema.Option(Schema.String),
  );
