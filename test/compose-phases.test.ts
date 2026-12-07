// What the catalogue declares of phases, the phases each source reads and each
// block records, and the check across a repo's flows that goes by them: a
// phase read that no flow records, or recorded where nothing reads it though a
// source the SDK has would (docs/run-progress/handoffs.md, question 8).

import { Compose, Ledger, Phase, type PhaseRecord, Phases, PhaseWriter } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  ADDRESS_REVIEW_DOCUMENT,
  documentOf,
  EPIC_DOCUMENT,
  HUMAN_INITIATED_DOCUMENT,
  IMPLEMENT_DOCUMENT,
  PLAN_DOCUMENT,
  POST_MERGE_DOCUMENT,
  RE_REVIEW_DOCUMENT,
  RESOLVE_CONFLICTS_DOCUMENT,
  REVIEW_DOCUMENT,
} from "./compose-harness.ts";
import { PARKING_DOCUMENT } from "./organism-park-harness.ts";

const implement = documentOf(IMPLEMENT_DOCUMENT);
const review = documentOf(REVIEW_DOCUMENT);
const reReview = documentOf(RE_REVIEW_DOCUMENT);
const addressReview = documentOf(ADDRESS_REVIEW_DOCUMENT);
const resolveConflicts = documentOf(RESOLVE_CONFLICTS_DOCUMENT);
const postMerge = documentOf(POST_MERGE_DOCUMENT);
const humanInitiated = documentOf(HUMAN_INITIATED_DOCUMENT);
const plan = documentOf(PLAN_DOCUMENT);
const epic = documentOf(EPIC_DOCUMENT);

// Every recipe, as a repo with all of them enabled has them.
const everyRecipe = [
  implement,
  review,
  reReview,
  addressReview,
  resolveConflicts,
  postMerge,
  humanInitiated,
  plan,
  epic,
];

// The post-merge document with its recording step, merged.markWatched, as given.
const MARK_WATCHED = `  - id: watching
    use: merged.markWatched
    in: { pr: trigger.pr, sha: trigger.sha, base: trigger.base }
`;

const postMergeWith = (replacement: string) => {
  expect(POST_MERGE_DOCUMENT).toContain(MARK_WATCHED);

  return documentOf(POST_MERGE_DOCUMENT.replace(MARK_WATCHED, replacement));
};

const others = everyRecipe.filter((each) => each !== postMerge);

const catalogue = Schema.decodeUnknownSync(
  Schema.Struct({
    blocks: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        records: Schema.optionalKey(Schema.Json),
        recordsInput: Schema.optionalKey(Schema.Json),
        wakeReads: Schema.optionalKey(Schema.Json),
      }),
    ),
    sources: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        reads: Schema.optionalKey(Schema.Json),
        reconciles: Schema.optionalKey(Schema.Json),
      }),
    ),
  }),
)(Compose.describe());

const blockNamed = (name: string) => catalogue.blocks.find((block) => block.name === name);

const sourceNamed = (name: string) => catalogue.sources.find((source) => source.name === name);

