// A notification on the person's desktop: macOS's Notification Center through
// `osascript`, Linux's through `notify-send` when it's installed, and nothing
// elsewhere. A service, so tests record what would have been shown.
//
// A notification is a courtesy: it never fails its caller, and gives up after
// a few seconds. The title and message travel as osascript's arguments, never
// spliced into its script, so a repo's name can't change what it runs.

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Exec } from "./exec.ts";

export type DesktopNotification = { readonly title: string; readonly message: string };

// The program that shows a notification on `platform`, and its arguments.
export const notificationCommand = (
  platform: string,
  notification: DesktopNotification,
): Option.Option<{ readonly command: string; readonly args: ReadonlyArray<string> }> => {
  if (platform === "darwin") {
    return Option.some({
      command: "osascript",
      args: [
        "-e",
        "on run argv",
        "-e",
        "display notification (item 2 of argv) with title (item 1 of argv)",
        "-e",
        "end run",
        notification.title,
        notification.message,
      ],
    });
  }

  if (platform === "linux") {
    return Option.some({
      command: "notify-send",
      args: ["--app-name=chernabog", "--", notification.title, notification.message],
    });
  }

  return Option.none();
};

export class DesktopNotifier extends Context.Service<
  DesktopNotifier,
  { readonly notify: (notification: DesktopNotification) => Effect.Effect<void> }
>()("chernabog/DesktopNotifier") {
  // `platform`'s: a program that's missing, fails or hangs shows nothing.
  public static readonly layerOn = (platform: string) =>
    Layer.effect(
      DesktopNotifier,
      Effect.gen(function* () {
        const exec = yield* Exec;

        return DesktopNotifier.of({
          notify: (notification) =>
            Effect.forEach(
              Option.toArray(notificationCommand(platform, notification)),
              ({ args, command }) => exec.run(command, args, { timeout: "5 seconds" }),
              { discard: true },
            ).pipe(Effect.ignore),
        });
      }),
    );

  // This machine's.
  public static readonly layer = DesktopNotifier.layerOn(process.platform);

  // For tests: each notification, in order, into `shown`.
  public static readonly recording = (shown: Array<DesktopNotification>) =>
    Layer.succeed(
      DesktopNotifier,
      DesktopNotifier.of({
        notify: (notification) => Effect.sync(() => shown.push(notification)),
      }),
    );
}
