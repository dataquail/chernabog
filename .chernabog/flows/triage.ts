// Diagnoses this machine's runs of the repo that ended badly (failed,
// needs-human or interrupted) in the last two days, and routes each root
// cause so it gets fixed. One agent session reads every such run at once, so
// a cause several runs share is one finding, in a read-only checkout of the
// base branch, where it can read the flow documents, the compiled flows, the
// SDK, the recipes, chernabog's own code and their history. Every finding
// becomes an issue labelled `triage` that names its runs in a hidden marker,
// so no run is triaged twice:
//
// - fix: a flaw in a recipe, a prompt, a molecule, the SDK or chernabog's own
//   code, queued with auto:ship for the implement loop, whose fix must start
//   from a test that reproduces the failure;
// - person: the environment or the setup (Docker, a token scope, an
//   account), or anything an agent shouldn't fix, labelled auto:needs-human;
// - intended: the run ended as designed, opened and closed as not planned;
// - known: an open issue already has the cause; the runs' evidence goes on
//   it as a comment, and the triage issue is opened and closed as a duplicate.
//
// Two valves keep a bad diagnosis from feeding itself: with three fixes it
// wrote still open, another fix is written for a person instead; and a run
// on an issue or pull request of triage's own is always a person's.
//
// Only the hub's triggers read this machine's runs (core's RunHistory); the
// workflow runs in a spoke that can't, so the trigger hands it each run, with
// the end of its log, in the work item.

import {
  activity,
  Agent,
  defineFlow,
  type EndedRun,
  GitHub,
  Implement,
  type Json,
  renderPrompt,
  Repo,
  reportAs,
  Run,
  RunHistory,
  RunLog,
  StepFailed,
  type WorkItem,
  Worktree,
} from "@chernabog/sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const TRIAGE_LABEL = "triage";

// The flow's own name, whose runs it never triages.
const FLOW = "triage";

// How far back it looks, how many runs one session takes, and how much of each log.
const WINDOW_HOURS = 48;
const MAX_RUNS = 10;
const LOG_LINES = 120;

// The endings worth a look; the rest ended as their flows meant.
const BAD_ENDINGS: ReadonlySet<string> = new Set(["failed", "needs-human", "interrupted"]);

// Open fixes it wrote that stop it writing more.
const OPEN_FIXES_LIMIT = 3;

const RunIds = Schema.fromJsonString(Schema.Array(Schema.String));

const runsMarker = (runIds: ReadonlyArray<string>) =>
  `<!-- chernabog-triage-runs ${Schema.encodeSync(RunIds)(runIds)} -->`;

const markedRuns = (body: string): ReadonlyArray<string> =>
  Option.fromNullishOr(body.match(/<!-- chernabog-triage-runs (\[.*?\]) -->/)).pipe(
    Option.flatMap((match) => Schema.decodeOption(RunIds)(match[1])),
    Option.getOrElse((): ReadonlyArray<string> => []),
  );

// The verdict an issue was written with, so the valve can count open fixes
// after the implement run took auto:ship off them.
const verdictMarker = (verdict: Verdict) => `<!-- chernabog-triage-verdict ${verdict} -->`;

const isFix = (body: string) => body.includes(verdictMarker("fix"));

const IssueFields = Schema.Struct({
  number: Schema.Finite,
  state: Schema.String,
  body: Schema.OptionFromNullOr(Schema.String),
  labels: Schema.Array(Schema.Struct({ name: Schema.String })),
});

type IssueFields = typeof IssueFields.Type;

const decode =
  <A>(schema: Schema.Codec<A, Json>, what: string) =>
  (json: Json) =>
    Schema.decodeEffect(schema)(json).pipe(
      Effect.mapError(
        (issue) => new StepFailed({ step: "triage", message: `${what}: ${issue.message}` }),
      ),
    );

const bodyOf = (issue: IssueFields) => Option.getOrElse(issue.body, () => "");

// Every issue labelled triage, open or closed.
const triageIssues = Effect.gen(function* () {
  const github = yield* GitHub;
  const repo = yield* Repo;
  const issues: Array<IssueFields> = [];

  for (let page = 1; ; page++) {
    const listed = yield* github
      .request(
        "GET",
        `/repos/${repo.slug}/issues?labels=${TRIAGE_LABEL}&state=all&per_page=100&page=${page}`,
        Option.none(),
      )
      .pipe(Effect.flatMap(decode(Schema.Array(IssueFields), "issues")));

    for (const issue of listed) {
      issues.push(issue);
    }

    if (listed.length < 100) {
      return issues;
    }
  }
});