describe("the catalogue's phases", () => {
  test("names the SDK's phases by kind of item", () => {
    expect(Phases.PHASES.pullRequest.changesAsked).toBe("changes-asked");
    expect(Phases.phasesOf("epic")).toEqual(["waiting", "finished", "with-person", "handed-back"]);
  });

  test("lists what each block records, and on which outcome", () => {
    expect(blockNamed("review.round")?.records).toEqual([
      { item: "pull-request", phase: "changes-asked", on: "changes" },
      { item: "pull-request", phase: "approved", on: "approve" },
    ]);

    // It holds a merge on a red base in its run, recording nothing.
    expect(blockNamed("pr.land")?.records).toEqual([]);

    expect(blockNamed("issue.handOff")?.records).toEqual([
      { item: "pull-request", phase: "review-asked" },
      { item: "pull-request", phase: "draft" },
      { item: "issue", phase: "handed-off" },
    ]);

    expect(blockNamed("merged.markWatched")?.records).toEqual([
      { item: "pull-request", phase: "watched" },
    ]);

    // It reads push CI once; the organism's park records the wait.
    expect(blockNamed("merged.readCi")?.records).toEqual([]);

    expect(blockNamed("worktree.prepare")?.records).toEqual([]);
  });

  test("lists what each source reads and reconciles", () => {
    expect(sourceNamed("review.requested")?.reads).toEqual([
      { item: "pull-request", phases: ["review-asked", "draft", "ready-for-person", "none"] },
    ]);

    expect(sourceNamed("review.changesRequested")).toMatchObject({
      reads: [{ item: "pull-request", phases: ["changes-asked"] }],
      reconciles: [
        {
          item: "pull-request",
          from: [
            "review-asked",
            "review-asked-again",
            "approved",
            "draft",
            "ready-for-person",
            "awaiting-fix-ci",
            "handed-back",
          ],
          to: "changes-asked",
        },
      ],
    });

    expect(sourceNamed("review.requestedAgain")).toMatchObject({
      reads: [{ item: "pull-request", phases: ["review-asked-again"] }],
      reconciles: [
        {
          item: "pull-request",
          from: [
            "review-asked",
            "changes-asked",
            "approved",
            "draft",
            "ready-for-person",
            "handed-back",
          ],
          to: "review-asked-again",
        },
      ],
    });

    expect(sourceNamed("pr.mergedRecently")?.reads).toEqual([
      { item: "pull-request", phases: ["watched"] },
    ]);

    expect(sourceNamed("issues.queued")?.reads).toEqual([]);
  });

  test("lists what a park's expiry records, which no wake reads", () => {
    expect(blockNamed("pr.stillDraft")).toMatchObject({
      records: [{ item: "issue", phase: "ready-timed-out" }],
    });
  });

  test("says progress.advance records the phase its document names", () => {
    expect(blockNamed("progress.advance")).toMatchObject({
      records: [],
      recordsInput: "phase",
    });
  });
});

describe("Compose.progressOf", () => {
  test("gathers what a document's sources and blocks read and record, deep in branches too", () => {
    const progress = Compose.progressOf(postMerge);

    // Its park on the merge commit's CI, deep in a branch, too.
    const park = {
      flow: "post-merge",
      item: "pull-request" as const,
      phase: "awaiting-merge-ci",
      by: "park",
    };

    expect(progress.reads).toEqual([
      park,
      { flow: "post-merge", item: "pull-request", phase: "watched", by: "pr.mergedRecently" },
    ]);

    expect(progress.records).toEqual([
      { flow: "post-merge", item: "pull-request", phase: "watched", by: "merged.markWatched" },
      park,
    ]);

    expect(Compose.progressOf(review).records).toContainEqual({
      flow: "review",
      item: "pull-request",
      phase: "approved",
      by: "review.round",
    });
  });

  // ADR 25, decision 11: a park records its phase, and the run that takes it
  // up reads it.
  test("takes an organism's park as recording and reading its phase on the subject's item", () => {
    const parking = Compose.progressOf(documentOf(PARKING_DOCUMENT));
    const park = { flow: "implement", item: "issue" as const, phase: "checks-pending", by: "park" };

    expect(parking.records).toContainEqual(park);
    expect(parking.reads).toContainEqual(park);
  });

  test("takes a team's own progress.advance on the item its subject is", () => {
    const advanced = postMergeWith(`  - id: watching
    use: progress.advance
    with: { phase: watched }
`);

    expect(Compose.progressOf(advanced).records).toContainEqual({
      flow: "post-merge",
      item: "pull-request",
      phase: "watched",
      by: "progress.advance",
    });
  });
});

