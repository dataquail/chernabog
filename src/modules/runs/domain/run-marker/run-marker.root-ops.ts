// The rules a marker keeps. A run holds a name and arguments once: holding it
// again changes nothing while it is held. Once the run ends, each held
// marker is kept, if the run ended in one of its keepOn endings, or released,
// newest first; a release that fails is tried again later, backing off from
// thirty seconds to an hour.

import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { type RunId } from "../../../../kernel/run-id.id.ts";
import { RunMarkerRoot } from "./run-marker.root.ts";

export type Holding = {
  readonly runId: RunId;
  readonly name: string;
  readonly args: Schema.Json;
  readonly keepOn: ReadonlyArray<string>;
};

const FIRST_RETRY = Duration.seconds(30);
const LAST_RETRY = Duration.hours(1);

const printArgs = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

// The arguments as one line of JSON, which tells two holds of a name apart.
const argsText = (args: Schema.Json) => printArgs(args);

// Whether two holds are the same name and arguments of one run.
const same = (left: Holding, right: Holding) =>
  left.runId === right.runId &&
  left.name === right.name &&
  argsText(left.args) === argsText(right.args);

const hold = (holding: Holding, at: string) =>
  RunMarkerRoot.make({
    ...holding,
    keepOn: [...holding.keepOn],
    status: "held",
    heldAt: at,
    attempts: 0,
    lastError: Option.none(),
    nextAttemptAt: Option.none(),
    settledAt: Option.none(),
  });

// The marker to save for a hold: none when the run already holds it, so a
// run that resumes doesn't hold it twice; held anew when it was let go.
const holdAgain = (
  existing: Option.Option<RunMarkerRoot>,
  holding: Holding,
  at: string,
): Option.Option<RunMarkerRoot> =>
  Option.match(existing, {
    onNone: () => Option.some(hold(holding, at)),
    onSome: (found) => {
      if (found.status === "held") {
        return Option.none();
      }

      return Option.some(hold(holding, at));
    },
  });

// The marker that puts back the label its claim took off an issue (core's
// Markers.requeue), released only when the run ends interrupted.
const REQUEUE = "chernabog/requeue";

// The marker of a claim ref a run holds (core's Claims.refMarker), whose
// release deletes the ref only while it still names the run.
const CLAIM_REF = "chernabog/claim-ref";

// Whether the marker stays on this ending. A run that lost its item keeps
// every marker: they are the new holder's now. So does one that ended at a
// park: the run that takes the item up from its record carries on with them,
// as a CI job's next one does, and so does one interrupted by its process's
// stop: the run that repeats its phase uses them again. Two exceptions. A
// park or an interruption lets go of the claim refs its run holds, its item's and any other
// (an epic's), so the run that takes the item up may claim them, in whatever
// process it runs (#709). And the requeue marker is released on an
// interruption alone, so the item's trigger offers it again for that run
// (ADR 23, decision 7); any other ending keeps it, and the label stays off.
const keptOn = (marker: RunMarkerRoot, ending: string) => {
  if (marker.name === REQUEUE) {
    return ending !== "interrupted";
  }

  // A run that lost, parked or was interrupted still lets go of the claims
  // that name it: a claim names its run, so the run that repeats the phase
  // (another id) could not use it. The release deletes only a ref naming
  // this run, so a taker's claim stays.
  if (
    marker.name === CLAIM_REF &&
    (ending === "ended-at-park" || ending === "lost" || ending === "interrupted")
  ) {
    return false;
  }

  return (
    ending === "lost" ||
    ending === "ended-at-park" ||
    ending === "interrupted" ||
    marker.keepOn.includes(ending)
  );
};

// Whether a held marker's release may be tried at `now`.
const isDue = (marker: RunMarkerRoot, now: DateTime.Utc) =>
  marker.status === "held" &&
  Option.match(marker.nextAttemptAt, {
    onNone: () => true,
    onSome: (next) =>
      Option.match(DateTime.make(next), {
        onNone: () => true,
        onSome: (at) => DateTime.isLessThanOrEqualTo(at, now),
      }),
  });

const settled = (marker: RunMarkerRoot, status: "released" | "kept", at: string) =>
  RunMarkerRoot.make({
    ...marker,
    status,
    nextAttemptAt: Option.none(),
    settledAt: Option.some(at),
  });

const released = (marker: RunMarkerRoot, at: string) => settled(marker, "released", at);

const kept = (marker: RunMarkerRoot, at: string) => settled(marker, "kept", at);

const unreleasable = (marker: RunMarkerRoot, reason: string, at: string) =>
  RunMarkerRoot.make({
    ...marker,
    status: "unreleasable",
    lastError: Option.some(reason),
    nextAttemptAt: Option.none(),
    settledAt: Option.some(at),
  });

// How long after its `attempts`th failure a release is tried again.
const backoff = (attempts: number) =>
  Duration.min(Duration.times(FIRST_RETRY, 2 ** Math.max(0, attempts - 1)), LAST_RETRY);

// A release that failed: still held, tried again after a backoff.
const failed = (marker: RunMarkerRoot, reason: string, now: DateTime.Utc) => {
  const attempts = marker.attempts + 1;

  return RunMarkerRoot.make({
    ...marker,
    attempts,
    lastError: Option.some(reason),
    nextAttemptAt: Option.some(DateTime.formatIso(DateTime.addDuration(now, backoff(attempts)))),
  });
};

// A marker once a release of it was tried at `now`: released; unreleasable, when
// the flow can't say how; or still held, to try again, otherwise.
const afterRelease = (
  marker: RunMarkerRoot,
  release: Result.Result<void, { readonly _tag: string; readonly message: string }>,
  now: DateTime.Utc,
) => {
  const at = DateTime.formatIso(now);

  return Result.match(release, {
    onSuccess: () => released(marker, at),
    onFailure: (error) => {
      if (Predicate.isTagged(error, "MarkerUnreleasable")) {
        return unreleasable(marker, error.message, at);
      }

      return failed(marker, error.message, now);
    },
  });
};

// A run's markers newest first, the order they're released in, from the order they were held.
const releaseOrder = (markers: ReadonlyArray<RunMarkerRoot>) => markers.toReversed();

// How long after a run ends the sweep leaves its untried markers to the
// release its ending set off: longer than that reaction takes, a minute at
// most per marker, so the two never release one marker at once.
const SWEEP_GRACE = Duration.minutes(15);

// Whether nothing has tried to release the marker yet: what a run's ending
// releases. A release tried before is the sweep's to try again.
const untried = (marker: RunMarkerRoot) => marker.attempts === 0;

// Whether the sweep may take a held marker of a run that ended at `endedAt`: a
// release tried and failed before, or an untried one whose run ended longer
// than the grace ago, which a crash must have kept its ending from releasing.
const leftToSweep = (marker: RunMarkerRoot, endedAt: Option.Option<string>, now: DateTime.Utc) =>
  !untried(marker) ||
  Option.match(
    Option.flatMap(endedAt, (at) => DateTime.make(at)),
    {
      onNone: () => true,
      onSome: (ended) =>
        DateTime.isLessThanOrEqualTo(DateTime.addDuration(ended, SWEEP_GRACE), now),
    },
  );

export const RunMarkerRootOps = {
  SWEEP_GRACE,
  leftToSweep,
  untried,
  argsText,
  same,
  hold,
  holdAgain,
  keptOn,
  isDue,
  released,
  kept,
  unreleasable,
  backoff,
  failed,
  afterRelease,
  releaseOrder,
};
