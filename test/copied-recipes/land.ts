// Merges the persona's own auto:ship pull requests that the team's reviewer
// App approved. The App reviews but never merges, since it may change
// nothing but phase records (#477), so the author lands what it approved:
// once the pull request's record says the App approved its current head,
// through PullRequest.merge's checks, holding while CI on the base is red or
// checks are pending. A person reviewer's approval isn't this flow's: their
// review run merges it, as before.
//
// This file is chernabog's land recipe, and this repo's to change:
// `chernabog recipes diff` shows how it differs from the recipe's current
// version. The names of its steps ("ships-pr-7", "conflicts-pr-7") are the
// keys a run in flight resumes by, so renaming one restarts that step.

import {
  activity,
  defineFlow,
  Events,
  GitHub,
  PullRequest,
  Repo,
  reportAs,
  Review,
  Settings,
  Skip,
  type WorkItem,
} from "@chernabog/sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The persona's pull requests the reviewer App approved, and the merges its
// own runs held, once the base is green again or the hold lasted past
// mergeHoldTimeout.
const trigger = Effect.gen(function* () {
  return [
    ...(yield* PullRequest.approvedToLand),
    ...(yield* PullRequest.heldMerges(
      (key, pullRequest) => key === PullRequest.landKey(pullRequest),
    )),
  ];
}).pipe(reportAs("trigger"));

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

// Merges it when that's safe. A layer of a stack waits for the layer below,
// which its epic run lands; one refused because it conflicts with its base
// is left to resolve-conflicts, which merges the base in and asks the
// reviewer again; any other refusal goes to a person.
const land = (pullRequest: number) =>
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
    // A merge an earlier run held, which a CI job ended on: take it up.
    const held = PullRequest.resumingMerge(item);

    if (Option.isSome(held)) {
      return yield* land(held.value);
    }

    return yield* land((yield* Review.pullRequestOf(item)).pullRequest);
  }).pipe(
    // A pull request closed, or gone, meanwhile leaves nothing to do.
    Effect.catchTags({
      PullRequestClosed: (closed) => Effect.fail(new Skip({ reason: closed.message })),
      NotFound: (gone) => Effect.fail(new Skip({ reason: gone.message })),
    }),
  );

// What config.yaml may set for this flow, under settings: or flows.<name>.settings.
const settings = Schema.Struct({
  ...Settings.Labels.fields,
  ...Settings.Base.fields,
  ...Settings.Reviewers.fields,
  ...Settings.MergeHold.fields,
});

const flow = defineFlow({
  labels: Settings.declaredLabels,
  settings,
  trigger,
  concurrency: 1,
  // Its trigger finds only pull requests this persona opened.
  ownWork: true,
  // A pull request closed or merged ends the run as superseded.
  stillValid: Review.stillValid,
  workflow,
});

// What wakes it in CI: the App's approval is a phase event, and CI finishing
// on a base wakes a merge it held.
export default Events.declare(flow, {
  events: [Events.ciCompleted],
  readsPhases: true,
});
