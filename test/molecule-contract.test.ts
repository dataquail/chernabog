// What a change to a molecule's contract does to its callers (ADR 25,
// decision 7): within a major it may grow, never break.

import { Molecules } from "@chernabog/sdk";
import { describe, expect, test } from "bun:test";

const CONTRACT: Molecules.RecordedContract = {
  about: "Publishes the change.",
  inputs: {
    worktree: { kind: "WorktreePath", type: 'In<"gate.local">["worktree"]' },
  },
  outcomes: { opened: "the pull request" },
  mustRoute: [],
  raises: ["NeedsHuman", "StepFailed"],
  stepNames: ["gate", "push"],
  before: [],
  needs: [],
  opens: ["hand-off"],
  opensOn: {},
  closes: [],
  closesOn: {},
  suits: ["issue"],
  waits: false,
  records: [],
};

const changes = (now: Partial<Molecules.RecordedContract>) =>
  Molecules.contractChanges(CONTRACT, { ...CONTRACT, ...now });

describe("a molecule's contract within a major", () => {
  test("unchanged, says nothing", () => {
    expect(changes({})).toEqual({ breaking: [], growth: [] });
  });

  test("breaks a caller by what it asks more of, or gives less of", () => {
    expect(
      changes({
        inputs: {
          ...CONTRACT.inputs,
          lane: { kind: "LaneId", type: 'In<"pr.open">["lane"]' },
        },
        outcomes: {},
        raises: ["CiTimedOut", "NeedsHuman", "StepFailed"],
        stepNames: ["gate", "pushed"],
        opens: ["hand-off", "ask-questions"],
        suits: [],
        waits: true,
      }).breaking,
    ).toEqual([
      "input lane added",
      "outcome opened removed",
      "it raises CiTimedOut, which its callers must say the meaning of",
      "it now leaves ask-questions to do",
      "it no longer suits issue",
      "it now waits",
      "its step names changed, from gate, push to gate, pushed",
    ]);
  });

  test("breaks a caller by claiming otherwise, a record from before claims claiming nothing", () => {
    expect(changes({ claims: "issue" }).breaking).toEqual([
      "what it claims changed, from none to issue",
    ]);
    expect(
      Molecules.contractChanges(
        { ...CONTRACT, claims: "issue" },
        {
          ...CONTRACT,
          claims: "issue keeps on failed",
        },
      ).breaking,
    ).toEqual(["what it claims changed, from issue to issue keeps on failed"]);
  });

  test("grows by an input a caller needn't wire, or one it no longer must", () => {
    const session = {
      kind: "AgentSession",
      type: 'In<"gate.local">["session"]',
      optional: true,
    } as const;

    expect(changes({ inputs: { ...CONTRACT.inputs, session } })).toEqual({
      breaking: [],
      growth: ["optional input session added"],
    });
    expect(
      changes({ inputs: { worktree: { ...CONTRACT.inputs.worktree, optional: true } } }),
    ).toEqual({ breaking: [], growth: ["input worktree is now optional"] });
  });

  test("breaks a caller by an input it must now wire", () => {
    const was: Molecules.RecordedContract = {
      ...CONTRACT,
      inputs: { worktree: { ...CONTRACT.inputs.worktree, optional: true } },
    };

    expect(Molecules.contractChanges(was, CONTRACT).breaking).toEqual([
      "input worktree is now required",
    ]);
  });

  test("breaks a caller by an input of another type", () => {
    expect(
      changes({
        inputs: { worktree: { kind: "WorktreePath", type: 'In<"pr.open">["worktree"]' } },
      }).breaking,
    ).toEqual(["input worktree's type changed"]);
  });

  test("grows by an outcome a caller needn't route, and by asking less", () => {
    expect(
      changes({
        outcomes: { ...CONTRACT.outcomes, pending: "nothing yet" },
        raises: ["NeedsHuman"],
        opens: [],
        closes: ["hand-off"],
        about: "Publishes the agent's change.",
      }),
    ).toEqual({
      breaking: [],
      growth: [
        "outcome pending added, which falls through where a caller doesn't route it",
        "it no longer raises StepFailed",
        "it no longer leaves hand-off to do",
        "it now does hand-off",
        "it is described differently",
      ],
    });
  });

  test("breaks a caller by an outcome it must route", () => {
    expect(
      changes({
        outcomes: { ...CONTRACT.outcomes, pending: "nothing yet" },
        mustRoute: ["pending"],
      }).breaking,
    ).toEqual(["outcome pending must now be routed"]);
  });
});
