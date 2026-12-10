import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import { type RepoSlug } from "../../../../../kernel/repo-slug.id.ts";
import { type MergedPullRequest } from "../../domain-services/auto-trust.domain-service.ts";
import { type MergeEvidenceUnavailable } from "../../trust-record/trust-record.errors.ts";

// How a commit reached a repo's default branch, as GitHub says it: the pull
// requests that merged it, with who merged each, its labels, and who approved
// the head it merged. Read, never inferred from git.
export type MergeEvidenceClientService = {
  readonly pullRequestsOf: (
    repo: RepoSlug,
    commit: string,
  ) => Effect.Effect<ReadonlyArray<MergedPullRequest>, MergeEvidenceUnavailable>;
};

export class MergeEvidenceClient extends Context.Service<
  MergeEvidenceClient,
  MergeEvidenceClientService
>()("MergeEvidenceClient") {}
