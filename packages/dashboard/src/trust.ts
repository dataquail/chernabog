// Trusting a repo's .chernabog/ from the page: what trusting it would
// approve (GET /api/trust/:name: the tree on its default branch and what
// changed since the tree trusted before, the text `chernabog trust` prints),
// and the Trust button (POST /api/trust/:name), which sends back the tree
// the page showed. The daemon trusts that tree only while it's still the one
// on the default branch, so a person never trusts a change they didn't see:
// one merged since is refused, and the page shows the new change instead.

import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";

import { PendingTrust, Refusal, TrustGranted, TrustRequest } from "#daemon/protocol";

import type { Outcome } from "./actions.ts";

// What the page shows of a repo waiting on trust: the change while it loads,
// once loaded, or why it couldn't be read.
export type Review =
  | { readonly kind: "loading" }
  | { readonly kind: "shown"; readonly pending: PendingTrust }
  | { readonly kind: "failed"; readonly message: string };

// How a Trust came out, and whether the change shown is stale: a tree merged
// since the page read it, which it reads again.
export type TrustOutcome = Outcome & { readonly moved: boolean };

// Where each lives under the page's origin, by the repo's name as status names it.
export const trustPath = (name: string) => `/api/trust/${encodeURIComponent(name)}`;

// What the Trust button sends: the tree the person reviewed, as the daemon
// decodes it.
export const trustBody = (tree: string): TrustRequest => TrustRequest.make({ tree });

const pendingOf = HttpClientResponse.schemaBodyJson(PendingTrust);
const grantedOf = HttpClientResponse.schemaBodyJson(TrustGranted);
const refusalOf = HttpClientResponse.schemaBodyJson(Refusal);

const short = (tree: string) => tree.slice(0, 8);

const ok = (response: HttpClientResponse.HttpClientResponse) =>
  response.status >= 200 && response.status < 300;

// The daemon's reason, or its status when it gave none.
const reasonOf = (response: HttpClientResponse.HttpClientResponse) =>
  refusalOf(response).pipe(
    Effect.map((refusal) => ({ error: refusal.error, tag: Option.fromUndefinedOr(refusal.tag) })),
    Effect.orElseSucceed(() => ({
      error: `the daemon answered ${response.status}`,
      tag: Option.none<string>(),
    })),
  );

// Reads what trusting `name` would approve, from the daemon at `origin`; never fails.
export const readReview = (
  origin: string,
  name: string,
): Effect.Effect<Review, never, HttpClient.HttpClient> =>
  HttpClient.get(new URL(trustPath(name), origin)).pipe(
    Effect.flatMap((response) => {
      if (ok(response)) {
        return Effect.map(pendingOf(response), (pending): Review => ({ kind: "shown", pending }));
      }

      return Effect.map(reasonOf(response), (reason): Review => ({
        kind: "failed",
        message: reason.error,
      }));
    }),
    Effect.catch((error) =>
      Effect.succeed<Review>({
        kind: "failed",
        message: `couldn't reach the daemon: ${error.message}`,
      }),
    ),
  );

// What the page says of the daemon's answer to a Trust.
export const trustOutcomeOf = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<TrustOutcome> =>
  Effect.gen(function* () {
    if (ok(response)) {
      const granted = yield* grantedOf(response);

      const message = Option.match(Option.liftPredicate(granted.trusted, Boolean), {
        onSome: () =>
          `trusted ${short(granted.tree)}; the daemon restarts on it once nothing is running`,
        onNone: () => `${short(granted.tree)} was trusted already`,
      });

      return { kind: "done", message, moved: false } satisfies TrustOutcome;
    }

    const reason = yield* reasonOf(response);
    const moved = Option.contains(reason.tag, "ConfigTreeMoved");

    const message = Option.match(Option.liftPredicate(moved, Boolean), {
      onSome: () =>
        "nothing was trusted: .chernabog/ changed again since this page read it; review the change below, then trust it",
      onNone: () => reason.error,
    });

    return { kind: "refused", message, moved } satisfies TrustOutcome;
  }).pipe(
    Effect.orElseSucceed((): TrustOutcome => ({
      kind: "refused",
      message: `the daemon answered ${response.status}`,
      moved: false,
    })),
  );

// Trusts the tree `tree` of `name`, on the daemon at `origin`, once; never
// fails: a refusal is an outcome.
export const trust = (
  origin: string,
  name: string,
  tree: string,
): Effect.Effect<TrustOutcome, never, HttpClient.HttpClient> =>
  HttpClientRequest.post(new URL(trustPath(name), origin)).pipe(
    HttpClientRequest.bodyJson(trustBody(tree)),
    Effect.flatMap(HttpClient.execute),
    Effect.flatMap(trustOutcomeOf),
    Effect.catch((error) =>
      Effect.succeed<TrustOutcome>({
        kind: "refused",
        message: `couldn't reach the daemon: ${error.message}`,
        moved: false,
      }),
    ),
  );
