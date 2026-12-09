// The triage blocks: the atoms a flow that diagnoses the repo's runs that
// ended badly is written from. A source reads, on the hub only, how this
// machine's runs of the repo ended (core's RunHistory), and hands the ones no
// issue names yet to a run as one item, each with the end of its log. One
// agent session diagnoses them all at once, so a cause several runs share is
// one finding, and says a verdict for each: fix, person, intended or known.
// The rest read what the valves a flow puts around the verdicts need (whether
// a run worked on a triage issue, how many fixes are open), and write: an
// issue, the evidence on an issue that has the cause, a close.
//
// None of them decides what a verdict means: which labels an issue gets,
// what is closed, and when a fix goes to a person instead are the organism's.
// Every issue they write carries the triage label and two hidden markers, the
// runs it names (chernabog-triage-runs) and the verdict it was written with
// (chernabog-triage-verdict), so no run is triaged twice and a fix the
// implement flow took auto:ship off still counts as one.

import * as Core from "@chernabog/core";
import {
  activity,
  Agent,
  GitHub,
  type Json,
  NeedsHuman,
  PlanNodes,
  Repo,
  reportAs,
  Run,
  RunLog,
  StepFailed,
  type WorkItem,
  Worktree,
} from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Brand from "effect/Brand";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  defineAtom,
  defineSource,
  type FailureContext,
  IssueNumber,
  LaneId,
  ToPerson,
} from "./block.ts";
import * as Implement from "./implement.ts";
import { LABELS as PLAN_LABELS } from "./plan-labels.ts";
import { renderPrompt } from "./prompt.ts";
import * as Settings from "./settings.ts";

// The endings a source may look for. The rest end as their flows mean.
const ENDINGS = ["failed", "needs-human", "interrupted", "lost"] as const;

type Ending = (typeof ENDINGS)[number];

// A run as a triage run gets it: what RunHistory said of it, and the end of
// its log, none for a run with no log here.
const TriagedRun = Schema.Struct({
  runId: Schema.String,
  flow: Schema.String,
  persona: Schema.OptionFromNullOr(Schema.String),
  itemKey: Schema.String,
  itemTitle: Schema.OptionFromNullOr(Schema.String),
  itemUrl: Schema.OptionFromNullOr(Schema.String),
  status: Schema.String,
  summary: Schema.OptionFromNullOr(Schema.String),
  startedAt: Schema.String,
  finishedAt: Schema.String,
  coreVersion: Schema.OptionFromNullOr(Schema.String),
  configTree: Schema.OptionFromNullOr(Schema.String),
  log: Schema.OptionFromNullOr(Schema.String),
});

type TriagedRun = typeof TriagedRun.Type;

const EndedRunsItem = Schema.Struct({ runs: Schema.Array(TriagedRun) });

// The runs a triage run diagnoses, as its trigger gives them.
export type EndedRuns = ReadonlyArray<TriagedRun> & Brand.Brand<"EndedRuns">;

export const EndedRuns = Brand.nominal<EndedRuns>();

const Verdict = Schema.Literals(["fix", "person", "intended", "known"]);

type Verdict = typeof Verdict.Type;

// A run as a finding names it, without its log.
const NamedRun = Schema.Struct({
  runId: Schema.String,
  flow: Schema.String,
  itemKey: Schema.String,
  status: Schema.String,
  finishedAt: Schema.String,
});

type NamedRun = typeof NamedRun.Type;

// One root cause, as triage.diagnose journals it: its lane, what the agent
// said of it, and the runs it explains.
const FindingRecord = Schema.Struct({
  lane: Schema.String,
  verdict: Verdict,
  title: Schema.String,
  body: Schema.String,
  existing: Schema.Option(Schema.Finite),
  setupFailure: Schema.Boolean,
  runs: Schema.Array(NamedRun),
});

const Diagnosed = Schema.Struct({ findings: Schema.Array(FindingRecord), summary: Schema.String });

// A root cause, as a forEach's lane takes it.
export type Finding = {
  readonly lane: LaneId;
  readonly verdict: Verdict;
  readonly title: string;
  readonly body: string;
  readonly existing: Option.Option<IssueNumber>;
  // The runs ended on a failure of this machine's setup (its sandbox, its
  // launcher), not on the work, as the diagnosis read their logs.
  readonly setupFailure: boolean;
  readonly runs: ReadonlyArray<NamedRun>;
};

const RunIds = Schema.fromJsonString(Schema.Array(Schema.String));

// The runs an issue names, hidden in its body.
const runsMarker = (runIds: ReadonlyArray<string>) =>
  `<!-- chernabog-triage-runs ${Schema.encodeSync(RunIds)(runIds)} -->`;

const markedRuns = (body: string): ReadonlyArray<string> =>
  Option.fromNullishOr(body.match(/<!-- chernabog-triage-runs (\[.*?\]) -->/)).pipe(
    Option.flatMap((match) => Schema.decodeOption(RunIds)(match[1])),
    Option.getOrElse((): ReadonlyArray<string> => []),
  );

// The verdict an issue was written with, so open fixes are counted after the
// implement flow took auto:ship off them.
const verdictMarker = (verdict: Verdict) => `<!-- chernabog-triage-verdict ${verdict} -->`;

