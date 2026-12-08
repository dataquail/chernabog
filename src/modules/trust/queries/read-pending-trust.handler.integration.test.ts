import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effectAtHome } from "../../../../test/effect-test.ts";
import { RepoSlug } from "../../../kernel/repo-slug.id.ts";
import { TrustRecordRoot } from "../domain/trust-record/trust-record.root.ts";
import { TrustRecordSpecifications } from "../domain/trust-record/trust-record.specification.ts";
import { TrustRecordsRepository } from "../domain/trust-record/trust-records.repository.ts";
import { ConfigTreeClientFake } from "../infrastructure/clients/config-tree.client-fake.ts";
import { TrustRecordsRepositoryLive } from "../infrastructure/repositories/trust-records.repository-live.ts";
import { readPendingTrustHandler } from "./read-pending-trust.handler.ts";

const repo = RepoSlug.make("dataquail/demo");

const trust = (tree: string) =>
  TrustRecordsRepository.use((records) =>
    records.upsertOne(TrustRecordRoot.make({ repo, tree, at: "2026-10-01T00:00:00.000Z" })),
  );

// trust.json in the scratch home, and the checkout /src/demo's tree "bbbb".
const reading = Layer.mergeAll(
  TrustRecordsRepositoryLive,
  ConfigTreeClientFake({ "/src/demo": "bbbb" }),
);

const read = (path = "/src/demo") => readPendingTrustHandler({ repo, path });

describe("readPendingTrustHandler", () => {
  effectAtHome("is what changed since the tree trusted before, trusting nothing", () =>
    Effect.gen(function* () {
      yield* trust("aaaa");
      const pending = yield* read();

      expect([pending.tree, pending.trusted, pending.changes]).toEqual([
        "bbbb",
        Option.some("aaaa"),
        Option.some("aaaa..bbbb"),
      ]);
      expect(
        Option.map(
          yield* (yield* TrustRecordsRepository).findOne(TrustRecordSpecifications.forRepo(repo)),
          (found) => found.tree,
        ),
      ).toEqual(Option.some("aaaa"));
    }).pipe(Effect.provide(reading)),
  );

  effectAtHome("before a first trust, is everything .chernabog/ holds", () =>
    Effect.gen(function* () {
      const pending = yield* read();

      expect([pending.trusted, pending.changes]).toEqual([
        Option.none(),
        Option.some("first trust of bbbb"),
      ]);
    }).pipe(Effect.provide(reading)),
  );

  effectAtHome("has no changes once the tree there is the one trusted", () =>
    Effect.gen(function* () {
      yield* trust("bbbb");
      const pending = yield* read();

      expect([pending.trusted, pending.changes]).toEqual([Option.some("bbbb"), Option.none()]);
    }).pipe(Effect.provide(reading)),
  );

  effectAtHome("fails when the default branch has no .chernabog/", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(read("/src/elsewhere"));

      expect(failed._tag).toBe("PendingTrustUnreadable");
    }).pipe(Effect.provide(reading)),
  );
});
