import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effect } from "../../test/effect-test.ts";
import {
  type DesktopNotification,
  DesktopNotifier,
  notificationCommand,
} from "./desktop-notifier.ts";
import { type Exec, execTestLayer } from "./exec.ts";

const shown = {
  title: 'chernabog: "demo" waits',
  message: "review it; then `rm -rf` nothing",
};

// What ran, and an answer for it: the program exiting `exitCode`.
const running = (ran: Array<ReadonlyArray<string>>, exitCode: Option.Option<number>) =>
  execTestLayer((command, args) => {
    ran.push([command, ...args]);

    return Option.map(exitCode, (code) => ({ exitCode: code, stdout: "", stderr: "" }));
  });

const notifyOn = (platform: string, exec: Layer.Layer<Exec>) =>
  DesktopNotifier.use((notifier) => notifier.notify(shown)).pipe(
    Effect.provide(DesktopNotifier.layerOn(platform).pipe(Layer.provide(exec))),
  );

describe("notificationCommand", () => {
  test("on macOS, osascript shows the title and message as its arguments, never its script", () => {
    expect(notificationCommand("darwin", shown)).toEqual(
      Option.some({
        command: "osascript",
        args: [
          "-e",
          "on run argv",
          "-e",
          "display notification (item 2 of argv) with title (item 1 of argv)",
          "-e",
          "end run",
          shown.title,
          shown.message,
        ],
      }),
    );
  });

  test("on Linux, notify-send; elsewhere, nothing", () => {
    expect(notificationCommand("linux", shown)).toEqual(
      Option.some({
        command: "notify-send",
        args: ["--app-name=chernabog", "--", shown.title, shown.message],
      }),
    );
    expect(notificationCommand("win32", shown)).toEqual(Option.none());
  });
});

describe("DesktopNotifier", () => {
  effect("runs the platform's program", () =>
    Effect.gen(function* () {
      const ran: Array<ReadonlyArray<string>> = [];
      yield* notifyOn("linux", running(ran, Option.some(0)));

      expect(ran).toEqual([
        ["notify-send", "--app-name=chernabog", "--", shown.title, shown.message],
      ]);
    }),
  );

  effect("never fails its caller: a program missing or failing shows nothing", () =>
    Effect.gen(function* () {
      const ran: Array<ReadonlyArray<string>> = [];
      yield* notifyOn("linux", running(ran, Option.none()));
      yield* notifyOn("darwin", running(ran, Option.some(1)));

      expect(ran.map((each) => each[0])).toEqual(["notify-send", "osascript"]);
    }),
  );

  effect("runs nothing where it has no program", () =>
    Effect.gen(function* () {
      const ran: Array<ReadonlyArray<string>> = [];
      yield* notifyOn("win32", running(ran, Option.some(0)));

      expect(ran).toEqual([]);
    }),
  );

  const recorded: Array<DesktopNotification> = [];

  effect("records what it would show, for tests", () =>
    DesktopNotifier.use((notifier) => notifier.notify(shown)).pipe(
      Effect.andThen(
        Effect.sync(() => {
          expect(recorded).toEqual([shown]);
        }),
      ),
      Effect.provide(DesktopNotifier.recording(recorded)),
    ),
  );
});