// Whether an issue's body says it was written with `verdict`, or says no
// verdict at all.
const writtenAs = (body: string, verdict: Verdict) =>
  body.includes(verdictMarker(verdict)) || !body.includes("<!-- chernabog-triage-verdict ");

const IssueFields = Schema.Struct({
  number: Schema.Finite,
  state: Schema.String,
  body: Schema.OptionFromNullOr(Schema.String),
  labels: Schema.Array(Schema.Struct({ name: Schema.String })),
});

type IssueFields = typeof IssueFields.Type;

const decodeIn =
  <A>(schema: Schema.Codec<A, Json>, step: string, what: string) =>
  (json: Json) =>
    Schema.decodeEffect(schema)(json).pipe(
      Effect.mapError((issue) => new StepFailed({ step, message: `${what}: ${issue.message}` })),
    );

const bodyOf = (issue: IssueFields) => Option.getOrElse(issue.body, () => "");

// Every issue carrying the triage label, open or closed.
const triageIssues = (step: string) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const repo = yield* Repo;
    const label = encodeURIComponent(yield* Settings.triageLabel);
    const issues: Array<IssueFields> = [];

    for (let page = 1; ; page++) {
      const listed = yield* github
        .request(
          "GET",
          `/repos/${repo.slug}/issues?labels=${label}&state=all&per_page=100&page=${page}`,
          Option.none(),
        )
        .pipe(Effect.flatMap(decodeIn(Schema.Array(IssueFields), step, "issues")));

      for (const issue of listed) {
        issues.push(issue);
      }

      if (listed.length < 100) {
        return issues;
      }
    }
  });

// The runs the issues name.
const namedIn = (issues: ReadonlyArray<IssueFields>): ReadonlySet<string> =>
  new Set(issues.flatMap((issue) => markedRuns(bodyOf(issue))));

// "2 days": a duration as a document writes one.
const isDurationText = (text: string): text is `${number} ${Duration.Unit}` =>
  /^\d+(?:\.\d+)? (?:nano|micro|milli|second|minute|hour|day|week)s?$/.test(text);

const durationOf = (text: string) =>
  Option.flatMap(Option.liftPredicate(text, isDurationText), Duration.fromInput);

// Core's RunHistory. A core from before it has no such export, and a process
// other than a hub provides none: either way there is no history to read.
const coreExports: { readonly RunHistory?: typeof Core.RunHistory } = Core;

const runHistory = Option.match(Option.fromUndefinedOr(coreExports.RunHistory), {
  onNone: () => Effect.succeedNone,
  onSome: (tag) => Effect.serviceOption(tag),
});

type Looking = {
  // How the runs it looks for ended.
  readonly endings: ReadonlyArray<Ending>;
  // How far back it looks, such as "2 days".
  readonly within: string;
  // The most runs one item carries, newest first.
  readonly most: number;
  // How many lines of each run's log it carries.
  readonly logLines: number;
  // The flows whose runs it leaves alone: the flow's own, so it never triages itself.
  readonly except: ReadonlyArray<string>;
};

// The runs that ended as `looking` says since its window opened, but those of
// the flows it leaves alone and those in `named`, newest first.
const endedSince = (
  history: Core.RunHistory["Service"],
  looking: Looking,
  since: string,
  named: ReadonlySet<string>,
) =>
  Effect.map(history.ended(since), (ended) =>
    ended.filter(
      (run) =>
        looking.endings.some((ending) => ending === run.status) &&
        !looking.except.includes(run.flow) &&
        !named.has(run.runId),
    ),
  );

// One item while any run is left to triage, carrying the newest of them,
// each with the end of its log. Nothing without RunHistory, as off the hub.
const endedBadly = (looking: Looking) =>
  Effect.gen(function* () {
    const history = yield* runHistory;

    if (Option.isNone(history)) {
      return [];
    }

    const window = yield* Effect.fromOption(durationOf(looking.within)).pipe(
      Effect.mapError(
        () =>
          new StepFailed({
            step: "trigger",
            message: `runs.endedBadly's within, "${looking.within}", isn't a duration, such as "2 days"`,
          }),
      ),
    );

    const since = DateTime.formatIso(DateTime.subtractDuration(yield* DateTime.now, window));

    // Asked first, since it costs no GitHub call: most ticks find nothing.
    if ((yield* endedSince(history.value, looking, since, new Set())).length === 0) {
      return [];
    }

    const named = namedIn(yield* triageIssues("trigger"));
    const left = (yield* endedSince(history.value, looking, since, named)).slice(0, looking.most);

    if (left.length === 0) {
      return [];
    }

    const runs = yield* Effect.forEach(left, (run) =>
      Effect.map(history.value.logTail(run.runId, looking.logLines), (log): TriagedRun => ({
        ...run,
        log,
      })),
    );

    const item: WorkItem = {
      key: "triage-runs",
      title: `Triage ${runs.length} run(s) that ended badly`,
      data: yield* Schema.encodeEffect(EndedRunsItem)({ runs }).pipe(
        Effect.mapError(
          (issue) => new StepFailed({ step: "trigger", message: `work item: ${issue.message}` }),
        ),
      ),
    };

    return [item];
  });

