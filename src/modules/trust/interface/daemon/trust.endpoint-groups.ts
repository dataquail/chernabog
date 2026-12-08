// The trust module's routes on the daemon's socket, which the daemon's server
// registers beside its own (docs/adr/0014-inbound-adapters-live-in-their-module.md):
// the dashboard's review of a repo's .chernabog/ and its Trust button. How a
// failure answers is the server's, so it hands its `answer` in, and what it
// does once a tree is trusted (logs it, and checks the repo again).

import type * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { type TrustOutcome } from "../../commands/trust-repo.command.ts";
import { readPendingTrustEndpoint } from "./read-pending-trust.endpoint.ts";
import { trustRepoEndpoint } from "./trust-repo.endpoint.ts";

// What the server makes of a route's handler: its failures answered as refusals,
// leaving only what answering one can fail with.
export type Answer<X> = <E, R>(
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.Effect<HttpServerResponse.HttpServerResponse, X, R>;

export const trustRoutes = <X, R>(
  answer: Answer<X>,
  trusted: (outcome: TrustOutcome) => Effect.Effect<void, never, R>,
) =>
  Layer.mergeAll(
    HttpRouter.add("GET", "/trust/:name", answer(readPendingTrustEndpoint)),
    HttpRouter.add("POST", "/trust/:name", answer(trustRepoEndpoint(trusted))),
  );
