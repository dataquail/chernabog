import * as Schema from "effect/Schema";

// When chernabog may trust a new tree of a repo's .chernabog/ itself, with no
// person reading it (#924). Off by default, and a repo entry's alone: a
// persona has no say in what the machine trusts.
export const AutoTrustChoices = Schema.Struct({
  fromRepo: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Trust a new .chernabog/ tree automatically when only packages chernabog.fromRepo names changed and each commit was merged through a pull request one of this machine's personas approved and merged (auto:ship). Anything else, or a check that can't finish, waits for you. Code that agents wrote and approved then runs without a person reading it. Off unless true.",
    }),
  ),
});
