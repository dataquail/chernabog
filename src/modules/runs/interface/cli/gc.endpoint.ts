import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";

import { fail, printJson, printLines } from "../../../../interface/cli/cli.output.ts";
import { jsonFlag } from "../../../../interface/cli/output.arguments.ts";
import { daemonGc } from "../../../../interface/daemon/daemon.client.ts";
import { GcResult } from "../../../../interface/daemon/daemon.protocol.ts";
import { describeGc } from "./gc.output.ts";

// The daemon's sweep of finished work, now (#926). It needs the daemon,
// which knows the repos it loaded and their personas, and also sweeps at its
// start and hourly; a stopped daemon sweeps when it starts.
export const gcEndpoint = Command.make(
  "gc",
  {
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Say what would be removed, and remove nothing"),
      Flag.withDefault(false),
    ),
    json: jsonFlag,
  },
  ({ dryRun, json }) =>
    daemonGc({ dryRun }).pipe(
      Effect.flatMap((result) => {
        if (json) {
          return printJson(GcResult, result);
        }

        return printLines(describeGc(result));
      }),
      Effect.catchTags({
        DaemonRefused: (refused) => fail(refused.message),
        DaemonUnavailable: (unavailable) =>
          fail(`${unavailable.message}: gc asks the daemon, which also sweeps when it starts`),
      }),
    ),
).pipe(
  Command.withDescription(
    "Remove the worktrees of finished work (a pull request merged or closed) that hold nothing unsaved; through the daemon",
  ),
);
