// How commits merged, from GitHub's REST API: the pull requests containing a
// commit, each one's merger and labels, and its reviews of the head it merged.

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { GitHubApi, githubGetAllPages, githubJson } from "../../../../platform/github-api.ts";
import { type MergedPullRequest } from "../../domain/domain-services/auto-trust.domain-service.ts";
import { MergeEvidenceClient } from "../../domain/ports/clients/merge-evidence.client.ts";
import { MergeEvidenceUnavailable } from "../../domain/trust-record/trust-record.errors.ts";

const Listed = Schema.Array(
  Schema.Struct({
    number: Schema.Finite,
    merge_commit_sha: Schema.OptionFromNullOr(Schema.String),
  }),
);

const Pull = Schema.Struct({
  number: Schema.Finite,
  merged_at: Schema.OptionFromNullOr(Schema.String),
  merge_commit_sha: Schema.OptionFromNullOr(Schema.String),
  merged_by: Schema.OptionFromNullOr(Schema.Struct({ login: Schema.String })),
  labels: Schema.Array(Schema.Struct({ name: Schema.String })),
  head: Schema.Struct({ sha: Schema.String }),
});

const Reviews = Schema.Array(
  Schema.Struct({
    state: Schema.String,
    commit_id: Schema.OptionFromNullOr(Schema.String),
    user: Schema.OptionFromNullOr(Schema.Struct({ login: Schema.String })),
  }),
);

type Review = (typeof Reviews.Type)[number];

// Who stands approved: each reviewer's latest decisive review of the head.
const approvers = (reviews: ReadonlyArray<Review>, head: string) => {
  const latest = new Map<string, string>();

  for (const review of reviews) {
    const decisive = ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state);

    if (decisive && Option.contains(review.commit_id, head) && Option.isSome(review.user)) {
      latest.set(review.user.value.login, review.state);
    }
  }

  return [...latest].flatMap(([login, state]) => Arr.filter([login], () => state === "APPROVED"));
};

export const MergeEvidenceClientLive = Layer.effect(
  MergeEvidenceClient,
  Effect.gen(function* () {
    const api = yield* GitHubApi;

    const pullRequestsOf = Effect.fn("MergeEvidenceClient.pullRequestsOf")(function* (
      repo: string,
      commit: string,
    ) {
      const listed = yield* githubJson("GET", `/repos/${repo}/commits/${commit}/pulls`, Listed);
      const found: Array<MergedPullRequest> = [];

      for (const candidate of listed.filter((each) =>
        Option.contains(each.merge_commit_sha, commit),
      )) {
        const pull = yield* githubJson("GET", `/repos/${repo}/pulls/${candidate.number}`, Pull);

        const reviews = yield* githubGetAllPages(
          `/repos/${repo}/pulls/${candidate.number}/reviews?per_page=100`,
          Reviews,
          (page) => page,
        );

        if (
          Option.isSome(pull.merged_at) &&
          Option.isSome(pull.merged_by) &&
          Option.contains(pull.merge_commit_sha, commit)
        ) {
          found.push({
            number: pull.number,
            mergeCommit: commit,
            mergedBy: pull.merged_by.value.login,
            labels: pull.labels.map((label) => label.name),
            approvedBy: approvers(reviews, pull.head.sha),
          });
        }
      }

      return found;
    });

    return MergeEvidenceClient.of({
      pullRequestsOf: (repo, commit) =>
        pullRequestsOf(repo, commit).pipe(
          Effect.provideService(GitHubApi, api),
          Effect.mapError((error) => new MergeEvidenceUnavailable({ message: error.message })),
        ),
    });
  }),
);
