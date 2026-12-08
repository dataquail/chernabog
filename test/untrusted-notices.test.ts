// The desktop notification the daemon shows when a repo's .chernabog/ changed
// on its default branch and isn't trusted: once per repo and tree, naming the
// repo and where to review it, never the change.

import { describe, expect } from "bun:test";
import * as Effect from "effect/Effect";

import { untrustedNotices } from "../src/interface/daemon/untrusted-notices.server.ts";
import { type DesktopNotification, DesktopNotifier } from "../src/platform/desktop-notifier.ts";
import { effect } from "./effect-test.ts";

const demo = { name: "demo", slug: "acme/demo" };
const other = { name: "other", slug: "acme/other" };

const shown: Array<DesktopNotification> = [];

describe("the daemon's notice of an untrusted tree", () => {
  effect("is shown once per repo and tree, however often the daemon sees it", () =>
    Effect.gen(function* () {
      const notify = yield* untrustedNotices;

      yield* notify(demo, "aaaa1111aaaa");
      yield* notify(demo, "aaaa1111aaaa");
      yield* notify(other, "aaaa1111aaaa");
      yield* notify(demo, "bbbb2222bbbb");
      yield* notify(demo, "bbbb2222bbbb");

      expect(shown.map((notice) => notice.title)).toEqual([
        "chernabog: demo waits on your trust",
        "chernabog: other waits on your trust",
        "chernabog: demo waits on your trust",
      ]);
      expect(shown[0]?.message).toBe(
        ".chernabog/ changed on acme/demo's default branch (aaaa1111); review it on the dashboard (chernabog ui), or with chernabog trust demo",
      );
    }).pipe(Effect.provide(DesktopNotifier.recording(shown))),
  );
});
