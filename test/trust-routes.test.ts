// The trust module's routes on the daemon's socket that the dashboard's Trust
// button uses: GET /trust/:name, what trusting a repo would approve, and
// POST /trust/:name, which trusts the tree the person reviewed and nothing
// else. Served over the trust module's own dispatchers, a checkout's tree in
// memory and trust.json in a scratch home.

import { Query } from "@effect-server-utils/cqrs";
import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PendingTrust, Refusal, TrustGranted } from "../src/interface/daemon/daemon.protocol.ts";
import { RepoSlug } from "../src/kernel/repo-slug.id.ts";
import { RepoNotEnrolled } from "../src/modules/enrollment/domain/enrolled-repo/enrolled-repo.errors.ts";
import { EnrolledRepoSummary } from "../src/modules/enrollment/domain/enrolled-repo/enrolled-repo-summary.value-object.ts";
import { EnrolledRepos } from "../src/modules/enrollment/queries/list-enrolled-repos.query.ts";
import { type TrustOutcome } from "../src/modules/trust/commands/trust-repo.command.ts";
import { ConfigTreeClientFake } from "../src/modules/trust/infrastructure/clients/config-tree.client-fake.ts";
import { MergeEvidenceClientFake } from "../src/modules/trust/infrastructure/clients/merge-evidence.client-fake.ts";
import { ReloadsRepositoryFake } from "../src/modules/trust/infrastructure/repositories/reloads.repository-fake.ts";
import { TrustRecordsRepositoryLive } from "../src/modules/trust/infrastructure/repositories/trust-records.repository-live.ts";
import { trustRoutes } from "../src/modules/trust/interface/daemon/trust.endpoint-groups.ts";
import { TrustCommandsLive } from "../src/modules/trust/trust.command-handlers.ts";
import { enrollmentAccessQueries } from "../src/modules/trust/trust.imports.ts";
import { TrustQueriesLive } from "../src/modules/trust/trust.query-handlers.ts";
import { FileStoresUnitOfWork } from "../src/platform/unit-of-work.ts";
import { effectAtHome } from "./effect-test.ts";
import { DispatchedEvents, RecordedBus } from "./events.ts";

const repo = RepoSlug.make("acme/demo");

// The checkout's tree of .chernabog/ on its default branch, which a test
// moves on as a merge would.
const trees: Record<string, string> = {};

// One repo enrolled, demo, as enrollment's grant answers for it.
const Enrolled = Query.handlersOf(enrollmentAccessQueries, {
  FindCheckoutRootQuery: () => Effect.die("not asked"),
  ListPersonasInUseQuery: () => Effect.die("not asked"),
  ListEnrolledReposQuery: ({ name }) =>
    Effect.fromOption(Option.filter(name, (asked) => asked === "demo")).pipe(
      Effect.mapError(
        () => new RepoNotEnrolled({ asked: Option.getOrElse(name, () => ""), enrolled: ["demo"] }),
      ),
      Effect.as(
        EnrolledRepos.make({
          repos: [EnrolledRepoSummary.make({ name: "demo", repo, path: "/work/demo" })],
        }),
      ),
    ),
});

const trusting = Layer.mergeAll(TrustCommandsLive, TrustQueriesLive).pipe(
  Layer.provide(
    Layer.mergeAll(
      TrustRecordsRepositoryLive,
      ReloadsRepositoryFake([]),
      ConfigTreeClientFake(trees),
      MergeEvidenceClientFake({}),
      FileStoresUnitOfWork,
    ),
  ),
  Layer.provideMerge(RecordedBus),
  Layer.provideMerge(Enrolled),
);

// The routes as a web handler, failures answered as the server answers them;
// `trusted` collects what the daemon is told was newly trusted.
const serving = (trusted: Array<TrustOutcome>) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Layer.Success<typeof trusting>>();

    const answer = <E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
      handler.pipe(
        Effect.catch((error) =>
          HttpServerResponse.schemaJson(Refusal)({ error: String(error) }, { status: 500 }).pipe(
            Effect.orDie,
          ),
        ),
      );

    const web = HttpRouter.toWebHandler(
      trustRoutes(answer, (outcome) => Effect.sync(() => trusted.push(outcome))),
      { disableLogger: true },
    );

    yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()));

    // What the routes answer a GET of `path`, or a POST of the JSON `body`.
    return (path: string, body: Option.Option<string> = Option.none()) =>
      Effect.gen(function* () {
        const request = new Request(
          `http://daemon${path}`,
          Option.match(body, {
            onNone: () => ({}),
            onSome: (sent) => ({
              method: "POST",
              headers: { "content-type": "application/json" },
              body: sent,
            }),
          }),
        );

        const response = yield* Effect.promise(() => web.handler(request, context));
        const json = yield* Effect.promise(() => response.text());

        return { status: response.status, json };
      });
  });

