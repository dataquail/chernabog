// The settings the SDK's blocks read, as schemas a recipe includes in its own:
// `settings: Schema.Struct({ ...Settings.Ci.fields, promoteFrom: Schema.String })`.
// A repo sets them in .chernabog/config.yaml, once for every flow under
// `settings:`, or for one under `flows.<name>.settings`. Each block reads its
// own keys with core's Settings.read, so a recipe that leaves a block's
// schema out still runs it, on what config.yaml set.
//
// Until core's next major (ADR 0005), a setting the flow's settings leave
// out falls back to config.yaml's old key, which the binary still gives
// every flow as Repo's: `limits.ciRounds` for `ciRounds`, `labels` for
// `labels`, `baseBranch` for `base`, and so on.

import {
  APP_REVIEWER,
  type FlowLabel,
  Repo,
  type RepoSettings,
  Settings as CoreSettings,
} from "@chernabog/core";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

export const FlowSettings = CoreSettings.FlowSettings;

export type FlowSettings = CoreSettings.FlowSettings;

export type SettingsSchema = CoreSettings.SettingsSchema;

// Decodes the flow's settings with `schema`: the flow's own, or a part of it.
export const read = CoreSettings.read;

const Strings = Schema.Array(Schema.String);

// A YAML null turns the setting off.
const Nullable = <S extends Schema.Constraint>(schema: S) =>
  Schema.optionalKey(Schema.NullOr(schema));

const Count = (description: string) => Schema.optionalKey(Schema.Int.annotate({ description }));

const DURATION = /^(\d+(?:\.\d+)?)\s*(millis?|seconds?|minutes?|hours?|days?|weeks?)$/;

const UNIT_MILLIS: Readonly<Record<string, number>> = {
  milli: 1,
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
};

// "6 hours", "90 minutes": the durations config may name.
const parseDuration = (text: string) =>
  Option.fromNullishOr(DURATION.exec(text.trim())).pipe(
    Option.flatMap((match) =>
      Option.map(Record.get(UNIT_MILLIS, match[2].replace(/s$/, "")), (millis) =>
        Duration.millis(Number(match[1]) * millis),
      ),
    ),
  );

const DurationText = (description: string) =>
  Schema.optionalKey(
    Schema.String.pipe(
      Schema.check(
        Schema.makeFilter(
          (text: string) =>
            Option.isSome(parseDuration(text)) || `"${text}" is not a duration, such as "6 hours"`,
        ),
      ),
    ).annotate({ description }),
  );

// The labels the SDK's issue-to-pull-request blocks put on issues and pull
// requests, by what each means.
export const LabelNames = Schema.Struct({
  eligible: Schema.String,
  inProgress: Schema.String,
  needsReview: Schema.String,
  changesRequested: Schema.String,
  approved: Schema.String,
  needsHuman: Schema.String,
  needsClarification: Schema.String,
  stale: Schema.String,
  // The automated path: a pull request merges only when it carries this.
  ship: Schema.String,
  // The hybrid path, for people reading GitHub: a person started the work. No block decides anything from it.
  hybrid: Schema.String,
});

export type LabelNames = typeof LabelNames.Type;

export const DEFAULT_LABEL_NAMES: LabelNames = {
  eligible: "auto:eligible",
  inProgress: "auto:in-progress",
  needsReview: "auto:needs-review",
  changesRequested: "auto:changes-requested",
  approved: "auto:approved",
  needsHuman: "auto:needs-human",
  needsClarification: "auto:needs-clarification",
  stale: "auto:stale",
  ship: "auto:ship",
  hybrid: "hybrid",
};

const name = Schema.optionalKey(Schema.String);

export const Labels = Schema.Struct({
  labels: Schema.optionalKey(
    Schema.Struct({
      eligible: name,
      inProgress: name,
      needsReview: name,
      changesRequested: name,
      approved: name,
      needsHuman: name,
      needsClarification: name,
      stale: name,
      ship: name,
      hybrid: name,
      // Only pr.readyForPerson's: not one of the label set every flow declares.
      readyForPerson: name,
      // Only the reviewer App's review flows': asks it for a review (#477).
      review: name,
      // Only the triage flows': marks the issues they write.
      triage: name,
    }).annotate({ description: "The label names the SDK's blocks use, by what each means." }),
  ),
});