const diagnosisJsonSchema = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      description:
        "One entry per issue to write, one per root cause; together they name every run you were given exactly once",
      items: {
        type: "object",
        properties: {
          runs: {
            type: "array",
            items: { type: "string" },
            description: "The ids of the runs this root cause explains",
          },
          verdict: { type: "string", enum: ["fix", "person", "intended", "known"] },
          title: { type: "string", description: "The issue title" },
          body: { type: "string", description: "The issue body in Markdown" },
          existing: {
            type: "integer",
            description: "For known: the number of the open issue that already has this cause",
          },
          setupFailure: {
            type: "boolean",
            description:
              "True when the runs ended needs-human on a failure of this machine's setup (sandbox, container, launcher), shown in their logs, and not on the work or a person's own hand-off",
          },
        },
        required: ["runs", "verdict", "title", "body"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
} satisfies Json;

const Answer = Schema.Struct({
  issues: Schema.Array(
    Schema.Struct({
      runs: Schema.Array(Schema.String),
      verdict: Verdict,
      title: Schema.String,
      body: Schema.String,
      existing: Schema.optionalKey(Schema.Finite),
      setupFailure: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

// A fence no line of `text` closes early.
const fenceFor = (text: string) => {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));

  return "`".repeat(Math.max(3, longest + 1));
};

const orNone = (value: Option.Option<string>) => Option.getOrElse(value, () => "none");

const describeRun = (run: TriagedRun) => {
  const log = Option.getOrElse(run.log, () => "(no log: it was pruned, or never written)");
  const fence = fenceFor(log);

  const title = Option.match(run.itemTitle, { onNone: () => "", onSome: (each) => ` (${each})` });

  return [
    `### ${run.runId}`,
    "",
    `- flow: ${run.flow}, as ${Option.getOrElse(run.persona, () => "the implicit persona")}`,
    `- item: ${run.itemKey}${title} ${orNone(run.itemUrl)}`,
    `- ended: ${run.status} at ${run.finishedAt}, started ${run.startedAt}`,
    `- summary: ${orNone(run.summary)}`,
    `- core ${orNone(run.coreVersion)}, .chernabog/ tree ${orNone(run.configTree)}`,
    "",
    "The end of its log:",
    "",
    fence,
    log,
    fence,
  ].join("\n");
};

const NO_RUNS = "no new runs to triage";

// Whether a finding of `verdict` may explain a run that `earlier` verdicts
// explain already: one each of person and fix, never the same twice.
const mayExplain = (earlier: Option.Option<ReadonlySet<Verdict>>, verdict: Verdict) =>
  Option.match(earlier, {
    onNone: () => true,
    onSome: (had) =>
      had.size === 1 && (verdict === "fix" || verdict === "person") && !had.has(verdict),
  });

// The agent reads the runs against the base branch, in a read-only checkout,
// and finds their root causes, each a lane of its own. Runs an issue has
// named since the trigger looked are left out, and so is anything the agent
// names that it wasn't given, or names twice.
const diagnose = (given: EndedRuns) =>
  activity(
    "diagnose",
    Effect.gen(function* () {
      const repo = yield* Repo;
      const run = yield* Run;
      const named = namedIn(yield* triageIssues("diagnose"));
      const runs = given.filter((each) => !named.has(each.runId));

      if (runs.length === 0) {
        return { findings: [], summary: NO_RUNS };
      }

      const base = yield* Settings.base;
      const worktree = yield* (yield* Worktree).checkout("triage", `origin/${base}`);

      const prompt = yield* renderPrompt("triage", {
        repo: repo.slug,
        base,
        runs: runs.map(describeRun).join("\n\n"),
        humanOnly: repo.humanOnly,
        humanOnlyPaths: repo.humanOnlyPaths,
        notes: repo.notes,
      });

      const result = yield* (yield* Agent).run({
        cwd: worktree,
        prompt,
        sessionId: Implement.sessionIdFor(run.runId, "triage"),
        resumePrompt: Option.none(),
        outputSchema: Option.some(diagnosisJsonSchema),
        adapter: Option.none(),
      });

      const answer = yield* Schema.decodeUnknownEffect(Answer)(result.output).pipe(
        Effect.mapError(
          (issue) =>
            new StepFailed({ step: "diagnose", message: `agent answer: ${issue.message}` }),
        ),
      );

      // Only runs it was given, each once, but for a person's finding and a
      // fix of chernabog's own behaviour about the same cause (a run may be
      // in one of each); any it left out wait for the next run.
      const byId = new Map(runs.map((each) => [each.runId, each]));
      const seen = new Map<string, ReadonlySet<Verdict>>();

      const kept = answer.issues.flatMap((issue) => {
        const explained = issue.runs.flatMap((id) =>
          Option.toArray(
            Option.filter(Option.fromUndefinedOr(byId.get(id)), () =>
              mayExplain(Option.fromUndefinedOr(seen.get(id)), issue.verdict),
            ),
          ),
        );

        for (const each of explained) {
          const had = Option.getOrElse(
            Option.fromUndefinedOr(seen.get(each.runId)),
            (): ReadonlySet<Verdict> => new Set(),
          );

          seen.set(each.runId, new Set([issue.verdict, ...had]));
        }

        return Arr.match(explained, {
          onEmpty: () => [],
          onNonEmpty: (theirs) => [{ ...issue, runs: theirs }],
        });
      });

      const findings = kept.map((issue, index) => ({
        lane: `finding-${index + 1}`,
        verdict: issue.verdict,
        title: issue.title,
        body: issue.body,
        existing: Option.fromUndefinedOr(issue.existing),
        setupFailure: issue.setupFailure ?? false,
        runs: issue.runs.map((each): NamedRun => ({
          runId: each.runId,
          flow: each.flow,
          itemKey: each.itemKey,
          status: each.status,
          finishedAt: each.finishedAt,
        })),
      }));

      return {
        findings,
        summary: `diagnosed ${seen.size} run(s): ${findings.length} root cause(s)`,
      };
    }),
    Diagnosed,
  ).pipe(
    Effect.map((diagnosed) => ({
      summary: diagnosed.summary,
      findings: diagnosed.findings.map((found): Finding => ({
        ...found,
        lane: LaneId(found.lane),
        existing: Option.map(found.existing, IssueNumber),
      })),
    })),
  );

// A step's name in a lane: `own-work#finding-2`.
const inLane = (name: string, lane?: LaneId) =>
  Option.match(Option.fromUndefinedOr(lane), {
    onNone: () => name,
    onSome: (id) => `${name}#${id}`,
  });

// The issue or pull request a run's item names, as the SDK keys them:
// `issue-12`, `pr-7`, `pr-7-changes-2`.
const itemNumber = (itemKey: string) =>
  Option.map(Option.fromNullishOr(/^(?:issue|pr)-(\d+)/.exec(itemKey)), (match) =>
    Number(match[1]),
  );

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;

// Whether a run worked on triage's own: an issue triage wrote, or a pull
// request labelled triage or that closes one. Unreadable is taken as not,
// and logged.
const onTriage = (run: NamedRun, triage: ReadonlySet<number>, label: string) =>
  Option.match(itemNumber(run.itemKey), {
    onNone: () => Effect.succeed(false),
    onSome: (number) => {
      if (triage.has(number)) {
        return Effect.succeed(true);
      }

      if (!run.itemKey.startsWith("pr-")) {
        return Effect.succeed(false);
      }

      return Effect.gen(function* () {
        const github = yield* GitHub;
        const repo = yield* Repo;

        const pull = yield* github
          .request("GET", `/repos/${repo.slug}/issues/${number}`, Option.none())
          .pipe(Effect.flatMap(decodeIn(IssueFields, "own-work", `#${number}`)));

        const closes = [...bodyOf(pull).matchAll(CLOSING)].map((match) => Number(match[1]));

        return (
          pull.labels.some((each) => each.name === label) ||
          closes.some((closed) => triage.has(closed))
        );
      }).pipe(
        Effect.catch((error) =>
          RunLog.use((log) =>
            log.log(`triage: couldn't read #${number} (${error.message}); taken as not triage's`),
          ).pipe(Effect.as(false)),
        ),
      );
    },
  });

// The runs of `finding` that worked on triage's own work.
const ownWork = (finding: Finding, lane?: LaneId) =>
  activity(
    inLane("own-work", lane),
    Effect.gen(function* () {
      const label = yield* Settings.triageLabel;
      const issues = yield* triageIssues("own-work");
      const triage = new Set(issues.map((issue) => issue.number));

      const own = yield* Effect.filter(finding.runs, (run) => onTriage(run, triage, label));

      return { runs: own.map((run) => run.runId) };
    }),
    Schema.Struct({ runs: Schema.Array(Schema.String) }),
  );

// What config.yaml may set for a flow that counts its open fixes, under
// flows.<name>.settings.
const OpenFixesSetting = Schema.Struct({
  openFixes: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
      description:
        "How many fixes triage wrote may be open at once: with as many open, the next is written for a person. Unset: the flow document's most.",
    }),
  ),
});

// How many open issues triage wrote as fixes, and the most it may have.
const openFixes = (most: number, lane?: LaneId) =>
  activity(
    inLane("open-fixes", lane),
    Effect.gen(function* () {
      const own = yield* Settings.read(OpenFixesSetting);
      const issues = yield* triageIssues("open-fixes");

      const open = issues.filter(
        (issue) => issue.state === "open" && bodyOf(issue).includes(verdictMarker("fix")),
      ).length;

      return { open, most: own.openFixes ?? most };
    }),
    Schema.Struct({ open: Schema.Finite, most: Schema.Finite }),
  );

// An open issue no one has taken on: none of the labels that queue it, hand
// it to a person or make it an epic. Queued with auto:eligible and auto:ship.
// Whether it was.
const queueKnown = (issue: number) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const repo = yield* Repo;
    const names = yield* Settings.labels;

    const found = yield* github
      .request("GET", `/repos/${repo.slug}/issues/${issue}`, Option.none())
      .pipe(Effect.flatMap(decodeIn(IssueFields, "evidence", `#${issue}`)));

    const taken = [names.eligible, names.ship, names.needsHuman, PLAN_LABELS.epic];

    if (found.state !== "open" || found.labels.some((each) => taken.includes(each.name))) {
      return false;
    }

    yield* github.addLabel(issue, names.eligible);
    yield* github.addLabel(issue, names.ship);

    return true;
  });

