import type { Json } from "@chernabog/core";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effect } from "../../../../../test/effect-test.ts";
import { RepoSlug } from "../../../../kernel/repo-slug.id.ts";
import { githubTestLayer } from "../../../../platform/github-api.ts";
import { MergeEvidenceClient } from "../../domain/ports/clients/merge-evidence.client.ts";
import { MergeEvidenceClientLive } from "./merge-evidence.client-live.ts";

const repo = RepoSlug.make("dataquail/demo");

const pull = {
  number: 7,
  merged_at: "2026-12-09T04:43:00Z",
  merge_commit_sha: "c1",
  merged_by: { login: "alice" },
  labels: [{ name: "auto:ship" }],
  head: { sha: "h1" },
};

const reviews = [
  { state: "APPROVED", commit_id: "h0", user: { login: "bob" } },
  { state: "CHANGES_REQUESTED", commit_id: "h1", user: { login: "bob" } },
  { state: "APPROVED", commit_id: "h1", user: { login: "bob" } },
  { state: "APPROVED", commit_id: "h1", user: { login: "dave" } },
  { state: "CHANGES_REQUESTED", commit_id: "h1", user: { login: "dave" } },
  { state: "APPROVED", commit_id: "old", user: { login: "erin" } },
  { state: "COMMENTED", commit_id: "h1", user: { login: "frank" } },
];

const github = (overrides: { readonly pulls?: Json; readonly status?: number } = {}) =>
  MergeEvidenceClientLive.pipe(
    Layer.provide(
      githubTestLayer((method, path) => {
        if (method !== "GET") {
          return Option.none();
        }

        const status = overrides.status ?? 200;

        if (path === "/repos/dataquail/demo/commits/c1/pulls") {
          return Option.some({
            status,
            body: overrides.pulls ?? [{ number: 7, merge_commit_sha: "c1" }],
          });
        }

        if (path === "/repos/dataquail/demo/pulls/7") {
          return Option.some({ status: 200, body: pull });
        }

        if (path.startsWith("/repos/dataquail/demo/pulls/7/reviews")) {
          return Option.some({ status: 200, body: reviews });
        }

        return Option.none();
      }),
    ),
  );

describe("MergeEvidenceClientLive", () => {
  effect("reads who merged a commit's pull request, its labels and who stands approved", () =>
    Effect.gen(function* () {
      const found = yield* (yield* MergeEvidenceClient).pullRequestsOf(repo, "c1");

      expect(found).toEqual([
        {
          number: 7,
          mergeCommit: "c1",
          mergedBy: "alice",
          labels: ["auto:ship"],
          approvedBy: ["bob"],
        },
      ]);
    }).pipe(Effect.provide(github())),
  );

  effect("finds no pull request for a commit pushed directly", () =>
    Effect.gen(function* () {
      expect(yield* (yield* MergeEvidenceClient).pullRequestsOf(repo, "c1")).toEqual([]);
    }).pipe(Effect.provide(github({ pulls: [] }))),
  );

  effect("is unavailable when GitHub fails", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* MergeEvidenceClient).pullRequestsOf(repo, "c1"));

      expect(error._tag).toBe("MergeEvidenceUnavailable");
    }).pipe(Effect.provide(github({ status: 500, pulls: {} }))),
  );
});
