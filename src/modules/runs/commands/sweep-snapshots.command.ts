import { Command } from "@effect-server-utils/cqrs";
import * as Schema from "effect/Schema";

import { SweptSnapshots } from "../domain/snapshot/snapshot.value-object.ts";

// Removes the snapshots of `.chernabog/` nothing runs from (#926): not the
// tree a loaded repo runs now, nor one a run in flight started from, nor one
// used within the last day; and the half-made ones a crashed extraction left,
// past an hour. A run that needs a removed one makes it again. `dryRun`
// removes nothing and says what would go.
export const SweepSnapshotsCommand = Command.make("SweepSnapshotsCommand", {
  payload: { dryRun: Schema.Boolean },
  success: SweptSnapshots,
});