// The runs an issue it wrote already names.
const triagedIn = (issues: ReadonlyArray<IssueFields>): ReadonlySet<string> =>
  new Set(issues.flatMap((issue) => markedRuns(bodyOf(issue))));

// A run as the workflow gets it: what RunHistory said of it, the end of its
// log, and whether its item is an issue or pull request of triage's own.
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
  fromTriage: Schema.Boolean,
});

type TriagedRun = typeof TriagedRun.Type;

const TriageItem = Schema.Struct({ runs: Schema.Array(TriagedRun) });

// The issue or pull request a run's item names, as the SDK keys them:
// `issue-12`, `pr-7`, `pr-7-changes-2`.
const itemNumber = (itemKey: string) =>
  Option.map(Option.fromNullishOr(/^(?:issue|pr)-(\d+)/.exec(itemKey)), (match) =>
    Number(match[1]),
  );

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi;

// Whether a run worked on triage's own: an issue labelled triage, or a pull
// request that is, or that closes one. Unreadable is taken as not, and logged.
const fromTriage = (run: EndedRun, triage: ReadonlySet<number>) =>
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
          .pipe(Effect.flatMap(decode(IssueFields, `#${number}`)));

        const closes = [...bodyOf(pull).matchAll(CLOSING)].map((match) => Number(match[1]));

        return (
          pull.labels.some((label) => label.name === TRIAGE_LABEL) ||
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

// The runs that ended badly since the window opened, but triage's own and
// those an issue already names, newest first.
const untriaged = (history: RunHistory["Service"], triaged: ReadonlySet<string>) =>
  Effect.gen(function* () {
    const since = DateTime.subtract(yield* DateTime.now, { hours: WINDOW_HOURS });
    const ended = yield* history.ended(DateTime.formatIso(since));

    return ended.filter(
      (run) => BAD_ENDINGS.has(run.status) && run.flow !== FLOW && !triaged.has(run.runId),
    );
  });

// One item while any run is left to triage, carrying the newest few of them,
// each with the end of its log. Nothing without RunHistory, as off the hub.
// A binary whose core predates RunHistory can't run this flow at all: the
// name it imports isn't there.
const trigger = Effect.gen(function* () {
  const history = yield* Effect.serviceOption(RunHistory);

  if (Option.isNone(history)) {
    return [];
  }

  // Asked first, since it costs no GitHub call: most ticks find nothing.
  if ((yield* untriaged(history.value, new Set())).length === 0) {
    return [];
  }

  const issues = yield* triageIssues;
  const left = (yield* untriaged(history.value, triagedIn(issues))).slice(0, MAX_RUNS);

  if (left.length === 0) {
    return [];
  }

  const triage = new Set(issues.map((issue) => issue.number));

  const runs = yield* Effect.forEach(left, (run) =>
    Effect.gen(function* () {
      const found: TriagedRun = {
        ...run,
        log: yield* history.value.logTail(run.runId, LOG_LINES),
        fromTriage: yield* fromTriage(run, triage),
      };

      return found;
    }),
  );

  const item: WorkItem = {
    key: "triage-runs",
    title: `Triage ${runs.length} run(s) that ended badly`,
    data: yield* Schema.encodeEffect(TriageItem)({ runs }).pipe(
      Effect.mapError(
        (issue) => new StepFailed({ step: "trigger", message: `work item: ${issue.message}` }),
      ),
    ),
  };

  return [item];
}).pipe(reportAs("trigger"));

const Verdict = Schema.Literals(["fix", "person", "intended", "known"]);

type Verdict = typeof Verdict.Type;

const Finding = Schema.Struct({
  runs: Schema.Array(Schema.String),
  verdict: Verdict,
  title: Schema.String,
  body: Schema.String,
  existing: Schema.optionalKey(Schema.Finite),
});

type Finding = typeof Finding.Type;

const Diagnosis = Schema.Struct({ issues: Schema.Array(Finding) });

type Diagnosis = typeof Diagnosis.Type;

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
        },
        required: ["runs", "verdict", "title", "body"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
} satisfies Json;

// A fence no line of `text` closes early.
const fenceFor = (text: string) => {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));

  return "`".repeat(Math.max(3, longest + 1));
};

const orNone = (value: Option.Option<string>) => Option.getOrElse(value, () => "none");

