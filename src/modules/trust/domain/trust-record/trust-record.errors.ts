import * as Schema from "effect/Schema";

// The tree of .chernabog/ on a repo's base branch, or what changed in it,
// couldn't be read: no .chernabog/ there yet, or git failed. The message says
// which and what to do.
export class ConfigTreeUnavailable extends Schema.TaggedError<
  ConfigTreeUnavailable,
  { readonly brand: "ConfigTreeUnavailable" }
>()("ConfigTreeUnavailable", {
  message: Schema.String,
}) {}

// The tree a person reviewed is no longer the one on the repo's default
// branch: something was merged after they read it. Nothing is trusted; they
// review the tree there now, so no one trusts code they didn't see.
export class ConfigTreeMoved extends Schema.TaggedError<
  ConfigTreeMoved,
  { readonly brand: "ConfigTreeMoved" }
>()("ConfigTreeMoved", {
  repo: Schema.String,
  reviewed: Schema.String,
  found: Schema.String,
  message: Schema.String,
}) {}

// GitHub couldn't say how a commit on the default branch got there, so an
// automatic trust can't be decided: the tree waits for a person.
export class MergeEvidenceUnavailable extends Schema.TaggedError<
  MergeEvidenceUnavailable,
  { readonly brand: "MergeEvidenceUnavailable" }
>()("MergeEvidenceUnavailable", {
  message: Schema.String,
}) {}