// The label names, each one the flow's settings give over the repo's.
export const labels = Effect.gen(function* () {
  const repo = yield* Repo;
  const { readyForPerson: _, review: __, triage: ___, ...own } = (yield* read(Labels)).labels ?? {};

  return { ...DEFAULT_LABEL_NAMES, ...repo.labels, ...own } satisfies LabelNames;
});

// The label pr.readyForPerson gives a pull request a person takes on next,
// as what the run was for: auto:ready-for-person, unless the flow's settings
// name another (labels.readyForPerson). Unlike auto:needs-human, it stops no
// flow from picking the pull request up.
export const READY_FOR_PERSON = "auto:ready-for-person";

export const readyForPerson = Effect.map(
  read(Labels),
  (own) => own.labels?.readyForPerson ?? READY_FOR_PERSON,
);

// For the flow's labels, so `chernabog labels` creates it, by its name.
export const readyForPersonLabel = Effect.map(readyForPerson, (label): FlowLabel => ({
  name: label,
  color: "0e8a16",
  description: "Chernabog did its part; a person takes the next step, such as merging",
}));

// The label a person adds to a pull request to ask the reviewer App for a
// review, which a pull request can't ask of an App (#477): chernabog:review,
// unless the flow's settings name another (labels.review). The review run
// takes it off as it starts.
export const REVIEW_LABEL = "chernabog:review";

export const reviewLabel = Effect.map(read(Labels), (own) => own.labels?.review ?? REVIEW_LABEL);

// For the reviewer App's flows' labels, so `chernabog labels` creates it.
export const reviewFlowLabel = Effect.map(reviewLabel, (label): FlowLabel => ({
  name: label,
  color: "1d76db",
  description: "Asks the reviewer App to review this pull request",
}));

// The label the triage flows put on every issue they write, and read back to
// find the runs those issues name: triage, unless the flow's settings name
// another (labels.triage).
export const TRIAGE_LABEL = "triage";

export const triageLabel = Effect.map(read(Labels), (own) => own.labels?.triage ?? TRIAGE_LABEL);

// For a triage flow's labels, so `chernabog labels` creates it.
export const TRIAGE_LOOK = {
  color: "d93f0b",
  description: "Written by chernabog's triage of runs that ended badly",
};

export const triageFlowLabel = Effect.map(triageLabel, (label): FlowLabel => ({
  name: label,
  ...TRIAGE_LOOK,
}));

const LOOK = {
  eligible: { color: "0e8a16", description: "Queued for an unattended run; removed on claim" },
  inProgress: { color: "fbca04", description: "An unattended run owns this issue" },
  needsReview: {
    color: "1d76db",
    description: "PR is open and green; waiting for a person to review it",
  },
  changesRequested: { color: "e99695", description: "Review comments posted; waiting for a push" },
  approved: { color: "0e8a16", description: "Approved by an agent review; a person merges" },
  needsHuman: {
    color: "b60205",
    description: "A loop cap or a rule stopped the run; a person takes over",
  },
  needsClarification: {
    color: "d876e3",
    description: "Questions are on the issue; answer, then requeue",
  },
  stale: { color: "7f8c8d", description: "No push before the staleness timeout" },
  ship: {
    color: "5319e7",
    description: "The automated path: chernabog implements, and merges once a review approves",
  },
  hybrid: {
    color: "bfd4f2",
    description: "The hybrid path: a person worked on it with an agent; a person merges",
  },
} satisfies Readonly<
  Record<keyof LabelNames, { readonly color: string; readonly description: string }>
>;

// The label set, with the look `chernabog labels` gives each.
export const labelSet = (names: LabelNames): ReadonlyArray<FlowLabel> =>
  Struct.keys(LOOK).map((key) => ({
    name: names[key],
    ...LOOK[key],
  }));

// For a flow's `labels`: the label set under the names its settings give.
export const declaredLabels = Effect.map(labels, labelSet);