describe("Compose.phaseGaps", () => {
  test("finds no phase read that nothing records across every recipe", () => {
    expect(Compose.phaseGaps(everyRecipe)).toEqual([]);
  });

  test("warns when a scenario document's recording step is removed", () => {
    const sabotaged = postMergeWith("");

    expect(Compose.check(sabotaged)).toEqual([]);

    expect(Compose.phaseGaps([...others, sabotaged])).toEqual([
      {
        gap: "unrecorded",
        item: "pull-request",
        phase: "watched",
        certain: true,
        message:
          "pr.mergedRecently in post-merge reads the pull-request phase watched, but no flow records it: merged.markWatched records it",
      },
    ]);
  });

  test("takes a team's own step that records the phase in place of the block", () => {
    const advanced = postMergeWith(`  - id: watching
    use: progress.advance
    with: { phase: watched }
`);

    expect(Compose.check(advanced)).toEqual([]);
    expect(Compose.phaseGaps([...others, advanced])).toEqual([]);
  });

  test("warns when a phase is recorded but no flow has the source that reads it", () => {
    expect(Compose.phaseGaps([implement])).toEqual([
      {
        gap: "unread",
        item: "pull-request",
        phase: "draft",
        certain: true,
        message:
          "issue.handOff in implement records the pull-request phase draft, but no flow reads it: review.requested reads it",
      },
      {
        gap: "unread",
        item: "pull-request",
        phase: "review-asked",
        certain: true,
        message:
          "issue.handOff and issue.handOffAdopted in implement record the pull-request phase review-asked, but no flow reads it: review.requested and review.waitingElsewhere read it",
      },
    ]);
  });

  test("needs nothing recorded for a source that also finds items with no record", () => {
    // review.requested takes a pull request a person opened, which has none.
    expect(Compose.phaseGaps([review])).toEqual([
      {
        gap: "unread",
        item: "pull-request",
        phase: "changes-asked",
        certain: true,
        message:
          "review.round in review records the pull-request phase changes-asked, but no flow reads it: review.changesRequested reads it",
      },
    ]);
  });

  test("allows a phase recorded for status, which no source reads", () => {
    const gaps = Compose.phaseGaps(everyRecipe);

    expect(gaps.some((gap) => gap.phase === "handed-off" || gap.phase === "draft")).toBe(false);

    const teams = postMergeWith(`${MARK_WATCHED}  - id: triaged
    use: progress.advance
    with: { phase: triaged }
`);

    expect(Compose.phaseGaps([...others, teams])).toEqual([]);
  });

  test("can't tell, rather than warns, when a flow without a document declares nothing", () => {
    const sabotaged = postMergeWith("");

    expect(Compose.phaseGaps([...others, sabotaged], ["watch-merges"])).toEqual([
      {
        gap: "unrecorded",
        item: "pull-request",
        phase: "watched",
        certain: false,
        message:
          "pr.mergedRecently in post-merge reads the pull-request phase watched, but no flow records it: merged.markWatched records it; watch-merges has no document and declares nothing, so it may",
      },
    ]);
  });

  test("suggests the nearest phase recorded to one read that nothing records", () => {
    const misnamed = postMergeWith(`  - id: watching
    use: progress.advance
    with: { phase: watchd }
`);

    // A phase the SDK has is refused in the document itself; this one passes
    // the check across flows only because no source reads it.
    expect(Compose.phaseGaps([...others, misnamed]).map((gap) => gap.message)).toEqual([
      "pr.mergedRecently in post-merge reads the pull-request phase watched, but no flow records it: merged.markWatched records it; did you mean watchd, which post-merge records?",
    ]);
  });
});

describe("Compose.check of progress.advance", () => {
  const advancing = (phase: string) =>
    postMergeWith(`  - id: watching
    use: progress.advance
    with: { phase: ${phase} }
`);

  test("takes a team's own phase, and the SDK's", () => {
    expect(Compose.check(advancing("triaged"))).toEqual([]);
    expect(Compose.check(advancing("watched"))).toEqual([]);
  });

  test("suggests the SDK's phase nearest to a misspelled one", () => {
    expect(Compose.check(advancing("wached"))).toEqual([
      {
        path: "steps[0].with.phase",
        message:
          "wached is a pull-request phase so close to one of the SDK's that it reads as a slip: did you mean watched? A team's own phase needs a name of its own",
      },
    ]);
  });

  test("refuses what isn't a phase's name", () => {
    expect(Compose.check(advancing('"Ready To Go"'))).toEqual([
      {
        path: "steps[0].with.phase",
        message: "must be a phase's name: lower-case words joined by hyphens, such as triaged",
      },
    ]);
  });

  test("wants the phase under with", () => {
    const wired = documentOf(
      POST_MERGE_DOCUMENT.replace(
        MARK_WATCHED,
        `  - id: watching
    use: progress.advance
    in: { phase: trigger.sha }
`,
      ),
    );

    expect(Compose.check(wired).map((problem) => problem.path)).toContain("steps[0].in.phase");
  });
});

