// Every park site records a phase of its own (ADR 21, decision 4, as #557
// amended it): a park is a phase boundary, so the phase alone says where the
// run that takes the item up starts. The catalogue of park sites
// (Phases.PARKS) names each, and these tests hold the recipes' waits to it,
// and the documents' blocks, which park no more, clear of it: no two sites
// share a phase.

import { Compose, Implement, Phases, Plan, Review } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const ISSUE = 3;
const PULL = 7;

const parkPhases: ReadonlyArray<string> = Phases.PARKS.map((site) => site.phase);

// The phase a wait for CI's constructor parks on, in `round`.
const ciPhase = (wait: Implement.CiWait, round: number) =>
  Option.getOrThrow(Option.fromUndefinedOr(wait.park))(round).phase;

describe("the park sites' catalogue", () => {
  test("no two park sites record the same phase", () => {
    expect(new Set(parkPhases).size).toBe(parkPhases.length);
  });

  test("no site's later round is another site's phase", () => {
    for (const site of Phases.PARKS) {
      for (const other of Phases.PARKS) {
        if (site !== other) {
          expect(Phases.declaredAs(`${site.phase}-2`)).not.toBe(other.phase);
        }
      }
    }
  });

  test("each park site's phase is one of its item's kind", () => {
    for (const site of Phases.PARKS) {
      expect(Phases.misplacedOn(site.item, site.phase)).toEqual(Option.none());
    }
  });

  test("implement's two waits for CI park on phases of their own", () => {
    expect(ciPhase(Implement.parkOnIssue(ISSUE), 1)).toBe(Phases.PHASES.issue.awaitingCi);
    expect(ciPhase(Implement.parkOnAdopted(ISSUE, PULL), 1)).toBe(
      Phases.PHASES.issue.awaitingAdoptedCi,
    );
    expect(ciPhase(Implement.parkOnAdopted(ISSUE, PULL), 2)).toBe("awaiting-adopted-ci-2");
  });

  test("each recipe's wait records its own site's phase", () => {
    const recipes = [
      ciPhase(Implement.parkOnIssue(ISSUE), 1),
      ciPhase(Implement.parkOnAdopted(ISSUE, PULL), 1),
      ciPhase(Review.parkOnPullRequest(PULL), 1),
      Plan.answerParking(ISSUE, 1, "1 day").phase,
    ];

    expect(new Set(recipes).size).toBe(recipes.length);

    for (const phase of recipes) {
      expect(parkPhases).toContain(Phases.declaredAs(phase));
    }
  });

  test("address-review's wait on its fix's CI is not implement's", () => {
    expect(ciPhase(Review.parkOnPullRequest(PULL), 1)).toBe(
      Phases.PHASES.pullRequest.awaitingFixCi,
    );
    expect(ciPhase(Review.parkOnPullRequest(PULL), 3)).toBe("awaiting-fix-ci-3");
  });

  // Blocks that write a park's phase without parking, each with why: they are
  // not a second site, since the phase still says where the next run starts
  // (ADR 21, decision 4: no two park sites share a phase).
  // - plan.propose records the spec proposed with the plan as a blob, before
  //   plan.awaitAnswer's wait, which carries that plan on (#563).
  const RECORDS_WITHOUT_PARKING: ReadonlyArray<{ readonly block: string; readonly phase: string }> =
    [
      { block: "plan.propose", phase: Phases.PHASES.issue.proposed },
      // What the epic organism's round kept, which its park joins.
      { block: "epic.recordWaiting", phase: Phases.PHASES.epic.waiting },
    ];

  // The block a site names in its parentheses, before any note on the
  // organism that parks there too.
  const siteBlock = (site: Phases.ParkSite) =>
    /\(([\w.]+)(?:;[^)]*)?\)$/.exec(site.site)?.[1] ?? site.site;

  // A block parks no more where an organism can park instead (ADR 25,
  // decision 11), and a block that recorded another site's phase would be a
  // second site. Those that still wait on a person or between an epic's
  // rounds are the sites the catalogue names.
  test("a block records only its own park site's phase, or one it writes without parking", () => {
    const described = Schema.decodeUnknownSync(
      Schema.Struct({
        blocks: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            records: Schema.optionalKey(
              Schema.Array(Schema.Struct({ item: Schema.String, phase: Schema.String })),
            ),
          }),
        ),
      }),
    )(Compose.describe());

    const recording = described.blocks.flatMap((block) =>
      (block.records ?? [])
        .filter((recorded) => parkPhases.includes(recorded.phase))
        .map((recorded) => ({ block: block.name, phase: recorded.phase })),
    );

    const ownSites = Phases.PARKS.map((site) => ({ block: siteBlock(site), phase: site.phase }));

    for (const recorded of recording) {
      expect([...ownSites, ...RECORDS_WITHOUT_PARKING]).toContainEqual(recorded);
    }

    expect(recording.map((recorded) => recorded.block).toSorted()).toEqual([
      "epic.park",
      "epic.recordWaiting",
      "plan.propose",
      "pr.awaitReady",
    ]);
  });
});
