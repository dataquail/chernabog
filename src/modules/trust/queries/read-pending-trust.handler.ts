import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import { Home, homePaths } from "../../../platform/home.ts";
import { ConfigTreeClient } from "../domain/ports/clients/config-tree.client.ts";
import { TrustFile } from "../storage/trust-file.schema.ts";
import {
  PendingTrust,
  PendingTrustUnreadable,
  type ReadPendingTrustPayload,
} from "./read-pending-trust.query.ts";

// The tree on the base branch, fetched from origin first as TrustRepoCommand
// fetches it, so the tree shown is the one a Trust will find (and a
// remote-tracking ref left behind is replaced), against the one trust.json
// records: one that's missing or doesn't parse trusts nothing, so everything
// .chernabog/ holds is the change.
export const readPendingTrustHandler = Effect.fn("readPendingTrustHandler")(
  function* (query: ReadPendingTrustPayload) {
    const trees = yield* ConfigTreeClient;
    const tree = yield* trees.treeOf(query.path);

    const fs = yield* FileSystem.FileSystem;
    const file = homePaths((yield* Home).root).trust;

    const trusted = (yield* fs.readFileString(file).pipe(Effect.option)).pipe(
      Option.flatMap(Schema.decodeOption(TrustFile)),
      Option.flatMap((records) => Record.get(records, query.repo)),
      Option.map((entry) => entry.tree),
    );

    const changes = yield* Effect.when(
      trees.changesSince(query.path, trusted, tree),
      Effect.succeed(!Option.contains(trusted, tree)),
    );

    return PendingTrust.make({ repo: query.repo, tree, trusted, changes });
  },
  Effect.mapError((unread) => new PendingTrustUnreadable({ message: unread.message })),
);
