import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

import {
  type ConfigHistory,
  ConfigTreeClient,
} from "../../domain/ports/clients/config-tree.client.ts";
import { ConfigTreeUnavailable } from "../../domain/trust-record/trust-record.errors.ts";

// Each checkout's tree of .chernabog/, by path; a checkout not listed has none.
// What changed reads as `<previous>..<tree>`, or `first trust` without a previous.
export const ConfigTreeClientFake = (
  trees: Readonly<Record<string, string>>,
  // What a checkout's history holds, for an automatic trust: the commit its
  // tree was read at, and what changed since the trusted one.
  history: {
    readonly commit?: string;
    readonly since?: Readonly<Record<string, ConfigHistory>>;
  } = {},
) => {
  const treeOf = (path: string) =>
    Effect.fromOption(Record.get(trees, path)).pipe(
      Effect.mapError(
        () =>
          new ConfigTreeUnavailable({
            message: `${path}: no .chernabog/ on the default branch; run chernabog init and merge it first`,
          }),
      ),
    );

  return Layer.succeed(
    ConfigTreeClient,
    ConfigTreeClient.of({
      treeOf,
      localTreeOf: treeOf,
      commitOf: (path) => Effect.map(treeOf(path), () => Option.fromNullishOr(history.commit)),
      historySince: (path, commit) =>
        Effect.flatMap(treeOf(path), () =>
          Effect.fromOption(Record.get(history.since ?? {}, commit)).pipe(
            Effect.mapError(
              () =>
                new ConfigTreeUnavailable({
                  message: `${path}: the trusted commit ${commit} is not in the default branch's history`,
                }),
            ),
          ),
        ),
      changesSince: (_path, previous, tree) =>
        Effect.succeed(
          Option.match(previous, {
            onNone: () => `first trust of ${tree}`,
            onSome: (from) => `${from}..${tree}`,
          }),
        ),
    }),
  );
};
