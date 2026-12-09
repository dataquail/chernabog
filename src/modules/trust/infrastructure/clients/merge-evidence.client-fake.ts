import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";

import { type MergedPullRequest } from "../../domain/domain-services/auto-trust.domain-service.ts";
import { MergeEvidenceClient } from "../../domain/ports/clients/merge-evidence.client.ts";
import { MergeEvidenceUnavailable } from "../../domain/trust-record/trust-record.errors.ts";

// The pull requests each commit was merged through; a commit not listed is
// one GitHub can't be asked about.
export const MergeEvidenceClientFake = (
  byCommit: Readonly<Record<string, ReadonlyArray<MergedPullRequest>>>,
) =>
  Layer.succeed(
    MergeEvidenceClient,
    MergeEvidenceClient.of({
      pullRequestsOf: (_repo, commit) =>
        Effect.fromOption(Record.get(byCommit, commit)).pipe(
          Effect.mapError(
            () =>
              new MergeEvidenceUnavailable({ message: `GitHub can't say how ${commit} merged` }),
          ),
        ),
    }),
  );
