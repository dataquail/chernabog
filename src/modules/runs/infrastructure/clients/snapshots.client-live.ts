// The snapshots of `.chernabog/` under the home (#926), as the folder holds
// them, each with when it was last made or read (its modification time,
// which `snapshotTree` sets as it reads one), and the trees the repos this
// process loaded run now. A half-made one was last used when anything in it,
// or in its node_modules, was last written: an install writes there, not to
// its root, and one running past the hour must not be swept from under it.

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";

import { Exec } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import { SnapshotsClient } from "../../domain/ports/clients/snapshots.client.ts";
import { CleanupFailed } from "../../domain/run/run.errors.ts";
import { type SnapshotEntry } from "../../domain/snapshot/snapshot.value-object.ts";
import { diskUsage } from "../runtime/disk-usage.ts";

const PARTIAL = /\.partial-/;

const failed = (error: { readonly message: string }) =>
  new CleanupFailed({ message: error.message });

export const SnapshotsClientLive = (loadedTrees: ReadonlyArray<string>) =>
  Layer.effect(
    SnapshotsClient,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const exec = yield* Exec;
      const folder = homePaths((yield* Home).root).snapshots;

      // When a path was last written, in milliseconds; 0 when that can't be told.
      const writtenAt = (path: string) =>
        fs.stat(path).pipe(
          Effect.map((info) =>
            Option.getOrElse(
              Option.map(info.mtime, (at) => at.getTime()),
              () => 0,
            ),
          ),
          Effect.orElseSucceed(() => 0),
        );

      // The paths of what a folder holds; none when it can't be read.
      const within = (path: string) =>
        fs.readDirectory(path).pipe(
          Effect.map((names) => names.map((name) => `${path}/${name}`)),
          Effect.orElseSucceed((): ReadonlyArray<string> => []),
        );

      // The newest write to a half-made snapshot: its root, what it and its
      // .chernabog/ hold, and what the install has put in node_modules.
      const lastWriteIn = (path: string) =>
        Effect.gen(function* () {
          const paths = [
            path,
            ...(yield* within(path)),
            ...(yield* within(`${path}/.chernabog`)),
            ...(yield* within(`${path}/.chernabog/node_modules`)),
          ];

          const times = yield* Effect.forEach(paths, writtenAt);

          return Arr.reduce(times, 0, Order.max(Order.Number));
        });

      // An entry removed since the folder was read is none.
      const entryOf = (name: string) =>
        fs.stat(`${folder}/${name}`).pipe(
          Effect.andThen(() => {
            const path = `${folder}/${name}`;

            if (PARTIAL.test(name)) {
              return lastWriteIn(path);
            }

            return writtenAt(path);
          }),
          Effect.map((usedAt) =>
            Option.some<SnapshotEntry>({ name, path: `${folder}/${name}`, usedAt }),
          ),
          Effect.orElseSucceed(() => Option.none<SnapshotEntry>()),
        );

      const list = Effect.gen(function* () {
        if (!(yield* fs.exists(folder))) {
          return [];
        }

        const names = yield* fs.readDirectory(folder);

        return (yield* Effect.forEach(names, entryOf)).flatMap(Option.toArray);
      }).pipe(Effect.mapError(failed));

      return SnapshotsClient.of({
        list,
        loadedTrees,
        sizeOf: (entry) => diskUsage(entry.path).pipe(Effect.provideService(Exec, exec)),
        remove: (entry) =>
          fs.remove(entry.path, { recursive: true, force: true }).pipe(Effect.mapError(failed)),
      });
    }),
  );
