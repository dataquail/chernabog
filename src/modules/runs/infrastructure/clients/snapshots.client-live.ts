// The snapshots of `.chernabog/` under the home (#926), as the folder holds
// them, each with when it was last made or read (its modification time,
// which `snapshotTree` sets as it reads one), and the trees the repos this
// process loaded run now.

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Exec } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import { SnapshotsClient } from "../../domain/ports/clients/snapshots.client.ts";
import { CleanupFailed } from "../../domain/run/run.errors.ts";
import { type SnapshotEntry } from "../../domain/snapshot/snapshot.value-object.ts";
import { diskUsage } from "../runtime/disk-usage.ts";

const failed = (error: { readonly message: string }) =>
  new CleanupFailed({ message: error.message });

export const SnapshotsClientLive = (loadedTrees: ReadonlyArray<string>) =>
  Layer.effect(
    SnapshotsClient,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const exec = yield* Exec;
      const folder = homePaths((yield* Home).root).snapshots;

      // An entry removed since the folder was read is none.
      const entryOf = (name: string) =>
        fs.stat(`${folder}/${name}`).pipe(
          Effect.map((info) =>
            Option.some<SnapshotEntry>({
              name,
              path: `${folder}/${name}`,
              usedAt: Option.getOrElse(
                Option.map(info.mtime, (at) => at.getTime()),
                () => 0,
              ),
            }),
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