export const Base = Schema.Struct({
  base: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The branch the flow's work starts from and its pull requests target, such as develop in git flow. Unset: the repo's default branch.",
    }),
  ),
});

// The integration base: the branch new work starts from and merges into. It
// is the flow's to choose, never the branch .chernabog/ is read from, which
// is GitHub's default; a flow that leaves it out targets that default (or
// config.yaml's deprecated baseBranch).
export const base = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Base);

  return own.base ?? repo.baseBranch;
});

// How many times a fix loop that has spent its rounds starts over in a fresh
// agent session before a person is asked (#910).
export const DEFAULT_FRESH_ATTEMPTS = 1;

const FreshAttemptsField = Count(
  "Times the agent starts over in a fresh session, told what failed and what was tried, once its fix rounds are spent, before a person takes over (1 by default; 0 goes straight to a person).",
);

export const Ci = Schema.Struct({
  ciRounds: Count(
    "Pushes to fix red CI in one attempt (5 by default), before the agent starts over in a fresh session (freshAttempts) or a person takes over.",
  ),
  freshAttempts: FreshAttemptsField,
  ciTimeout: DurationText('How long CI may stay pending before a person looks, such as "2 hours".'),
  ciGates: Schema.optionalKey(
    Schema.Literals(["required", "every"]).annotate({
      description:
        "The checks that must pass: those the base branch requires (every check when it requires none, or GitHub won't say), or every check.",
    }),
  ),
  ciOptionalFailures: Schema.optionalKey(
    Schema.Literals(["hold", "ignore"]).annotate({
      description:
        "Whether a failing check that doesn't gate still makes CI red (hold), or is left alone (ignore).",
    }),
  ),
});

// The CI gate's policy, for Ci.verdict: required checks gate, and any
// failing check holds, unless the flow's settings say otherwise.
export const ciGate = Effect.map(read(Ci), (own) => ({
  gates: own.ciGates ?? "required",
  optionalFailures: own.ciOptionalFailures ?? "hold",
}));

export const ci = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Ci);

  return {
    rounds: own.ciRounds ?? repo.limits.ciRounds,
    freshAttempts: own.freshAttempts ?? DEFAULT_FRESH_ATTEMPTS,
    timeout: Option.getOrElse(
      Option.flatMap(Option.fromUndefinedOr(own.ciTimeout), parseDuration),
      () => repo.limits.ciTimeout,
    ),
  };
});

export const LocalGate = Schema.Struct({
  localGate: Schema.optionalKey(
    Strings.annotate({
      description: "Commands the change must pass before its pull request opens.",
    }),
  ),
  localGateRounds: Count(
    "Agent attempts to get the local gate passing in one attempt (5 by default), before the agent starts over in a fresh session (freshAttempts) or a person takes over.",
  ),
  freshAttempts: FreshAttemptsField,
  install: Nullable(
    Schema.String.annotate({
      description: "Run in a fresh worktree before the agent starts. null for none.",
    }),
  ),
});

// A flow's install over the repo's; null for none.
const installOf = (own: typeof LocalGate.Type, repo: RepoSettings) =>
  Option.match(Option.fromUndefinedOr(own.install), {
    onNone: () => repo.install,
    onSome: Option.fromNullOr,
  });

export const localGate = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(LocalGate);

  return {
    commands: own.localGate ?? repo.localGate,
    rounds: own.localGateRounds ?? repo.limits.localGateRounds,
    freshAttempts: own.freshAttempts ?? DEFAULT_FRESH_ATTEMPTS,
    install: installOf(own, repo),
  };
});

export const Reviewers = Schema.Struct({
  reviewers: Schema.optionalKey(
    Strings.annotate({
      description:
        "The reviewer pool: people by GitHub login, and the team's reviewer App as app:reviewer (apps: in config.yaml). A pull request with green CI asks one of the people at random to review it, never its author; each needs write access, since the reviewer merges on the automated path. The App reviews through its chernabog review check instead of being asked.",
    }),
  ),
  reviewRounds: Count("Re-reviews of one pull request before a person takes over."),
});

