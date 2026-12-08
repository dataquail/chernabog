import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { type RepoSlug } from "../../../../kernel/repo-slug.id.ts";
import { ConfigTreeMoved } from "./trust-record.errors.ts";
import { TrustRecordRoot } from "./trust-record.root.ts";

// Whether a repo's trust record approves this tree of its .chernabog/.
const trusts = (record: Option.Option<TrustRecordRoot>, tree: string) =>
  Option.exists(record, (found) => found.tree === tree);

// A person approving a tree of a repo's .chernabog/, at `at`: the record that
// trusts it, none when it's already the trusted one.
const approve = (
  record: Option.Option<TrustRecordRoot>,
  repo: RepoSlug,
  tree: string,
  at: string,
) =>
  Option.map(
    Option.liftPredicate(tree, () => !trusts(record, tree)),
    (approved) => TrustRecordRoot.make({ repo, tree: approved, at }),
  );

// The tree on the default branch, when it's the one a person reviewed. A
// person who names none (the CLI's `trust`, which prints what it trusts as
// it trusts it) approves whatever is there.
const reviewed = (repo: RepoSlug, expected: Option.Option<string>, tree: string) =>
  Option.match(
    Option.filter(expected, (seen) => seen !== tree),
    {
      onNone: () => Result.succeed(tree),
      onSome: (seen) =>
        Result.fail(
          new ConfigTreeMoved({
            repo,
            reviewed: seen,
            found: tree,
            message: `${repo}: .chernabog/ on the default branch is ${tree.slice(0, 8)} now, not the ${seen.slice(0, 8)} reviewed; nothing was trusted, review it again`,
          }),
        ),
    },
  );

export const TrustRecordRootOps = { trusts, approve, reviewed } as const;
