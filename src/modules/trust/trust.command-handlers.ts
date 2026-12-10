import { Command } from "@effect-server-utils/cqrs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ownUnitOfWork } from "../../platform/unit-of-work.ts";
import { AutoTrustRepoCommand } from "./commands/auto-trust-repo.command.ts";
import { autoTrustRepoHandler } from "./commands/auto-trust-repo.handler.ts";
import { ClaimReloadCommand } from "./commands/claim-reload.command.ts";
import { claimReloadHandler } from "./commands/claim-reload.handler.ts";
import { TrustRepoCommand } from "./commands/trust-repo.command.ts";
import { trustRepoHandler } from "./commands/trust-repo.handler.ts";

export const trustCommandGroup = Command.group(
  AutoTrustRepoCommand,
  ClaimReloadCommand,
  TrustRepoCommand,
);

const TrustCommandHandlersLive = Command.handlersOf(trustCommandGroup, {
  AutoTrustRepoCommand: (payload) => autoTrustRepoHandler(payload),
  ClaimReloadCommand: (payload) => claimReloadHandler(payload),
  TrustRepoCommand: (payload) => trustRepoHandler(payload),
});

// The trust module's slice of the write side, which the daemon and `trust`
// dispatch. TrustRepoCommand is a security gate: only a person's own adapters
// dispatch it, the CLI's `trust` and the dashboard's Trust button (POST
// /trust/:name, behind the dashboard listener's token), never an
// agent-facing adapter. It says RepoTrusted on the EventBus the composition
// root provides.
export class TrustCommands extends Context.Service<
  TrustCommands,
  Command.Dispatcher<typeof trustCommandGroup>
>()("TrustCommands") {}

export const TrustCommandsLive = Layer.effect(
  TrustCommands,
  Effect.flatMap(ownUnitOfWork, (own) =>
    Command.dispatcher(trustCommandGroup, { middleware: [own] }),
  ),
).pipe(Layer.provideMerge(TrustCommandHandlersLive));