const decodePending = Schema.decodeUnknownSync(Schema.fromJsonString(PendingTrust));
const decodeGranted = Schema.decodeUnknownSync(Schema.fromJsonString(TrustGranted));
const decodeRefusal = Schema.decodeUnknownSync(Schema.fromJsonString(Refusal));

describe("the trust routes", () => {
  effectAtHome("GET shows a first trust's changes, and POST of that tree trusts it", () =>
    Effect.gen(function* () {
      trees["/work/demo"] = "aaaa1111";
      const trusted: Array<TrustOutcome> = [];
      const ask = yield* serving(trusted);

      const shown = yield* ask("/trust/demo");
      expect(shown.status).toBe(200);
      expect(decodePending(shown.json)).toEqual({
        repo: "acme/demo",
        tree: "aaaa1111",
        trusted: Option.none(),
        changes: Option.some("first trust of aaaa1111"),
      });
      expect(yield* DispatchedEvents).toEqual([]);

      const granted = yield* ask("/trust/demo", Option.some('{"tree":"aaaa1111"}'));
      expect(granted.status).toBe(200);
      expect(decodeGranted(granted.json)).toEqual({
        repo: "acme/demo",
        tree: "aaaa1111",
        trusted: true,
      });
      expect(trusted.map((outcome) => outcome.tree)).toEqual(["aaaa1111"]);
      expect((yield* DispatchedEvents).map((event) => event._tag)).toEqual(["RepoTrusted"]);

      // Nothing left to review, and trusting it again changes nothing.
      expect(decodePending((yield* ask("/trust/demo")).json).changes).toEqual(Option.none());
      expect(
        decodeGranted((yield* ask("/trust/demo", Option.some('{"tree":"aaaa1111"}'))).json).trusted,
      ).toBe(false);
      expect(trusted.length).toBe(1);
    }).pipe(Effect.provide(trusting)),
  );

  effectAtHome(
    "POST refuses 409 a tree the default branch has moved on from, trusting nothing",
    () =>
      Effect.gen(function* () {
        trees["/work/demo"] = "aaaa1111";
        const trusted: Array<TrustOutcome> = [];
        const ask = yield* serving(trusted);
        const { tree } = decodePending((yield* ask("/trust/demo")).json);

        // A merge lands after the person read the change.
        trees["/work/demo"] = "bbbb2222";

        const refused = yield* ask("/trust/demo", Option.some(`{"tree":"${tree}"}`));
        expect(refused.status).toBe(409);
        expect(decodeRefusal(refused.json)).toEqual({
          error:
            "acme/demo: .chernabog/ on the default branch is bbbb2222 now, not the aaaa1111 reviewed; nothing was trusted, review it again",
          tag: "ConfigTreeMoved",
        });
        expect(trusted).toEqual([]);
        expect(yield* DispatchedEvents).toEqual([]);
        expect(decodePending((yield* ask("/trust/demo")).json).trusted).toEqual(Option.none());
      }).pipe(Effect.provide(trusting)),
  );

  effectAtHome("refuses a repo not enrolled with 404, and a body without a tree", () =>
    Effect.gen(function* () {
      trees["/work/demo"] = "aaaa1111";
      const ask = yield* serving([]);

      for (const asked of [
        yield* ask("/trust/nope"),
        yield* ask("/trust/nope", Option.some('{"tree":"aaaa1111"}')),
      ]) {
        expect(asked.status).toBe(404);
        expect(decodeRefusal(asked.json).tag).toBe("RepoNotEnrolled");
      }

      const malformed = yield* ask("/trust/demo", Option.some('{"trees":"aaaa1111"}'));
      expect(malformed.status).not.toBe(200);
      expect(yield* DispatchedEvents).toEqual([]);
    }).pipe(Effect.provide(trusting)),
  );

  effectAtHome("refuses 422 a checkout whose default branch has no .chernabog/", () =>
    Effect.gen(function* () {
      delete trees["/work/demo"];
      const ask = yield* serving([]);

      const shown = yield* ask("/trust/demo");
      expect(shown.status).toBe(422);
      expect(decodeRefusal(shown.json).tag).toBe("PendingTrustUnreadable");
    }).pipe(Effect.provide(trusting)),
  );
});
