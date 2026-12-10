import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { effect } from "../../../../test/effect-test.ts";
import { DispatchedEvents, RecordedEvents } from "../../../../test/events.ts";
import { RepoSlug } from "../../../kernel/repo-slug.id.ts";
import { type MergedPullRequest } from "../domain/domain-services/auto-trust.domain-service.ts";
import { type ConfigHistory } from "../domain/ports/clients/config-tree.client.ts";
import { TrustRecordRoot } from "../domain/trust-record/trust-record.root.ts";
import { TrustRecordSpecifications } from "../domain/trust-record/trust-record.specification.ts";
import { TrustRecordsRepository } from "../domain/trust-record/trust-records.repository.ts";
import { ConfigTreeClientFake } from "../infrastructure/clients/config-tree.client-fake.ts";
import { MergeEvidenceClientFake } from "../infrastructure/clients/merge-evidence.client-fake.ts";
import { TrustRecordsRepositoryFake } from "../infrastructure/repositories/trust-records.repository-fake.ts";
import { autoTrustRepoHandler } from "./auto-trust-repo.handler.ts";

const repo = RepoSlug.make("dataquail/demo");

const target = {
  repo,
  path: "/src/demo",
  enabled: true,
  personas: ["alice", "bob"],
  shipLabel: "auto:ship",
};

const trustedBefore = TrustRecordRoot.make({
  repo,
  tree: "aaaa",
  at: "2026-10-01T00:00:00.000Z",
  commit: Option.some("c0"),
});

const sdkOnly: ConfigHistory = {
  commits: ["c1"],
  changedPaths: ["packages/sdk/src/a.ts"],
  packagePaths: ["packages/sdk"],
};

const merged: MergedPullRequest = {
  number: 7,
  mergeCommit: "c1",
  mergedBy: "alice",
  labels: ["auto:ship"],
  approvedBy: ["bob"],
};

const world = (options: {
  readonly records?: ReadonlyArray<TrustRecordRoot>;
  readonly history?: ConfigHistory;
  readonly pulls?: Readonly<Record<string, ReadonlyArray<MergedPullRequest>>>;
}) =>
  Layer.mergeAll(
    RecordedEvents,
    ConfigTreeClientFake(
      { "/src/demo": "bbbb" },
      { commit: "c1", since: { c0: options.history ?? sdkOnly } },
    ),
    MergeEvidenceClientFake(options.pulls ?? { c1: [merged] }),
    TrustRecordsRepositoryFake(options.records ?? [trustedBefore]),
  );

const saved = Effect.gen(function* () {
  return yield* (yield* TrustRecordsRepository).findOne(TrustRecordSpecifications.forRepo(repo));
});

describe("autoTrustRepoHandler", () => {
  effect(
    "trusts a tree that changed only a fromRepo package, merged and approved by personas",
    () =>
      Effect.gen(function* () {
        const outcome = yield* autoTrustRepoHandler(target);

        expect([outcome.trusted, outcome.tree]).toEqual([true, "bbbb"]);

        const record = Option.getOrThrow(yield* saved);
        expect([record.tree, record.commit]).toEqual(["bbbb", Option.some("c1")]);
        expect(Option.getOrElse(record.automatic, () => "")).toContain("packages/sdk");

        const events = yield* DispatchedEvents;
        expect(events.filter(Predicate.isTagged("RepoTrusted"))).toHaveLength(1);
      }).pipe(Effect.provide(world({}))),
  );

  const stays = (
    name: string,
    options: Parameters<typeof world>[0],
    reason: RegExp,
    extra = {},
  ) => {
    effect(name, () =>
      Effect.gen(function* () {
        const outcome = yield* autoTrustRepoHandler({ ...target, ...extra });

        expect(outcome.trusted).toBe(false);
        expect(Option.getOrElse(outcome.reason, () => "")).toMatch(reason);
        expect(Option.getOrThrow(yield* saved).tree).toBe("aaaa");
        expect(yield* DispatchedEvents).toEqual([]);
      }).pipe(Effect.provide(world(options))),
    );
  };

  stays("waits for a person when the repo hasn't opted in", {}, /autoTrust/, { enabled: false });

  stays(
    "waits when the trusted record names no commit to compare with",
    { records: [TrustRecordRoot.make({ repo, tree: "aaaa", at: "2026-10-01T00:00:00.000Z" })] },
    /trust it once by hand/,
  );

  stays(
    "waits when .chernabog/ changed too",
    { history: { ...sdkOnly, changedPaths: [".chernabog/config.yaml"] } },
    /outside the fromRepo packages/,
  );

  stays(
    "waits when the fromRepo list changed, which is a change to .chernabog/",
    { history: { ...sdkOnly, changedPaths: [".chernabog/package.json", "packages/sdk/a.ts"] } },
    /outside the fromRepo packages/,
  );

  stays("waits for a direct push", { pulls: { c1: [] } }, /not merged through a pull request/);

  stays(
    "waits for a merge no persona made",
    { pulls: { c1: [{ ...merged, mergedBy: "carol" }] } },
    /someone other than a persona/,
  );

  stays(
    "waits for a pull request no persona approved",
    { pulls: { c1: [{ ...merged, approvedBy: ["carol"] }] } },
    /wasn't approved/,
  );

  stays("waits when GitHub can't say how a commit merged", { pulls: {} }, /can't say how c1/);

  stays(
    "waits when history was rewritten",
    {
      history: sdkOnly,
      records: [TrustRecordRoot.make({ ...trustedBefore, commit: Option.some("gone") })],
    },
    /not in the default branch's history/,
  );

  effect("does nothing for a tree that is trusted already", () =>
    Effect.gen(function* () {
      const outcome = yield* autoTrustRepoHandler(target);

      expect([outcome.trusted, outcome.reason]).toEqual([false, Option.none()]);
      expect(yield* DispatchedEvents).toEqual([]);
    }).pipe(
      Effect.provide(
        world({ records: [TrustRecordRoot.make({ ...trustedBefore, tree: "bbbb" })] }),
      ),
    ),
  );
});
