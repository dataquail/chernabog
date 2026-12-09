// A fix loop that has spent its rounds starts over once in a fresh session
// before a person is asked (#910): it comments what failed, and the next
// session is a new one, told so. freshAttempts bounds it.

import { defineFlow, Implement, NeedsHuman } from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { effect } from "./effect-test.ts";
import { item, makeFake, PULL, repo, runToEnd, settings, summaryOf } from "./sdk-fakes.ts";

const BRANCH = "auto/issue-3";
const WORKTREE = "/tmp";

// A repo whose fix loops allow `rounds` per session, with a local gate that fails.
const limited = (rounds: number, localGate: ReadonlyArray<string> = []) => ({
  ciJob: true,
  localGate,
  limits: { ...settings.limits, ciRounds: rounds, localGateRounds: rounds },
});

const ciFlow = (firstRound: number) =>
  flowHandle(
    repo,
    "ci",
    defineFlow({
      trigger: Effect.succeed([]),
      workflow: () =>
        Implement.waitForCi(
          PULL,
          WORKTREE,
          { ...Implement.thisRunsSession, branch: BRANCH },
          { firstRound },
        ).pipe(
          Effect.as("green"),
          Effect.catchTags({
            CiTimedOut: (timedOut) => Effect.fail(new NeedsHuman({ reason: timedOut.message })),
            NothingCommitted: (nothing) =>
              Effect.fail(new NeedsHuman({ reason: `nothing committed on ${nothing.branch}` })),
            PushRejected: (rejected) => Effect.fail(new NeedsHuman({ reason: rejected.message })),
          }),
        ),
    }),
  );

const gateFlow = () =>
  flowHandle(
    repo,
    "gate",
    defineFlow({
      trigger: Effect.succeed([]),
      workflow: () => Implement.localGate(WORKTREE, { pullRequest: PULL }).pipe(Effect.as("green")),
    }),
  );

describe("red CI past its rounds", () => {
  effect("starts over in a fresh session, with a comment on what failed, in the round after", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", limited(2));
      fake.merge.ci = { state: "red", failedChecks: ["test"] };

      yield* runToEnd(ciFlow(2), fake, item("pr"));

      const first = fake.requests.find((request) => request.prompt.includes("CI failed"));
      expect(first).toBeDefined();

      // Round 2 is the last of the first session; round 3 opens the fresh one.
      const sessions = fake.requests.map((request) => request.sessionId);
      expect(sessions.length).toBeGreaterThan(1);
      expect(sessions[1]).not.toBe(sessions[0]);
      expect(fake.requests[1]?.prompt).toContain("Starting over in a fresh session");
      expect(fake.requests[1]?.prompt).toContain("CI failed on pull request");
      expect(fake.comments.some((comment) => comment.body.includes("Starting over"))).toBe(true);
    }),
  );

  effect("hands to a person only once the fresh attempt is spent too", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", limited(2));
      fake.merge.ci = { state: "red", failedChecks: ["test"] };

      const finished = yield* runToEnd(ciFlow(1), fake, item("pr"));

      expect(finished.status).toBe("needs-human");
      expect(summaryOf(finished)).toContain("CI is still red after 4 fix attempts, in 2 sessions");
      // Two fixes in the first session, two in the fresh one.
      expect(fake.requests).toHaveLength(4);
      expect(new Set(fake.requests.map((request) => request.sessionId)).size).toBe(2);
      expect(
        fake.comments.filter((comment) => comment.body.includes("Starting over")),
      ).toHaveLength(1);
    }),
  );
});

describe("a local gate past its rounds", () => {
  effect("starts over in a fresh session told what failed, then goes to a person", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", limited(2, ["false"]));

      const finished = yield* runToEnd(gateFlow(), fake, item("pr"));

      expect(finished.status).toBe("needs-human");
      expect(summaryOf(finished)).toContain("the local gate still fails after 4 fix attempts");
      expect(fake.requests).toHaveLength(4);
      expect(new Set(fake.requests.map((request) => request.sessionId)).size).toBe(2);
      expect(fake.requests[2]?.prompt).toContain("Starting over in a fresh session");
      expect(fake.requests[3]?.prompt).not.toContain("Starting over");
      expect(
        fake.comments.filter((comment) => comment.body.includes("Starting over")),
      ).toHaveLength(1);
    }),
  );
});