// The issue a run's item names, when the run worked on an issue.
const issueOf = (itemKey: string) =>
  Option.filter(itemNumber(itemKey), () => itemKey.startsWith("issue-"));

// Whether `run`'s item may go back in the queue: a run of any flow ended
// done on this machine after it, so the machine is healthy now, and no run
// has taken its item up since, so no one else has it.
const mayRequeue = (run: NamedRun) =>
  Effect.gen(function* () {
    const history = yield* Effect.serviceOption(Core.RunHistory);

    if (Option.isNone(history)) {
      return false;
    }

    const later = (yield* history.value.ended(run.finishedAt)).filter(
      (each) => each.runId !== run.runId && each.finishedAt > run.finishedAt,
    );

    return (
      later.some((each) => each.status === "done") &&
      !later.some((each) => each.itemKey === run.itemKey)
    );
  });

const requeueStranded = (finding: Finding, lane?: LaneId) =>
  activity(
    inLane("requeue-stranded", lane),
    Effect.gen(function* () {
      if (!finding.setupFailure) {
        return { requeued: [] };
      }

      const github = yield* GitHub;
      const repo = yield* Repo;
      const names = yield* Settings.labels;
      const requeued: Array<number> = [];

      for (const run of finding.runs.filter((each) => each.status === "needs-human")) {
        const number = issueOf(run.itemKey);

        if (Option.isNone(number) || requeued.includes(number.value)) {
          continue;
        }

        const found = yield* github
          .request("GET", `/repos/${repo.slug}/issues/${number.value}`, Option.none())
          .pipe(Effect.flatMap(decodeIn(IssueFields, "requeue-stranded", `#${number.value}`)));

        if (found.state !== "open" || !(yield* mayRequeue(run))) {
          continue;
        }

        yield* github.removeLabel(number.value, names.needsHuman).pipe(Effect.ignore);
        yield* github.addLabel(number.value, names.eligible);

        yield* github.comment(
          number.value,
          `Triage put this back in the queue: run \`${run.runId}\` ended \`needs-human\` on a failure of this machine's setup, not on the work, and a later run has finished since, so the machine is healthy now.`,
        );

        requeued.push(number.value);
      }

      return { requeued };
    }),
    Schema.Struct({ requeued: Schema.Array(Schema.Finite) }),
  );

