import { describe, expect, test } from "bun:test";

import { type SnapshotEntry, snapshotVerdict } from "./snapshot.value-object.ts";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-09T12:00:00Z");

const entry = (name: string, hoursAgo: number): SnapshotEntry => ({
  name,
  path: `/home/snapshots/${name}`,
  usedAt: NOW - hoursAgo * HOUR,
});

const nothingInUse = new Set<string>();

describe("snapshotVerdict", () => {
  test("removes a snapshot nothing uses that wasn't used for over a day", () => {
    expect(snapshotVerdict(entry("abc", 25), nothingInUse, NOW)).toEqual({ remove: true });
  });

  test("keeps one used within the last day", () => {
    expect(snapshotVerdict(entry("abc", 23), nothingInUse, NOW)).toEqual({
      remove: false,
      reason: "it was used within the last day",
    });
  });

  test("keeps one a loaded repo or a run in flight uses, however old", () => {
    expect(snapshotVerdict(entry("abc", 24 * 30), new Set(["abc"]), NOW)).toEqual({
      remove: false,
      reason: "a loaded repo or a run in flight uses it",
    });
  });

  test("removes a half-made one past an hour, and keeps one being made", () => {
    expect(snapshotVerdict(entry("abc.partial-x1", 2), nothingInUse, NOW)).toEqual({
      remove: true,
    });
    expect(snapshotVerdict(entry("abc.partial-x1", 0.5), new Set(["abc"]), NOW)).toEqual({
      remove: false,
      reason: "it is being made",
    });
  });
});
