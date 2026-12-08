// POST /trust/:name: the dashboard's Trust button. A person trusts the tree
// of an enrolled repo's .chernabog/ they reviewed (GET /trust/:name), which
// TrustRepoCommand trusts only while it's still the one on the default
// branch: one replaced since is refused 409, ConfigTreeMoved, trusting
// nothing. The repo is named as status names it.
//
// Trusting grants a repo's code the right to run, so this is a person's
// route alone: the socket, which only this machine's user reaches, and the
// dashboard's listener, which passes it on only for a same-origin JSON
// request holding the cookie dashboard.token's token sets
// (src/interface/daemon/dashboard.server.ts). It is not one of the commands
// POST /commands/:tag lets that listener dispatch, nor offered to anything an
// agent session reaches.

import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";

import { TrustGranted, TrustRequest } from "../../../../interface/daemon/daemon.protocol.ts";
import { type TrustOutcome } from "../../commands/trust-repo.command.ts";
import { TrustCommands } from "../../trust.command-handlers.ts";
import { enrolledNamed, refuseWith, RepoNamePath } from "./read-pending-trust.endpoint.ts";

// `trusted` runs once a tree was newly trusted, for the daemon to log it and
// load the repo; the trust has happened by then, so it can't fail the answer.
export const trustRepoEndpoint = <R>(
  trusted: (outcome: TrustOutcome) => Effect.Effect<void, never, R>,
) =>
  Effect.gen(function* () {
    const { name } = yield* HttpRouter.schemaPathParams(RepoNamePath);
    const { tree } = yield* HttpServerRequest.schemaBodyJson(TrustRequest);
    const target = yield* enrolledNamed(name);

    const outcome = yield* TrustCommands.use((trust) =>
      trust.TrustRepoCommand({
        repo: target.repo,
        path: target.path,
        expectedTree: Option.some(tree),
      }),
    );

    if (outcome.trusted) {
      yield* trusted(outcome);
    }

    return yield* HttpServerResponse.schemaJson(TrustGranted)({
      repo: outcome.repo,
      tree: outcome.tree,
      trusted: outcome.trusted,
    });
  }).pipe(
    Effect.catchTags({
      RepoNotEnrolled: (error) => refuseWith(404, error),
      ConfigTreeMoved: (error) => refuseWith(409, error),
      ConfigTreeUnavailable: (error) => refuseWith(422, error),
    }),
  );