// Secrets the agent might have copied in, redacted once more before anything
// is written: a repo's issues may be public.
const SECRETS = [
  /\bgithub_pat_[A-Za-z0-9_]+/g,
  /\bgh[opusr]_[A-Za-z0-9]{16,}/g,
  /\bsk-ant-[A-Za-z0-9_-]+/g,
];

const scrub = (text: string) =>
  SECRETS.reduce((scrubbed, pattern) => scrubbed.replace(pattern, "[redacted]"), text);

const describeRuns = (runs: ReadonlyArray<NamedRun>) =>
  runs.map((run) => `- \`${run.runId}\`: ${run.flow} on ${run.itemKey}, ${run.status}`).join("\n");

// The label set's names a triage issue may carry beside the triage label.
const QUEUE_LABELS = ["ship", "needsHuman"] as const;

type QueueLabel = (typeof QUEUE_LABELS)[number];

type Filing = {
  readonly finding: Finding;
  readonly verdict: Verdict;
  readonly labels: ReadonlyArray<QueueLabel>;
  readonly note?: string;
  readonly lane?: LaneId;
};

const quoted = (note: string) =>
  note
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

const issueBody = (filing: Filing) => {
  const said = Option.liftPredicate(
    `The diagnosis said \`${filing.finding.verdict}\`.`,
    () => filing.finding.verdict !== filing.verdict,
  );

  const note = [...Option.toArray(Option.fromUndefinedOr(filing.note)), ...Option.toArray(said)];

  return [
    scrub(filing.finding.body),
    ...Arr.match(note, { onEmpty: () => [], onNonEmpty: (notes) => [quoted(notes.join(" "))] }),
    `Runs:\n\n${describeRuns(filing.finding.runs)}`,
    `${runsMarker(filing.finding.runs.map((run) => run.runId))}\n${verdictMarker(filing.verdict)}`,
  ].join("\n\n");
};

// Writes the finding as an issue, or finds the one an earlier attempt wrote:
// an issue that names one of its runs.
const fileIssue = (filing: Filing) =>
  activity(
    inLane("file-issue", filing.lane),
    Effect.gen(function* () {
      const github = yield* GitHub;
      const repo = yield* Repo;
      const label = yield* Settings.triageLabel;
      const names = yield* Settings.labels;
      const ids = new Set(filing.finding.runs.map((run) => run.runId));

      // A finding of the same verdict that names one of its runs; one with
      // no verdict marker is from before they were written. A fix and a
      // person's issue about one cause may share runs.
      const earlier = (yield* triageIssues("file-issue")).find(
        (issue) =>
          markedRuns(bodyOf(issue)).some((id) => ids.has(id)) &&
          writtenAs(bodyOf(issue), filing.verdict),
      );

      if (Predicate.isNotUndefined(earlier)) {
        return earlier.number;
      }

      // Made the first time with its look; GitHub answers 422 once it exists.
      yield* github
        .request(
          "POST",
          `/repos/${repo.slug}/labels`,
          Option.some({ name: label, ...Settings.TRIAGE_LOOK }),
        )
        .pipe(Effect.ignore);

      const created = yield* github.createIssue({
        title: scrub(filing.finding.title),
        body: issueBody(filing),
        labels: [label, ...filing.labels.map((each) => names[each])],
      });

      return created.number;
    }),
    Schema.Finite,
  ).pipe(
    Effect.map((number) => ({
      number: IssueNumber(number),
      summary: `#${number} ${filing.verdict} (${filing.finding.runs.length} run(s))`,
    })),
  );

