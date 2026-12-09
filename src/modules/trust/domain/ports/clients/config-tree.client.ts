import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

import { type ConfigTreeUnavailable } from "../../trust-record/trust-record.errors.ts";

// A checkout's .chernabog/ as git has it: the tree a person trusts, and what a
// person reviews before trusting it.
// What changed on the default branch between a trusted commit and the commit
// a tree was read at, for an automatic trust (#924) to judge.
export type ConfigHistory = {
  // The first-parent commits after the trusted one, oldest first.
  readonly commits: ReadonlyArray<string>;
  // Every path that differs between the trusted commit and the head.
  readonly changedPaths: ReadonlyArray<string>;
  // The packages the trusted commit's .chernabog/package.json reads from the
  // repo (`chernabog.fromRepo`), as paths.
  readonly packagePaths: ReadonlyArray<string>;
};

export type ConfigTreeClientService = {
  // The commit on the default branch whose trusted tree is `tree`, as git has
  // it now without asking origin; none when the branch holds another tree.
  readonly commitOf: (
    path: string,
    tree: string,
  ) => Effect.Effect<Option.Option<string>, ConfigTreeUnavailable>;
  // What changed since `commit`, when the default branch's head still holds
  // `tree` and `commit` is its ancestor; unavailable when history was
  // rewritten or the branch moved.
  readonly historySince: (
    path: string,
    commit: string,
    tree: string,
  ) => Effect.Effect<ConfigHistory, ConfigTreeUnavailable>;
  // The tree hash of .chernabog/ on the config branch, GitHub's default,
  // asked of origin and fetched first.
  readonly treeOf: (path: string) => Effect.Effect<string, ConfigTreeUnavailable>;
  // The same, as git has it now, without asking origin: quick, for showing
  // whether a repo is trusted rather than deciding it.
  readonly localTreeOf: (path: string) => Effect.Effect<string, ConfigTreeUnavailable>;
  // What changed in .chernabog/ from `previous` to `tree`, or, with none, every
  // file it holds: the text a person reads before trusting it.
  readonly changesSince: (
    path: string,
    previous: Option.Option<string>,
    tree: string,
  ) => Effect.Effect<string, ConfigTreeUnavailable>;
};

export class ConfigTreeClient extends Context.Service<ConfigTreeClient, ConfigTreeClientService>()(
  "ConfigTreeClient",
) {}
