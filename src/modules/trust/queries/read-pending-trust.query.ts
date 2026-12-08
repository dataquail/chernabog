import { Query } from "@effect-server-utils/cqrs";
import * as Schema from "effect/Schema";

import { RepoSlug } from "../../../kernel/repo-slug.id.ts";

// What a person reviews before trusting a repo's .chernabog/: the tree on its
// default branch, the tree trusted before (none before a first trust), and
// what changed between them, the text `chernabog trust` prints (none when the
// tree is already the trusted one).
export class PendingTrust extends Schema.Class<PendingTrust, { readonly brand: "PendingTrust" }>(
  "PendingTrust",
)({
  repo: RepoSlug,
  tree: Schema.String,
  trusted: Schema.Option(Schema.String),
  changes: Schema.Option(Schema.String),
}) {}

// The tree of .chernabog/ on the default branch, or what changed in it,
// couldn't be read: no .chernabog/ there yet, or git failed. The message says
// which and what to do.
export class PendingTrustUnreadable extends Schema.TaggedError<
  PendingTrustUnreadable,
  { readonly brand: "PendingTrustUnreadable" }
>()("PendingTrustUnreadable", { message: Schema.String }) {}

// What trusting a repo's .chernabog/ would approve, as origin has it now,
// trusting nothing: for the dashboard to show
// before its Trust button sends the tree back (TrustRepoCommand's
// expectedTree).
export const ReadPendingTrustQuery = Query.make("ReadPendingTrustQuery", {
  payload: { repo: RepoSlug, path: Schema.String },
  success: PendingTrust,
  failure: PendingTrustUnreadable,
});

export type ReadPendingTrustPayload = Query.Payload<typeof ReadPendingTrustQuery>;
