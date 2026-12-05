// Reviews pull requests whose review is requested of the persona this runs
// as, and that it hasn't reviewed yet. Each review runs in a fresh session of
// the reviewer role (flows.review.agents, or the persona's roles pick: a
// different agent from the one that wrote the code avoids a model approving
// its own work) and is posted as a real GitHub review. An approval of an
// auto:ship pull request merges it, when that's safe; changes requested go
// back to the author.
//
// This file is chernabog's review recipe, and this repo's to change:
// `chernabog recipes diff` shows how it differs from the recipe's current
// version. The names of its steps ("review-1", "ships-pr-7") are the keys a
// run in flight resumes by, so renaming one restarts that step.

import {
  activity,
  Blocks,
  defineFlow,
  Events,
  GitHub,
  Phases,
  PullRequest,
  Repo,
  reportAs,
  Review,
  Routing,
  Settings,
  Skip,
  type WorkItem,
} from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Pull requests whose record says they wait for their first review, asked of
// this persona, routed by their assignees and reviewers (one whose record
// GitHub disagrees with is held, for status to show why), those waiting on a reviewer
// no persona on this machine acts as, which status lists, and the runs
// holding a merge whose base branch is green again, or whose hold lasted past
// mergeHoldTimeout: they wake a run still parked on one, or a CI job's ended
// one is taken up by a new run, from the pull request's record. Reading
// review requests needs the persona's seat in the reviewer pool, which
// chernabog checks before the flow runs.
const trigger = Effect.gen(function* () {
  return [
    ...(yield* Review.requestedFirst),
    ...(yield* Review.waitingElsewhere),
    // A first review's work item is keyed pr-N; re-review's are pr-N-<more>.
    ...(yield* PullRequest.heldMerges((key, pullRequest) => key === `pr-${pullRequest}`)),
  ];
}).pipe(
  // Every record it reads is checked first, as its document's are (ADR 21, decision 5).
  Blocks.checked(
    "review.requested",
    "review.waitingElsewhere",
    "pr.land",
    ...Phases.parkReadings("review"),
  ),
  reportAs("trigger"),
);

const MergeState = Schema.Struct({ mergeable_state: Schema.String });

// Whether GitHub says the pull request conflicts with its base. Recorded, so
// a run that resumes takes the same path.
const conflicts = (pullRequest: number) =>
  activity(
    `conflicts-pr-${pullRequest}`,
    Effect.gen(function* () {
      const repo = yield* Repo;

      const pull = yield* (yield* GitHub).request(
        "GET",
        `/repos/${repo.slug}/pulls/${pullRequest}`,
        Option.none(),
      );

      return Schema.decodeUnknownOption(MergeState)(pull).pipe(
        Option.exists((state) => state.mergeable_state === "dirty"),
      );
    }),
    Schema.Boolean,
  );

// Chernabog merges only pull requests on the automated path (auto:ship), and
// only when that's safe; a person merges any other. A layer of a stack waits,
// approved, for the layer below: the epic run merges it once it is on the
// base. One refused because it conflicts with its base is left to
// resolve-conflicts, which merges the base in and asks for this review again.
const mergeIfShipping = (pullRequest: number) =>
  Effect.gen(function* () {
    if (!(yield* PullRequest.shipping(pullRequest))) {
      return `#${pullRequest} approved; a person merges`;
    }

    const waiting = yield* PullRequest.waitingOnLayer(pullRequest);

    if (Option.isSome(waiting)) {
      return `#${pullRequest} approved; ${waiting.value}`;
    }

    // While CI on the base branch is red, the merge holds rather than going to a person.
    return yield* PullRequest.mergeHolding(pullRequest, { method: "squash" }).pipe(
      Effect.catchTag("MergeRefused", (refused) =>
        Effect.gen(function* () {
          if (yield* conflicts(pullRequest)) {
            return `#${pullRequest} approved, but it conflicts with its base; resolve-conflicts takes it`;
          }

          return yield* PullRequest.handToPerson(pullRequest, refused.message);
        }),
      ),
    );
  });

const workflow = (item: WorkItem) =>
  Effect.gen(function* () {
    // A merge an earlier run held, which a CI job ended on: it was approved, so merge it.
    const held = PullRequest.resumingMerge(item);

    if (Option.isSome(held)) {
      return yield* mergeIfShipping(held.value);
    }

    const { pullRequest } = yield* Review.pullRequestOf(item);

    // One that changes a behavior spec no person approved goes to a person, unreviewed.
    yield* PullRequest.specGuard(pullRequest);

    const review = yield* Review.round(pullRequest, 1, { role: "reviewer" });
    yield* Review.doneReviewing(pullRequest);

    if (review.verdict === "approve") {
      return yield* mergeIfShipping(pullRequest);
    }

    // The author's address-review picks the pull request up from the review itself.
    return `#${pullRequest}: review 1 requested changes`;
  }).pipe(
    // A pull request closed, or gone, while the review ran leaves nothing to do.
    Effect.catchTags({
      PullRequestClosed: (closed) => Effect.fail(new Skip({ reason: closed.message })),
      NotFound: (gone) => Effect.fail(new Skip({ reason: gone.message })),
    }),
  );

// What config.yaml may set for this flow, under settings: or flows.<name>.settings.
const settings = Schema.Struct({
  ...Routing.Settings.fields,
  ...Settings.Labels.fields,
  ...Settings.Base.fields,
  ...Settings.Rules.fields,
  ...Settings.Reviewers.fields,
  ...Settings.MergeHold.fields,
});

const flow = defineFlow({
  // With the label that asks the reviewer App for a review (Settings.reviewLabel).
  labels: Effect.map(
    Effect.all([Settings.declaredLabels, Settings.reviewFlowLabel]),
    ([declared, review]) => [...declared, review],
  ),
  settings,
  trigger,
  concurrency: 1,
  // Its trigger finds only pull requests that ask this persona for a review.
  ownWork: true,
  // Doctor warns when a reviewer this machine acts as doesn't run it.
  doctor: [Review.reviewerCheck],
  // A pull request closed or merged ends the run as superseded.
  stillValid: Review.stillValid,
  workflow,
});

// The GitHub events that can change what its trigger finds, so it wakes in CI
// rather than only on the schedule: a review asked of someone, a pull request
// labelled to ask the reviewer App, and CI finishing, on a base, which wakes
// a run holding a merge, or on a pull request's head, which the reviewer App
// reviews once it's green. Its trigger reads each pull request's phase, so a
// phase event wakes it too.
export default Events.declare(flow, {
  events: [Events.reviewRequested, Events.pullRequestLabelled, Events.ciCompleted],
  readsPhases: true,
});