const CloseReason = Schema.Literals(["completed", "not_planned", "duplicate"]);

type CloseReason = typeof CloseReason.Type;

// Closes an issue for `reason`. GitHub's duplicate reason falls back to not
// planned where GitHub has none.
const closeIssue = (issue: IssueNumber, reason: CloseReason, lane?: LaneId) =>
  activity(
    inLane(`close-issue-${issue}`, lane),
    Effect.gen(function* () {
      const github = yield* GitHub;
      const repo = yield* Repo;

      const close = (stateReason: CloseReason) =>
        github.request(
          "PATCH",
          `/repos/${repo.slug}/issues/${issue}`,
          Option.some({ state: "closed", state_reason: stateReason }),
        );

      if (reason !== "duplicate") {
        yield* close(reason);

        return;
      }

      yield* close(reason).pipe(Effect.catch(() => close("not_planned")));
    }),
  );

// What a lane of a triage run came to: what it wrote, as its end said; none
// for a lane that ended saying nothing, or skipped.
type LaneEnding = Option.Option<string>;

type Scoped<A, E, R> = (context: FailureContext) => Effect.Effect<A, E, R>;

// Each root cause's lane, beside the others. A failure going to a person has
// no item of the run's own to tell them on, so it ends the run needing one.
export const triageLaneScopes = {
  "triage.finding": <A, E, R>(finding: Finding, body: Scoped<A, E | ToPerson, R>) =>
    Effect.suspend(() => body({ pr: Option.none() })).pipe(
      PlanNodes.inLane(finding.lane),
      Effect.map((ended): LaneEnding => Option.liftPredicate(ended, Predicate.isString)),
      Effect.catchIf(
        (failure): failure is ToPerson => failure instanceof ToPerson,
        (failure) => Effect.fail(new NeedsHuman({ reason: failure.reason })),
      ),
    ),
};

// The runs that ended badly, as one item. A failure going to a person has
// nothing of the run's own to tell them on, so it ends the run needing one.
export const endedRunsSubject = {
  fields: ["runs"],
  kinds: { runs: "EndedRuns" },
  failureContext: [],
  read: (item: WorkItem) =>
    Schema.decodeUnknownEffect(EndedRunsItem)(item.data).pipe(
      Effect.mapError((issue) => new StepFailed({ step: "item", message: issue.message })),
      Effect.map((found) => ({ runs: EndedRuns(found.runs) })),
    ),
  scope: <A, E, R>(
    _trigger: { readonly runs: EndedRuns },
    _options: { readonly claims: boolean },
    body: Scoped<A, E | ToPerson, R>,
  ) =>
    Effect.suspend(() => body({ pr: Option.none() })).pipe(
      Effect.catchIf(
        (failure): failure is ToPerson => failure instanceof ToPerson,
        (failure) => Effect.fail(new NeedsHuman({ reason: failure.reason })),
      ),
    ),
  // Nothing to ask: the runs stay ended.
  stillValid: Option.none(),
};

const FINDING = "Finding: a root cause, the forEach's item over triage.diagnose's findings";

