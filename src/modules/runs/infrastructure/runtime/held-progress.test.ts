// A Progress that holds its writes (#809): it keeps the contract every adapter
// keeps, over records it never writes beneath.

import { Phase, PhaseWriter } from "@chernabog/core";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { effect } from "../../../../../test/effect-test.ts";
import { progressContract } from "../../../../../test/progress-contract.ts";
import { progressFake, progressStore } from "../../../../../test/progress-fake.ts";
import { holdingWrites, samePlannedWork } from "./held-progress.ts";

progressContract("a plan's held writes", Effect.map(progressFake, holdingWrites));

const HANDED_BACK = Schema.decodeSync(Phase)("handed-back");
const WITH_PERSON = Schema.decodeSync(Phase)("with-person");
const OBSERVER = Schema.decodeSync(PhaseWriter)("observer:handed-back");
const RUN = Schema.decodeSync(PhaseWriter)("run-1");

describe("holdingWrites", () => {
  effect("reads what it held, and writes nothing to the records beneath", () =>
    Effect.gen(function* () {
      const store = progressStore({ checked: false });
      store.seed("issue-186", WITH_PERSON, RUN);
      const progress = holdingWrites(store.service);

      const found = yield* progress.read("issue-186");
      yield* progress.advance("issue-186", { from: found, to: HANDED_BACK, by: OBSERVER });

      const read = yield* progress.read("issue-186");
      const all = yield* progress.readAll;

      yield* Effect.sync(() => {
        expect(Option.getOrUndefined(Option.map(read, (record) => record.phase))).toBe(HANDED_BACK);
        expect(all.get("issue-186")?.phase).toBe(HANDED_BACK);
        expect(store.phases()).toEqual({ "issue-186": "with-person" });
      });
    }),
  );

  effect("reads an item it holds nothing for from beneath", () =>
    Effect.gen(function* () {
      const store = progressStore({ checked: false });
      store.seed("pr-7", WITH_PERSON, RUN);
      const progress = holdingWrites(store.service);

      yield* progress.advance("issue-1", { from: Option.none(), to: HANDED_BACK, by: OBSERVER });
      const all = yield* progress.readAll;

      yield* Effect.sync(() => {
        expect([...all].map(([item, record]) => [item, record.phase])).toEqual([
          ["pr-7", "with-person"],
          ["issue-1", "handed-back"],
        ]);
      });
    }),
  );
});

describe("samePlannedWork", () => {
  test("is the same key, or a held key's item and phase under a written version", () => {
    expect(
      [
        ["pr-7-changes-asked-1a2b3c4", "pr-7-changes-asked-1a2b3c4"],
        ["pr-7-changes-asked-1a2b3c4", "pr-7-changes-asked-held-1"],
        ["pr-7-changes-asked-1a2b3c4", "pr-7-changes-asked-held-12"],
        ["issue-186", "issue-186"],
      ].map(([found = "", planned = ""]) => samePlannedWork(found, planned)),
    ).toEqual([true, true, true, true]);
  });

  test("is not another phase, item or version, nor a key no held record made", () => {
    expect(
      [
        ["pr-7-approved-1a2b3c4", "pr-7-changes-asked-held-1"],
        ["pr-77-changes-asked-1a2b3c4", "pr-7-changes-asked-held-1"],
        ["pr-7-changes-asked-9f8e7d6", "pr-7-changes-asked-1a2b3c4"],
        ["pr-7-changes-asked-held-2", "pr-7-changes-asked-held-1"],
      ].map(([found = "", planned = ""]) => samePlannedWork(found, planned)),
    ).toEqual([false, false, false, false]);
  });
});