const describeRun = (run: TriagedRun) => {
  const log = Option.getOrElse(run.log, () => "(no log: it was pruned, or never written)");
  const fence = fenceFor(log);

  return [
    `### ${run.runId}`,
    "",
    `- flow: ${run.flow}, as ${Option.getOrElse(run.persona, () => "the implicit persona")}`,
    `- item: ${run.itemKey}${Option.match(run.itemTitle, { onNone: () => "", onSome: (title) => ` (${title})` })} ${orNone(run.itemUrl)}`,
    `- ended: ${run.status} at ${run.finishedAt}, started ${run.startedAt}`,
    `- summary: ${orNone(run.summary)}`,
    `- core ${orNone(run.coreVersion)}, .chernabog/ tree ${orNone(run.configTree)}`,
    ...Option.toArray(
      Option.liftPredicate(
        "- its item is triage's own: whatever you find, it is written for a person",
        () => run.fromTriage,
      ),
    ),
    "",
    `The last ${LOG_LINES} lines of its log:`,
    "",
    fence,
    log,
    fence,
  ].join("\n");
};

// The agent reads the runs against the base branch, in a read-only checkout,
// and finds their root causes. Runs an issue has named since the trigger
// looked are left out.
const diagnose = (given: ReadonlyArray<TriagedRun>) =>
  activity(
    "diagnose",
    Effect.gen(function* () {
      const repo = yield* Repo;
      const run = yield* Run;
      const triaged = triagedIn(yield* triageIssues);
      const runs = given.filter((each) => !triaged.has(each.runId));

      if (runs.length === 0) {
        return { issues: [] };
      }

      const worktree = yield* (yield* Worktree).checkout("triage", `origin/${repo.baseBranch}`);

      const prompt = yield* renderPrompt("triage", {
        repo: repo.slug,
        base: repo.baseBranch,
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

      const answer = yield* Schema.decodeUnknownEffect(Diagnosis)(result.output).pipe(
        Effect.mapError(
          (issue) =>
            new StepFailed({ step: "diagnose", message: `agent answer: ${issue.message}` }),
        ),
      );

      // Only runs it was given, each once; any it left out wait for the next run.
      const ids = new Set(runs.map((each) => each.runId));
      const seen = new Set<string>();

      const issues = answer.issues.flatMap((issue) => {
        const kept = issue.runs.filter((id) => ids.has(id) && !seen.has(id));

        for (const id of kept) {
          seen.add(id);
        }

        if (kept.length === 0) {
          return [];
        }

        return [{ ...issue, runs: kept }];
      });

      return { issues };
    }),
    Diagnosis,
  );

// Secrets the agent might have copied in, redacted once more before anything
// is written: the repo is public.
const SECRETS = [
  /\bgithub_pat_[A-Za-z0-9_]+/g,
  /\bgh[opusr]_[A-Za-z0-9]{16,}/g,
  /\bsk-ant-[A-Za-z0-9_-]+/g,
];

const scrub = (text: string) =>
  SECRETS.reduce((scrubbed, pattern) => scrubbed.replace(pattern, "[redacted]"), text);

// What it writes for a finding, once the valves have had their say.
type Written = {
  readonly verdict: Verdict;
  readonly existing: Option.Option<number>;
  readonly note: Option.Option<string>;
};

// The verdict a finding is written with: a person's for a run on triage's own
// work, a known cause without the issue that has it, or a fix past the
// limit of open fixes.
const settle = (
  finding: Finding,
  onTriage: (runId: string) => boolean,
  openFixes: number,
): Written => {
  const existing = Option.fromUndefinedOr(finding.existing);

  if (finding.runs.some(onTriage)) {
    return {
      verdict: "person",
      existing: Option.none(),
      note: Option.some(
        `Written for a person: a run here worked on triage's own issue or pull request, so a fix triage asked for failed. The diagnosis said \`${finding.verdict}\`.`,
      ),
    };
  }

  if (finding.verdict === "known" && Option.isNone(existing)) {
    return {
      verdict: "person",
      existing,
      note: Option.some("Written for a person: the diagnosis said `known` but named no issue."),
    };
  }

  if (finding.verdict === "fix" && openFixes >= OPEN_FIXES_LIMIT) {
    return {
      verdict: "person",
      existing: Option.none(),
      note: Option.some(
        `Written for a person instead of queued for an agent: ${openFixes} fixes triage wrote are still open, and it queues no more than ${OPEN_FIXES_LIMIT} at once, so a bad diagnosis can't snowball. Add \`auto:ship\` and take \`auto:needs-human\` off to queue it.`,
      ),
    };
  }

  return { verdict: finding.verdict, existing, note: Option.none() };
};

const LABELS: Record<
  Verdict,
  (labels: { readonly ship: string; readonly needsHuman: string }) => ReadonlyArray<string>
> = {
  fix: (labels) => [TRIAGE_LABEL, labels.ship],
  person: (labels) => [TRIAGE_LABEL, labels.needsHuman],
  intended: () => [TRIAGE_LABEL],
  known: () => [TRIAGE_LABEL],
};

const describeRuns = (runs: ReadonlyArray<TriagedRun>) =>
  runs.map((run) => `- \`${run.runId}\`: ${run.flow} on ${run.itemKey}, ${run.status}`).join("\n");

// Writes each finding as an issue. Safe to repeat: a finding naming a run an
// issue already names, from an earlier attempt of this step, is not written
// again.
const writeIssues = (diagnosis: Diagnosis, given: ReadonlyArray<TriagedRun>) =>
  activity(
    "write-issues",
    Effect.gen(function* () {
      const github = yield* GitHub;
      const repo = yield* Repo;
      const issues = yield* triageIssues;
      const triaged = triagedIn(issues);
      const byId = new Map(given.map((run) => [run.runId, run]));
      const written: Array<string> = [];

      let openFixes = issues.filter(
        (issue) => issue.state === "open" && isFix(bodyOf(issue)),
      ).length;

      // Creates the label the first time; GitHub answers 422 once it exists.
      yield* github
        .request(
          "POST",
          `/repos/${repo.slug}/labels`,
          Option.some({
            name: TRIAGE_LABEL,
            color: "d93f0b",
            description: "Written by the chernabog triage flow",
          }),
        )
        .pipe(Effect.ignore);

      for (const finding of diagnosis.issues) {
        if (finding.runs.some((id) => triaged.has(id))) {
          continue;
        }

        const runs = finding.runs.flatMap((id) =>
          Option.toArray(Option.fromUndefinedOr(byId.get(id))),
        );

        const settled = settle(
          finding,
          (id) => runs.some((run) => run.runId === id && run.fromTriage),
          openFixes,
        );

        const body = [
          scrub(finding.body),
          ...Option.toArray(Option.map(settled.note, (note) => `> ${note}`)),
          `Runs:\n\n${describeRuns(runs)}`,
          `${runsMarker(finding.runs)}\n${verdictMarker(settled.verdict)}`,
        ].join("\n\n");

        // The evidence goes on the issue that has the cause first: a repeat
        // after a crash comments twice rather than not at all.
        if (settled.verdict === "known" && Option.isSome(settled.existing)) {
          yield* github.request(
            "POST",
            `/repos/${repo.slug}/issues/${settled.existing.value}/comments`,
            Option.some({
              body: `Triage found more runs that ended this way:\n\n${scrub(finding.body)}\n\n${describeRuns(runs)}`,
            }),
          );
        }

        const created = yield* github
          .request(
            "POST",
            `/repos/${repo.slug}/issues`,
            Option.some({
              title: scrub(finding.title),
              body,
              labels: [...LABELS[settled.verdict](repo.labels)],
            }),
          )
          .pipe(Effect.flatMap(decode(IssueFields, "new issue")));

        if (settled.verdict === "intended") {
          yield* github.request(
            "PATCH",
            `/repos/${repo.slug}/issues/${created.number}`,
            Option.some({ state: "closed", state_reason: "not_planned" }),
          );
        }

        if (settled.verdict === "known") {
          // GitHub's duplicate reason, or not planned where it has none.
          yield* github
            .request(
              "PATCH",
              `/repos/${repo.slug}/issues/${created.number}`,
              Option.some({ state: "closed", state_reason: "duplicate" }),
            )
            .pipe(
              Effect.catch(() =>
                github.request(
                  "PATCH",
                  `/repos/${repo.slug}/issues/${created.number}`,
                  Option.some({ state: "closed", state_reason: "not_planned" }),
                ),
              ),
            );
        }

        if (settled.verdict === "fix") {
          openFixes += 1;
        }

        written.push(`#${created.number} ${settled.verdict} (${finding.runs.length} run(s))`);
      }

      return written;
    }),
    Schema.Array(Schema.String),
  );

export default defineFlow({
  trigger,
  gate: Implement.gate,
  concurrency: 1,
  schedule: "7,37 * * * *",
  labels: [
    {
      name: TRIAGE_LABEL,
      color: "d93f0b",
      description: "Written by the chernabog triage flow",
    },
  ],
  workflow: (item) =>
    Effect.gen(function* () {
      const { runs } = yield* decode(TriageItem, "work item")(item.data);
      const written = yield* writeIssues(yield* diagnose(runs), runs);

      if (written.length === 0) {
        return "no new runs to triage";
      }

      return `wrote ${written.join("; ")}`;
    }),
});