// The ledger's check and the compiler's go by one catalogue of the SDK's
// phases, by name and kind of item (Phases.misplacedOn), so they can't
// disagree: what a document may record, a run of it may, and the other way.
describe("one catalogue, for the compiler and the ledger", () => {
  const ITEMS = { issue: "issue-3", "pull-request": "pr-7", epic: "epic-3" } as const;

  // A run's record of `phase`, as a run writes it: by a run's id.
  const asRun = (phase: string): PhaseRecord => ({
    phase: Schema.decodeSync(Phase)(phase),
    from: Option.none(),
    by: Schema.decodeSync(PhaseWriter)("00000000-0000-4000-8000-000000000001"),
    version: "v1",
    at: DateTime.makeUnsafe(0),
    data: Option.none(),
    blobs: [],
  });

  const anomaly = (item: Phases.ItemKind, phase: string) =>
    Option.map(Ledger.anomalyIn([], ITEMS[item], asRun(phase)), (found) => found.why);

  test("every phase each recipe's document records, and each source reconciles, passes both", () => {
    for (const document of everyRecipe) {
      expect(Compose.check(document)).toEqual([]);

      for (const recorded of Compose.progressOf(document).records) {
        expect([document.flow, recorded.phase, anomaly(recorded.item, recorded.phase)]).toEqual([
          document.flow,
          recorded.phase,
          Option.none(),
        ]);
      }
    }

    expect(Compose.phaseGaps(everyRecipe).filter((gap) => gap.gap === "misplaced")).toEqual([]);
  });

  test("refuses, in both, another kind's phase that a document records", () => {
    const advanced = postMergeWith(`  - id: watching
    use: progress.advance
    with: { phase: waiting }
`);

    expect(Compose.check(advanced).map((problem) => problem.message)).toContain(
      "waiting isn't a phase of a pull-request, so a run of this flow can't record it",
    );
    expect(Compose.phaseGaps([...others, advanced]).map((gap) => gap.gap)).toContain("misplaced");
    expect(anomaly("pull-request", "waiting")).toEqual(
      Option.some("waiting isn't a phase of a pull-request"),
    );
  });

  test("takes a wait for CI, and a later round's, on its own kind of item alone", () => {
    expect(Phases.misplacedOn("issue", "awaiting-ci-3")).toEqual(Option.none());
    expect(anomaly("issue", "awaiting-ci")).toEqual(Option.none());
    expect(Phases.misplacedOn("issue", "awaiting-adopted-ci-2")).toEqual(Option.none());
    expect(Phases.misplacedOn("pull-request", "awaiting-fix-ci-3")).toEqual(Option.none());
    expect(anomaly("pull-request", "awaiting-fix-ci")).toEqual(Option.none());

    // No two park sites share a phase, so none is two kinds' (#566).
    expect(Phases.misplacedOn("pull-request", "awaiting-ci")).toEqual(
      Option.some("awaiting-ci isn't a phase of a pull-request"),
    );
    expect(Phases.misplacedOn("issue", "awaiting-fix-ci-2")).toEqual(
      Option.some("awaiting-fix-ci-2 isn't a phase of an issue"),
    );
    expect(Phases.misplacedOn("epic", "awaiting-ci")).toEqual(
      Option.some("awaiting-ci isn't a phase of an epic"),
    );
  });
});