export const triageBlocks = {
  "triage.diagnose": defineAtom({
    name: "triage.diagnose",
    about:
      "Has the agent find the root cause of each run, in one session over all of them, in a read-only checkout of the flow's base branch, with the triage prompt (diagnose). Each cause comes with a verdict: fix (a flaw an agent can fix), person (the setup, or a decision a person makes), intended (the run ended as its flow means) or known (an open issue has it, as existing). Runs an issue labelled triage names since the trigger looked are left out, with no session when none is left; so is a run the agent names that it wasn't given, or names twice. Each finding is a lane of its own, for a forEach.",
    inputKinds: { runs: "EndedRuns: trigger.runs" },
    outputKinds: {
      findings: "the root causes, each a Finding with its lane, for a forEach",
      summary: "how many runs it diagnosed into how many causes, for end's summary",
    },
    outcomeKinds: {},
    stepNames: ["diagnose"],
    inputs: { runs: "required" },
    run: (input: { readonly runs: EndedRuns }) => diagnose(input.runs),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    suits: ["ended-runs"],
    contributes: { settings: Settings.Base.fields },
  }),

  "triage.ownWork": defineAtom({
    name: "triage.ownWork",
    about:
      "Reads whether any of the finding's runs worked on triage's own work: an issue labelled triage, or a pull request that is or that closes one (own-work). Comes to own when one did, so a fix triage asked for failed: a valve against a diagnosis that feeds itself. A pull request it can't read is taken as not triage's, and the run log says so.",
    inputKinds: { finding: FINDING, lane: "LaneId: the finding's lane, finding.lane" },
    outputKinds: { runs: "the ids of the runs that worked on triage's own work" },
    outcomeKinds: { own: "an object: runs, the ids of those runs" },
    inputs: { finding: "required", lane: "optional" },
    run: (input: { readonly finding: Finding; readonly lane?: LaneId }) =>
      ownWork(input.finding, input.lane),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      own: (found: { readonly runs: ReadonlyArray<string> }) =>
        Option.liftPredicate(found, () => found.runs.length > 0),
    },
    mustRoute: ["own"],
    stepNames: ["own-work"],
    contributes: {},
  }),

  "triage.verdict": defineAtom({
    name: "triage.verdict",
    about:
      "Says the verdict the diagnosis gave the finding, as an outcome to route: fix, person, intended, known with the open issue that has the cause, or known-unnamed when the diagnosis said known but named no issue. It reads only the finding, and runs no step.",
    inputKinds: { finding: FINDING },
    outputKinds: {
      verdict: "fix, person, intended or known",
      existing: "Option<IssueNumber>: for known, the open issue that has the cause",
    },
    outcomeKinds: {
      fix: "nothing",
      person: "nothing",
      intended: "nothing",
      known: "an object: existing, the IssueNumber of the open issue that has the cause",
      "known-unnamed": "nothing",
    },
    stepNames: [],
    inputs: { finding: "required" },
    run: (input: { readonly finding: Finding }) =>
      Effect.succeed({ verdict: input.finding.verdict, existing: input.finding.existing }),
    raises: [],
    outcomes: {
      fix: (said: { readonly verdict: Verdict }) =>
        Option.liftPredicate({}, () => said.verdict === "fix"),
      person: (said: { readonly verdict: Verdict }) =>
        Option.liftPredicate({}, () => said.verdict === "person"),
      intended: (said: { readonly verdict: Verdict }) =>
        Option.liftPredicate({}, () => said.verdict === "intended"),
      known: (said: { readonly verdict: Verdict; readonly existing: Option.Option<IssueNumber> }) =>
        Option.map(
          Option.filter(said.existing, () => said.verdict === "known"),
          (existing) => ({ existing }),
        ),
      "known-unnamed": (said: {
        readonly verdict: Verdict;
        readonly existing: Option.Option<IssueNumber>;
      }) =>
        Option.liftPredicate({}, () => said.verdict === "known" && Option.isNone(said.existing)),
    },
    mustRoute: ["fix", "person", "intended", "known", "known-unnamed"],
    exhaustive: true,
    contributes: {},
  }),

  "triage.openFixes": defineAtom({
    name: "triage.openFixes",
    about:
      "Counts the open issues labelled triage that were written as fixes, by their hidden verdict marker, so one the implement flow took auto:ship off still counts (open-fixes). Comes to full once as many are open as most allows: the flow's openFixes setting, or else the document's most. A valve, so a bad diagnosis can't queue fix after fix.",
    inputKinds: {
      most: "how many fixes may be open at once, unless the openFixes setting says otherwise: a number under with, or an earlier step's output under in",
      lane: "LaneId: the finding's lane, finding.lane",
    },
    outputKinds: {
      open: "how many fixes triage wrote are open",
      most: "how many may be",
    },
    outcomeKinds: { full: "an object: open and most" },
    either: ["most"],
    inputs: { most: "required", lane: "optional" },
    run: (input: { readonly most: number; readonly lane?: LaneId }) =>
      openFixes(input.most, input.lane),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      full: (count: { readonly open: number; readonly most: number }) =>
        Option.liftPredicate(count, () => count.open >= count.most),
    },
    mustRoute: ["full"],
    stepNames: ["open-fixes"],
    contributes: { settings: OpenFixesSetting.fields },
  }),

  "triage.file": defineAtom({
    name: "triage.file",
    about:
      "Writes the finding as an issue labelled triage, and the labels the document names by what they mean (ship, needsHuman), with the finding's title and body, then its note quoted, then the runs it names (file-issue). Its body carries the runs and the verdict it was written with in hidden markers (chernabog-triage-runs, chernabog-triage-verdict); written with another verdict than the diagnosis gave, it says which. Tokens are redacted from the title and body once more. An issue labelled triage that already names one of its runs is taken as written, so a repeat writes nothing twice. Its output is the issue and a summary.",
    inputKinds: {
      finding: FINDING,
      verdict: "the verdict it is written with: fix, person, intended or known",
      labels:
        "the labels it carries beside triage, by what each means: a list of ship and needsHuman",
      note: "what the issue says first of why it is written so, such as a valve's reason",
      lane: "LaneId: the finding's lane, finding.lane",
    },
    outputKinds: {
      number: "IssueNumber: the issue",
      summary: "what it wrote, for end's summary",
    },
    outcomeKinds: {},
    fixed: ["verdict", "labels"],
    either: ["note"],
    inputs: {
      finding: "required",
      verdict: "required",
      labels: "required",
      note: "optional",
      lane: "optional",
    },
    run: (input: {
      readonly finding: Finding;
      readonly verdict: Verdict;
      readonly labels: ReadonlyArray<QueueLabel>;
      readonly note?: string;
      readonly lane?: LaneId;
    }) => fileIssue(input),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    stepNames: ["file-issue"],
    contributes: { namedLabels: [Settings.triageFlowLabel] },
  }),

  "triage.addEvidence": defineAtom({
    name: "triage.addEvidence",
    about:
      "Comments the finding's evidence, its body and the runs it names, on the open issue that already has its cause (evidence). Tokens are redacted once more. An issue that is still open and carries none of auto:eligible, auto:ship, auto:needs-human or auto:epic is queued for an agent in the same step: it gets auto:eligible and auto:ship, and the comment says so. One that carries any of them, or is closed, is only commented on.",
    inputKinds: {
      finding: FINDING,
      issue: "IssueNumber: the open issue that has the cause, from triage.verdict's known",
      lane: "LaneId: the finding's lane, finding.lane",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    inputs: { finding: "required", issue: "required", lane: "optional" },
    run: (input: {
      readonly finding: Finding;
      readonly issue: IssueNumber;
      readonly lane?: LaneId;
    }) =>
      activity(
        inLane("evidence", input.lane),
        Effect.gen(function* () {
          const github = yield* GitHub;
          const queued = yield* queueKnown(input.issue);

          const said = Option.match(Option.liftPredicate(queued, Boolean), {
            onNone: () => "",
            onSome: () =>
              "\n\nNo agent had this issue: triage added `auto:eligible` and `auto:ship` to it, so an agent takes it.",
          });

          yield* github.comment(
            input.issue,
            `Triage found more runs that ended this way:\n\n${scrub(input.finding.body)}\n\n${describeRuns(input.finding.runs)}${said}`,
          );
        }),
      ),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    stepNames: ["evidence"],
    contributes: {},
  }),

  "triage.requeueStranded": defineAtom({
    name: "triage.requeueStranded",
    about:
      "Puts back in the queue the issues that runs of the finding left with a person because of this machine's setup (requeue-stranded). It acts only when the diagnosis says the runs ended on a failure of the setup, such as the sandbox or the launcher, shown in their logs; only for a run that ended needs-human on an issue that is still open; and only when the machine is healthy now (a run of any flow ended done after it) and no run has taken the issue up since. It takes auto:needs-human off, puts auto:eligible back, and comments why. A person's own hand-off, or any other ending, is left alone. Its output is the issues it requeued.",
    inputKinds: { finding: FINDING, lane: "LaneId: the finding's lane, finding.lane" },
    outputKinds: { requeued: "the numbers of the issues it put back in the queue" },
    outcomeKinds: {},
    stepNames: ["requeue-stranded"],
    inputs: { finding: "required", lane: "optional" },
    run: (input: { readonly finding: Finding; readonly lane?: LaneId }) =>
      requeueStranded(input.finding, input.lane),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "issue.close": defineAtom({
    name: "issue.close",
    about:
      "Closes the issue for the reason the document gives: completed, not_planned or duplicate, which falls back to not_planned where GitHub has no such reason (close-issue-<n>). Closing a closed issue changes nothing.",
    inputKinds: {
      issue: "IssueNumber: the issue",
      reason: "why it is closed: completed, not_planned or duplicate",
      lane: "LaneId: the lane it runs in, when it runs beside others",
    },
    outputKinds: "nothing",
    outcomeKinds: {},
    fixed: ["reason"],
    inputs: { issue: "required", reason: "required", lane: "optional" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly reason: CloseReason;
      readonly lane?: LaneId;
    }) => closeIssue(input.issue, input.reason, input.lane),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    stepNames: ["close-issue"],
    contributes: {},
  }),

  "triage.written": defineAtom({
    name: "triage.written",
    about:
      "Says what a triage run wrote, from what each finding's lane ended saying, for end's summary. It runs no step.",
    inputKinds: {
      lanes: "how each lane ended, from the forEach over triage.diagnose's findings",
      diagnosis: "triage.diagnose's summary, said when no lane wrote anything",
    },
    outputKinds: "a summary, for end's summary",
    outcomeKinds: {},
    stepNames: [],
    inputs: { lanes: "required", diagnosis: "required" },
    run: (input: { readonly lanes: ReadonlyArray<LaneEnding>; readonly diagnosis: string }) =>
      Effect.succeed(
        Option.match(
          Option.liftPredicate(input.lanes.flatMap(Option.toArray), (said) => said.length > 0),
          {
            onNone: () => input.diagnosis,
            onSome: (said) => `wrote ${said.join("; ")}`,
          },
        ),
      ),
    raises: [],
    outcomes: {},
    mustRoute: [],
    suits: ["ended-runs"],
    contributes: {},
  }),
};

export const triageSources = {
  // This machine's runs of the repo that ended as the document says, in its
  // window, but those of the flows it leaves alone and those an issue
  // labelled triage names, as one item: triage-runs.
  "runs.endedBadly": defineSource(
    "runs.endedBadly",
    "ended-runs",
    (input: Looking) => ({
      trigger: endedBadly(input).pipe(reportAs("trigger")),
      contributes: { namedLabels: [Settings.triageFlowLabel] },
    }),
    // It reads no phase, and nothing on GitHub starts what it finds: the
    // runs end on this machine.
    { events: [] },
  ),
};

export const triageSourceDescriptions = {
  "runs.endedBadly": {
    about:
      "This machine's runs of the repo that ended as endings says within the window, newest first, but the runs of the flows except names and those an issue labelled triage already names, as one item with the most newest, each with the end of its log: triage-runs. Only the daemon's triggers can read how runs ended (core's RunHistory), so a foreground run, a CI job and a binary from before it find nothing.",
    with: {
      endings:
        "how the runs it looks for ended: a list of failed, needs-human, interrupted and lost",
      within: 'how far back it looks, such as "2 days"',
      most: "the most runs one item carries",
      logLines: "how many lines of each run's log it carries",
      except: "the flows whose runs it leaves alone, such as the flow's own",
    },
    choices: { endings: ENDINGS },
  },
};