// The reviewer pool, split: `pool` is the people, by login, whom a pull
// request asks for a review; `apps` are the team's Apps it names as
// app:<role>, which review through their check and are never asked. An
// app:<role> with no App under apps: names none, which config refuses as it
// loads.
export const reviewers = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Reviewers);
  const named = own.reviewers ?? repo.reviewers ?? [];

  return {
    pool: named.filter((entry) => !entry.startsWith(APP_REVIEWER)),
    apps: named.flatMap((entry) =>
      Option.toArray(
        Option.flatMap(
          Option.liftPredicate(entry, (app) => app.startsWith(APP_REVIEWER)),
          (app) => Record.get(repo.apps ?? {}, app.slice(APP_REVIEWER.length)),
        ),
      ),
    ),
    rounds: own.reviewRounds ?? repo.limits.reviewRounds,
  };
});

// The arbiter settles a review loop's dead end before a person is asked.
export const Arbiter = Schema.Struct({
  arbiterRounds: Count(
    "Times the arbiter rules on one pull request before its next dead end goes to a person (1 by default; 0 sends every dead end to a person).",
  ),
});

export const DEFAULT_ARBITER_ROUNDS = 1;

export const arbiter = Effect.gen(function* () {
  const own = yield* read(Arbiter);

  return { rounds: own.arbiterRounds ?? DEFAULT_ARBITER_ROUNDS };
});

export const Rules = Schema.Struct({
  humanOnly: Schema.optionalKey(
    Strings.annotate({
      description:
        "Decisions the agent must stop for and leave to a person, beyond the repo's and the machine's.",
    }),
  ),
  humanOnlyPaths: Schema.optionalKey(
    Strings.annotate({
      description:
        "Paths a change must not touch; one that does goes to a person instead of a pull request.",
    }),
  ),
  notes: Schema.optionalKey(Strings.annotate({ description: "Repo facts the agent should know." })),
});

// The rules an agent works by. humanOnly adds to the repo's and the machine's,
// so a flow's settings never drop a decision someone left to a person.
export const rules = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Rules);

  return {
    humanOnly: [...repo.humanOnly, ...(own.humanOnly ?? [])],
    humanOnlyPaths: own.humanOnlyPaths ?? repo.humanOnlyPaths,
    notes: own.notes ?? repo.notes,
  };
});

export const Board = Schema.Struct({
  board: Nullable(
    Schema.Struct({
      projectNumber: Schema.Int,
      readyStatus: Schema.String,
      inProgressStatus: Schema.String,
    }).annotate({
      description:
        "The GitHub project board an issue moves across as it is claimed. null for none.",
    }),
  ),
});

export const board = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Board);

  return Option.match(Option.fromUndefinedOr(own.board), {
    onNone: () => repo.board,
    onSome: Option.fromNullOr,
  });
});

export const Plans = Schema.Struct({
  planNodes: Count("The most tasks one plan may hold, its verify node aside."),
  planRounds: Count(
    "Times the agent is asked to fix a plan that fails its checks before a person takes over.",
  ),
});

export const plans = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Plans);

  return {
    nodes: own.planNodes ?? repo.limits.planNodes,
    rounds: own.planRounds ?? repo.limits.planRounds,
  };
});

export const Stacks = Schema.Struct({
  stackDepth: Count(
    "The most layers one stack may hold before the run stops starting new ones and waits for the bottom to merge.",
  ),
});

export const stackDepth = Effect.gen(function* () {
  const repo = yield* Repo;
  const own = yield* read(Stacks);

  return own.stackDepth ?? repo.limits.stackDepth;
});

export const MergeHold = Schema.Struct({
  holdMergesOnBrokenBase: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Whether an approved pull request waits to merge while CI on its base branch is red: the newest completed push run of a workflow there failed. A follow-up issue's fix still merges. Default: false.",
    }),
  ),
  mergeHoldTimeout: DurationText(
    'How long a merge may wait on a red base branch before a person takes over, such as "1 day". Default: ciTimeout in a flow document; no limit in a TypeScript recipe that parks the hold.',
  ),
});

