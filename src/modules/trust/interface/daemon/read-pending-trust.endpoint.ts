// GET /trust/:name: what trusting an enrolled repo's .chernabog/ would
// approve, for the dashboard to show beside its Trust button: the tree on the
// default branch, the tree trusted before and what changed between them,
// which is what `chernabog trust` prints. It reads; it trusts nothing. The
// repo is named as status names it.

import { Query } from "@effect-server-utils/cqrs";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PendingTrust, Refusal } from "../../../../interface/daemon/daemon.protocol.ts";
import { enrollmentAccessQueries } from "../../trust.imports.ts";
import { TrustQueries } from "../../trust.query-handlers.ts";

export const RepoNamePath = Schema.Struct({ name: Schema.String });

// A refusal naming the error, so the page can tell one from another.
export const refuseWith = (
  status: number,
  error: { readonly _tag: string; readonly message: string },
) => HttpServerResponse.schemaJson(Refusal)({ error: error.message, tag: error._tag }, { status });

// The enrolled repo a person names: its slug and its checkout.
export const enrolledNamed = (name: string) =>
  Query.dispatcher(enrollmentAccessQueries).pipe(
    Effect.flatMap((enrollment) => enrollment.ListEnrolledReposQuery({ name: Option.some(name) })),
    Effect.scoped,
    Effect.flatMap((found) => Effect.fromOption(Arr.head(found.repos)).pipe(Effect.orDie)),
  );

export const readPendingTrustEndpoint = Effect.gen(function* () {
  const { name } = yield* HttpRouter.schemaPathParams(RepoNamePath);
  const target = yield* enrolledNamed(name);

  const pending = yield* TrustQueries.use((trust) =>
    trust.ReadPendingTrustQuery({ repo: target.repo, path: target.path }),
  );

  return yield* HttpServerResponse.schemaJson(PendingTrust)({
    repo: pending.repo,
    tree: pending.tree,
    trusted: pending.trusted,
    changes: pending.changes,
  });
}).pipe(
  Effect.catchTags({
    RepoNotEnrolled: (error) => refuseWith(404, error),
    PendingTrustUnreadable: (error) => refuseWith(422, error),
  }),
);
