import { BunServices } from "@effect/platform-bun";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { effectAtHomeWith } from "../../../../../test/effect-test.ts";
import { Exec } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import { SnapshotsClient } from "../../domain/ports/clients/snapshots.client.ts";
import { SnapshotsClientLive } from "./snapshots.client-live.ts";

const effect = effectAtHomeWith(Exec.layer.pipe(Layer.provide(BunServices.layer)));

const opened = Effect.gen(function* () {
  const built = yield* Layer.build(SnapshotsClientLive(["current"]));

  return Context.get(built, SnapshotsClient);
});

describe("SnapshotsClientLive", () => {
  effect("lists nothing before any snapshot is made", () =>
    Effect.gen(function* () {
      const client = yield* opened;

      expect(yield* client.list).toEqual([]);
      expect(client.loadedTrees).toEqual(["current"]);
    }),
  );

  effect("lists each snapshot with when it was used, measures it, and removes it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = homePaths((yield* Home).root).snapshots;
      yield* fs.makeDirectory(`${folder}/old/.chernabog/node_modules`, { recursive: true });
      yield* fs.writeFileString(
        `${folder}/old/.chernabog/node_modules/big.js`,
        "x".repeat(64 * 1024),
      );
      const lastWeek = DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-02T12:00:00Z"));
      yield* fs.utimes(`${folder}/old`, lastWeek, lastWeek);

      const client = yield* opened;
      const entry = Option.getOrThrow(Arr.head(yield* client.list));

      expect(entry).toEqual({ name: "old", path: `${folder}/old`, usedAt: lastWeek.getTime() });

      expect(yield* client.sizeOf(entry)).toBeGreaterThanOrEqual(64 * 1024);

      yield* client.remove(entry);

      expect(yield* fs.exists(`${folder}/old`)).toBe(false);
      expect(yield* client.list).toEqual([]);
    }),
  );

  effect("ages a half-made one by the newest write an install made in it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = homePaths((yield* Home).root).snapshots;
      const partial = `${folder}/abc.partial-x1`;
      yield* fs.makeDirectory(`${partial}/.chernabog/node_modules/pkg`, { recursive: true });
      const lastWeek = DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-02T12:00:00Z"));
      const yesterday = DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-08T12:00:00Z"));
      yield* fs.utimes(`${partial}/.chernabog/node_modules/pkg`, yesterday, yesterday);
      yield* fs.utimes(`${partial}/.chernabog/node_modules`, lastWeek, lastWeek);
      yield* fs.utimes(`${partial}/.chernabog`, lastWeek, lastWeek);
      yield* fs.utimes(partial, lastWeek, lastWeek);

      const client = yield* opened;
      const entry = Option.getOrThrow(Arr.head(yield* client.list));

      expect(entry.usedAt).toBe(yesterday.getTime());
    }),
  );
});
