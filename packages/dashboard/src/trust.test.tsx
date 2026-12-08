// What the page asks the daemon to review and trust a repo's .chernabog/, and
// what it makes of the answers: the change, the tree trusted, or why not,
// with a tree merged since the page read it told apart.

import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { it } from "effect-bun-test";

import { PendingTrust, Refusal, TrustGranted, TrustRequest } from "#daemon/protocol";

import { readReview, trust, trustPath } from "./trust.ts";

type Asked = { readonly url: string; readonly method: string; readonly text: string };

// A daemon that answers every request with `reply`, and what it was asked.
const daemonAnswering = (reply: () => Response) => {
  const asked: Array<Asked> = [];

  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const web = yield* Effect.orDie(HttpClientRequest.toWeb(request));
      const text = yield* Effect.promise(() => web.text());

      asked.push({ url: url.href, method: request.method, text });

      return HttpClientResponse.fromWeb(request, reply());
    }),
  );

  return { asked, client };
};

const nobodyListening = HttpClient.make((request) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, description: "connection refused" }),
    }),
  ),
);

const ORIGIN = "http://127.0.0.1:4848";
const TREE = "aaaa1111bbbb2222cccc3333dddd4444eeee5555";

const pendingText = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(PendingTrust)));
const grantedText = Schema.encodeSync(Schema.fromJsonString(TrustGranted));
const refusalText = Schema.encodeSync(Schema.fromJsonString(Refusal));
const decodeRequest = Schema.decodeUnknownSync(Schema.fromJsonString(TrustRequest));

const pending = {
  repo: "acme/api",
  tree: TREE,
  trusted: Option.some("0000aaaa"),
  changes: Option.some("diff --git a/config.yaml b/config.yaml"),
};

const json =
  (text: string, status = 200) =>
  () =>
    new Response(text, { status, headers: { "content-type": "application/json" } });

describe("the review the page reads", () => {
  it.effect("asks GET /api/trust/:name, by the repo's name, and shows the change", () =>
    Effect.gen(function* () {
      const { asked, client } = daemonAnswering(json(pendingText(pending)));

      const review = yield* readReview(ORIGIN, "api").pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );

      expect(asked).toEqual([{ url: `${ORIGIN}/api/trust/api`, method: "GET", text: "" }]);
      expect(review).toEqual({ kind: "shown", pending });
    }),
  );

  it.effect("names a repo whatever its name holds, as one path segment", () =>
    Effect.sync(() => {
      expect(trustPath("a/b c")).toBe("/api/trust/a%2Fb%20c");
    }),
  );

  it.effect("shows the daemon's refusal, or that it couldn't be reached", () =>
    Effect.gen(function* () {
      const { client } = daemonAnswering(
        json(refusalText({ error: "no enrolled repo named api", tag: "RepoNotEnrolled" }), 404),
      );

      expect(
        yield* readReview(ORIGIN, "api").pipe(Effect.provideService(HttpClient.HttpClient, client)),
      ).toEqual({ kind: "failed", message: "no enrolled repo named api" });

      const unreachable = yield* readReview(ORIGIN, "api").pipe(
        Effect.provideService(HttpClient.HttpClient, nobodyListening),
      );

      expect(unreachable.kind).toBe("failed");
    }),
  );
});

describe("the Trust button", () => {
  it.effect("posts the tree the page showed, and says it's trusted", () =>
    Effect.gen(function* () {
      const { asked, client } = daemonAnswering(
        json(grantedText({ repo: "acme/api", tree: TREE, trusted: true })),
      );

      const outcome = yield* trust(ORIGIN, "api", TREE).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );

      expect(asked.map((each) => [each.url, each.method])).toEqual([
        [`${ORIGIN}/api/trust/api`, "POST"],
      ]);
      expect(decodeRequest(asked[0]?.text ?? "")).toEqual({ tree: TREE });
      expect(outcome).toEqual({
        kind: "done",
        message: "trusted aaaa1111; the daemon restarts on it once nothing is running",
        moved: false,
      });
    }),
  );

  it.effect("tells a tree merged since the page read it apart, to read the change again", () =>
    Effect.gen(function* () {
      const { client } = daemonAnswering(
        json(
          refusalText({
            error:
              "acme/api: .chernabog/ on the default branch is ffff0000 now, not the aaaa1111 reviewed; nothing was trusted, review it again",
            tag: "ConfigTreeMoved",
          }),
          409,
        ),
      );

      const outcome = yield* trust(ORIGIN, "api", TREE).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );

      expect(outcome).toEqual({
        kind: "refused",
        message:
          "nothing was trusted: .chernabog/ changed again since this page read it; review the change below, then trust it",
        moved: true,
      });
    }),
  );

  it.effect("shows any other refusal as the daemon gave it, and never retries", () =>
    Effect.gen(function* () {
      const { asked, client } = daemonAnswering(
        json(refusalText({ error: "open the dashboard from the URL chernabog ui prints" }), 401),
      );

      const outcome = yield* trust(ORIGIN, "api", TREE).pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );

      expect(asked.length).toBe(1);
      expect(outcome).toEqual({
        kind: "refused",
        message: "open the dashboard from the URL chernabog ui prints",
        moved: false,
      });

      const unreachable = yield* trust(ORIGIN, "api", TREE).pipe(
        Effect.provideService(HttpClient.HttpClient, nobodyListening),
      );

      expect([unreachable.kind, unreachable.moved]).toEqual(["refused", false]);
    }),
  );
});