// How long the epic organism's park waits with nothing to take up before a
// person looks: its within's setting (#860).
export const EpicWait = Schema.Struct({
  waitWithin: DurationText(
    'How long an epic waits with no layer changing and no task to start before a person looks, such as "30 days". Default: 30 days.',
  ),
});

// How long an epic waits with nothing changing before a person looks: the
// epic document's within, whose default is `byDefault`.
export const epicWaitWithin = (byDefault: Duration.Input) =>
  Effect.map(read(EpicWait), (own) =>
    Option.getOrElse(Option.flatMap(Option.fromUndefinedOr(own.waitWithin), parseDuration), () =>
      Duration.fromInputUnsafe(byDefault),
    ),
  );

// Whether merges wait while the base branch is red, and for how long at most:
// none for as long as it stays red.
export const mergeHold = Effect.map(read(MergeHold), (own) => ({
  enabled: own.holdMergesOnBrokenBase ?? false,
  timeout: Option.flatMap(Option.fromUndefinedOr(own.mergeHoldTimeout), parseDuration),
}));

// A duration in words, in the largest unit it is a whole number of, as a
// team writes one: "2 hours", "1 day", "90 seconds".
const UNITS: ReadonlyArray<readonly [string, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
];

const inWords = (duration: Duration.Duration) => {
  const millis = Duration.toMillis(duration);
  const [unit, size] = UNITS.find(([, each]) => millis % each === 0) ?? ["millisecond", 1];
  const count = millis / size;

  if (count === 1) {
    return `1 ${unit}`;
  }

  return `${count} ${unit}s`;
};

type NamedDuration = { readonly duration: Duration.Duration; readonly text: string };

// The duration the team sets as `setting` itself, and its words.
const ownDuration = (setting: string) =>
  Effect.map(read(Schema.Struct({ [setting]: Schema.optionalKey(Schema.Unknown) })), (own) =>
    Option.flatMap(
      Option.filter(Option.fromUndefinedOr(own[setting]), Predicate.isString),
      (text) => Option.map(parseDuration(text), (duration): NamedDuration => ({ duration, text })),
    ),
  );

// ciTimeout as Settings.ci reads it: the flow's, else config.yaml's
// deprecated limits.ciTimeout, key by key.
const ciTimeoutNamed = Effect.flatMap(ownDuration("ciTimeout"), (own) =>
  Option.match(own, {
    onNone: () =>
      Effect.map(Repo.use(Effect.succeed), (repo) =>
        Option.some<NamedDuration>({
          duration: repo.limits.ciTimeout,
          text: inWords(repo.limits.ciTimeout),
        }),
      ),
    onSome: () => Effect.succeed(own),
  }),
);

// What a duration setting reads when the team sets none of it, as the blocks
// that declare it read it: ciTimeout its deprecated limit, mergeHoldTimeout
// ciTimeout, as pr.land's hold does.
const durationFallbacks = {
  ciTimeout: ciTimeoutNamed,
  mergeHoldTimeout: ciTimeoutNamed,
};

// The duration a flow's setting comes to (a park's within, #860), and its
// words, as the blocks that declare the setting read it, fallbacks included;
// none when neither the team nor a fallback gives one.
export const durationNamed = (setting: string) =>
  Effect.flatMap(ownDuration(setting), (own) =>
    Option.match(own, {
      onNone: () =>
        Option.match(
          Option.fromUndefinedOr(
            Object.entries(durationFallbacks).find(([named]) => named === setting),
          ),
          {
            onNone: () => Effect.succeedNone,
            onSome: ([, fallback]) => fallback,
          },
        ),
      onSome: () => Effect.succeed(own),
    }),
  );

// How long a flow document's block waits inside its run at most (ADR 25,
// decision 11): ci.await for CI, pr.land holding a merge.
// Well inside the hub's bound on a spoke's phase (four hours by default, ADR
// 23 decision 4), which the run has already spent some of, so the hub never
// ends the run failed while it waits. Not a setting: a test shortens it.
export const InRunWaitMost = Context.Reference<Duration.Duration>(
  "@chernabog/sdk/Settings/InRunWaitMost",
  { defaultValue: () => Duration.hours(1) },
);
