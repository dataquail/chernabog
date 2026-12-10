// Tells the person on their desktop when a repo's .chernabog/ changed on its
// default branch and isn't trusted, so the daemon starts no new runs there
// until they review it: once per repo and tree, for as long as the daemon
// runs. It names the repo and where to review it, never the change itself,
// which the dashboard and `chernabog trust` show. A tree chernabog trusted
// itself (autoTrust) is told too, with why, so a person knows no one read it.

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { DesktopNotifier } from "../../platform/desktop-notifier.ts";

export type UntrustedRepo = { readonly name: string; readonly slug: string };

export const untrustedNotices = Effect.gen(function* () {
  const notifier = yield* DesktopNotifier;
  const told = new Set<string>();

  // `automatically` is why chernabog trusted the tree itself (#924), when it did.
  return (
    repo: UntrustedRepo,
    tree: string,
    automatically: Option.Option<string> = Option.none(),
  ) =>
    Effect.suspend(() => {
      const key = `${repo.slug}\n${tree}`;

      if (told.has(key)) {
        return Effect.void;
      }

      told.add(key);

      return Option.match(automatically, {
        onNone: () =>
          notifier.notify({
            title: `chernabog: ${repo.name} waits on your trust`,
            message: `.chernabog/ changed on ${repo.slug}'s default branch (${tree.slice(0, 8)}); review it on the dashboard (chernabog ui), or with chernabog trust ${repo.name}`,
          }),
        onSome: (why) =>
          notifier.notify({
            title: `chernabog: ${repo.name} trusted automatically`,
            message: `${repo.slug}'s default branch (${tree.slice(0, 8)}) was trusted without a person: ${why}`,
          }),
      });
    });
});
