import { Command } from "@effect-server-utils/cqrs";
import * as Schema from "effect/Schema";

import { PersistenceFailed } from "../../../kernel/persistence.errors.ts";
import { RepoSlug } from "../../../kernel/repo-slug.id.ts";

// What chernabog found when it was asked to trust a repo's new tree itself:
// whether it did, and, when it didn't, why the tree waits for a person.
export class AutoTrustOutcome extends Schema.Class<
  AutoTrustOutcome,
  { readonly brand: "AutoTrustOutcome" }
>("AutoTrustOutcome")({
  repo: RepoSlug,
  tree: Schema.String,
  trusted: Schema.Boolean,
  // Why it was trusted, or why not; none when the tree was trusted already.
  reason: Schema.Option(Schema.String),
}) {}

// The daemon trusts a new tree of a repo's .chernabog/ with no person, only
// when the repo's machine config opted in (autoTrust.fromRepo) and the rule in
// AutoTrust holds: only packages `chernabog.fromRepo` names changed, each
// commit merged through a pull request a persona approved and merged. Any
// check that can't be completed leaves the tree for a person. This is the
// second way past the trust gate, so, like TrustRepoCommand, only the daemon's
// own tick dispatches it: never an agent-facing adapter, nor the daemon's
// /commands/:tag list.
export const AutoTrustRepoCommand = Command.make("AutoTrustRepoCommand", {
  payload: {
    repo: RepoSlug,
    path: Schema.String,
    // Whether the repo's entry in machine config turned autoTrust.fromRepo on.
    enabled: Schema.Boolean,
    // The logins this machine acts as.
    personas: Schema.Array(Schema.String),
    // The label PullRequest.merge needs before it merges.
    shipLabel: Schema.String,
  },
  success: AutoTrustOutcome,
  failure: PersistenceFailed,
});

export type AutoTrustRepoPayload = Command.Payload<typeof AutoTrustRepoCommand>;
