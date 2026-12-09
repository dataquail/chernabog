// The triage organism (packages/recipes/documents/triage.yaml), compiled:
// its trigger against a RunHistory of the test's, and its workflow in
// Effect's in-memory workflow engine, over the SDK fakes with GitHub's issues
// kept in memory, the recipe's own prompt, and an agent that answers what
// each test says.

import {
  Agent,
  type AgentRequest,
  type EndedRun,
  GitHub,
  type Json,
  Run,
  RunHistory,
  Settings,
  Signals,
  triggerOf,
  type WorkItem,
  Worktree,
} from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Workflow from "effect/workflow/Workflow";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";

import triage from "./compiled-organisms/triage.ts";
import { effect } from "./effect-test.ts";
import { makeFake, quietLog } from "./sdk-fakes.ts";

const SLUG = "dataquail/demo";

// The issues GitHub holds, by number, and what the flow did to them.
type Issue = {
  number: number;
  state: "open" | "closed";
  stateReason: Option.Option<string>;
  title: string;
  body: string;
  labels: ReadonlyArray<string>;
};

const Fields = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  state: Schema.optionalKey(Schema.Literals(["open", "closed"])),
  state_reason: Schema.optionalKey(Schema.String),
});

const ONE_ISSUE = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)$/;
const COMMENTS = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/;

// The issue number a path names, by `pattern`.
const numberIn = (pattern: RegExp, path: string) =>
  Option.map(Option.fromNullOr(pattern.exec(path)), (match) => Number(match[1]));

const makeGitHub = (seeded: ReadonlyArray<Issue> = []) => {
  const issues = new Map<number, Issue>(seeded.map((issue) => [issue.number, { ...issue }]));
  const comments: Array<{ readonly on: number; readonly body: string }> = [];
  const requests: Array<string> = [];
  let next = 100;

  const json = (issue: Issue): Json => ({
    number: issue.number,
    state: issue.state,
    body: issue.body,
    labels: issue.labels.map((name) => ({ name })),
  });

  const fieldsOf = (body: Option.Option<Json>) =>
    Schema.decodeUnknownSync(Fields)(Option.getOrElse(body, () => ({})));

  const create = (body: Option.Option<Json>): Json => {
    const fields = fieldsOf(body);

    next += 1;

    const made: Issue = {
      number: next,
      state: "open",
      stateReason: Option.none(),
      title: fields.title ?? "",
      body: fields.body ?? "",
      labels: fields.labels ?? [],
    };

    issues.set(made.number, made);

    return json(made);
  };

  const edit = (number: number, body: Option.Option<Json>): Json => {
    const fields = fieldsOf(body);

    for (const found of Option.toArray(Option.fromUndefinedOr(issues.get(number)))) {
      for (const state of Option.toArray(Option.fromUndefinedOr(fields.state))) {
        found.state = state;
        found.stateReason = Option.fromUndefinedOr(fields.state_reason);
      }
    }

    return {};
  };

  // The GitHub port's own writes, as the triage blocks make them.
  const createIssue = (fields: {
    readonly title: string;
    readonly body: string;
    readonly labels: ReadonlyArray<string>;
  }) =>
    Effect.gen(function* () {
      requests.push(`POST /repos/${SLUG}/issues`);

      const made = create(Option.some({ ...fields, labels: [...fields.labels] }));

      const { number } = yield* Schema.decodeUnknownEffect(
        Schema.Struct({ number: Schema.Finite }),
      )(made).pipe(Effect.orDie);

      return {
        number,
        title: fields.title,
        body: fields.body,
        url: `https://github.com/${SLUG}/issues/${number}`,
        createdAt: "2026-12-08T10:00:00Z",
        labels: fields.labels,
        assignees: [],
      };
    });

  const addLabel = (number: number, label: string) =>
    Effect.sync(() => {
      requests.push(`POST /repos/${SLUG}/issues/${number}/labels`);

      for (const found of Option.toArray(Option.fromUndefinedOr(issues.get(number)))) {
        found.labels = [...found.labels, label];
      }
    });

  const removeLabel = (number: number, label: string) =>
    Effect.sync(() => {
      requests.push(`DELETE /repos/${SLUG}/issues/${number}/labels/${label}`);

      for (const found of Option.toArray(Option.fromUndefinedOr(issues.get(number)))) {
        found.labels = found.labels.filter((each) => each !== label);
      }
    });

  const comment = (on: number, body: string) =>
    Effect.sync(() => {
      requests.push(`POST /repos/${SLUG}/issues/${on}/comments`);
      comments.push({ on, body });
    });

  const request = (method: string, path: string, body: Option.Option<Json>) =>
    Effect.sync((): Json => {
      requests.push(`${method} ${path}`);

      const base = `/repos/${SLUG}`;
      const one = numberIn(ONE_ISSUE, path);
      const commentsOn = numberIn(COMMENTS, path);

      if (method === "GET" && path.startsWith(`${base}/issues?labels=triage&state=all`)) {
        if (!path.endsWith("&page=1")) {
          return [];
        }

        return [...issues.values()].flatMap((issue) =>
          Option.toArray(Option.liftPredicate(json(issue), () => issue.labels.includes("triage"))),
        );
      }

      if (method === "GET" && Option.isSome(one)) {
        return Option.match(Option.fromUndefinedOr(issues.get(one.value)), {
          onNone: (): Json => ({}),
          onSome: json,
        });
      }

      if (method === "POST" && path === `${base}/issues`) {
        return create(body);
      }

      if (method === "PATCH" && Option.isSome(one)) {
        return edit(one.value, body);
      }

      if (method === "POST" && Option.isSome(commentsOn)) {
        comments.push({ on: commentsOn.value, body: fieldsOf(body).body ?? "" });
      }

      return {};
    });

  return { issues, comments, requests, request, createIssue, comment, addLabel, removeLabel };
};

type FakeGitHub = ReturnType<typeof makeGitHub>;

// An issue a person or an earlier triage run wrote.
const seeded = (number: number, labels: ReadonlyArray<string>, body = ""): Issue => ({
  number,
  state: "open",
  stateReason: Option.none(),
  title: `#${number}`,
  body,
  labels,
});

const hoursBefore = (hours: number) =>
  DateTime.formatIso(DateTime.subtract(DateTime.nowUnsafe(), { hours }));

const ended = (
  runId: string,
  overrides: Partial<EndedRun> & { readonly hoursAgo?: number } = {},
): EndedRun => {
  const { hoursAgo = 1, ...fields } = overrides;

  return {
    runId,
    flow: "implement",
    persona: Option.some("chernabog-bot"),
    itemKey: "issue-12",
    itemTitle: Option.some("Add a thing"),
    itemUrl: Option.some("https://github.com/dataquail/demo/issues/12"),
    status: "failed",
    summary: Option.some("local gate failed twice"),
    startedAt: hoursBefore(hoursAgo + 1),
    finishedAt: hoursBefore(hoursAgo),
    coreVersion: Option.some("2.1.1"),
    configTree: Option.some("tree123"),
    ...fields,
  };
};

const newestFirst = Order.flip(Order.mapInput(Order.String, (run: EndedRun) => run.finishedAt));

// This machine's runs as RunHistory reports them, newest first, and their logs.
const historyOf = (runs: ReadonlyArray<EndedRun>, logs: Record<string, string> = {}) =>
  RunHistory.of({
    ended: (since) =>
      Effect.succeed(
        Arr.sort(
          runs.filter((run) => run.finishedAt >= since),
          newestFirst,
        ),
      ),
    logTail: (runId) => Effect.succeed(Option.fromUndefinedOr(logs[runId])),
  });

// The fake's services, with its GitHub answering from `github`, the recipe's
// own prompts, the flow's `settings`, and `answer` from the agent, which
// records what it was asked.
const servicesFor = (
  github: FakeGitHub,
  answer: (request: AgentRequest) => Json,
  settings: Settings.FlowSettings["Service"]["input"] = {},
  history: Option.Option<RunHistory["Service"]> = Option.none(),
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const configDir = yield* path.fromFileUrl(new URL("../packages/recipes", import.meta.url));
    const built = yield* Layer.build(makeFake("approve", { configDir }).services);
    const asked: Array<AgentRequest> = [];
    const checkedOut: Array<string> = [];

    const context = built.pipe(
      Context.add(GitHub, {
        ...Context.get(built, GitHub),
        request: github.request,
        createIssue: github.createIssue,
        comment: github.comment,
        addLabel: github.addLabel,
        removeLabel: github.removeLabel,
      }),
      Context.add(Settings.FlowSettings, { input: settings }),
      Context.add(Worktree, {
        ...Context.get(built, Worktree),
        checkout: (name: string, ref: string) =>
          Effect.sync(() => {
            checkedOut.push(`${name} ${ref}`);

            return `/tmp/${name}`;
          }),
      }),
      Context.add(
        Agent,
        Agent.of({
          adapters: ["claude"],
          run: (request) =>
            Effect.sync(() => {
              asked.push(request);

              return {
                sessionId: request.sessionId,
                output: answer(request),
                costUsd: Option.none(),
              };
            }),
        }),
      ),
      Context.add(Signals, Signals.of({ register: () => Effect.void })),
    );

    const withHistory = Option.match(history, {
      onNone: () => context,
      onSome: (found) => Context.add(context, RunHistory, found),
    });

    return { asked, checkedOut, context: withHistory };
  });

const triggerRun = (github: FakeGitHub, history: Option.Option<RunHistory["Service"]>) =>
  Effect.gen(function* () {
    const { context } = yield* servicesFor(github, () => ({}));

    const withHistory = Option.match(history, {
      onNone: () => context,
      onSome: (found) => Context.add(context, RunHistory, found),
    });

    return yield* Effect.provideContext(triggerOf(triage), withHistory);
  }).pipe(Effect.provide(quietLog));

const Probe = Workflow.make("triage-probe", {
  payload: {},
  success: Schema.String,
  idempotencyKey: () => "probe",
});

const summaryOf = (summary: string | void) =>
  Option.getOrElse(Option.liftPredicate(summary, Predicate.isString), () => "");

// Runs the flow's workflow on `work`, in the in-memory engine, to its end:
// its summary, or `failed`.
const workflowRun = (
  github: FakeGitHub,
  work: WorkItem,
  answer: (request: AgentRequest) => Json,
  settings: Settings.FlowSettings["Service"]["input"] = {},
  history: Option.Option<RunHistory["Service"]> = Option.none(),
) =>
  Effect.gen(function* () {
    const { asked, checkedOut, context } = yield* servicesFor(github, answer, settings, history);

    const run = Run.of({
      flow: "triage",
      runId: "00000000-0000-4000-8000-0000000000aa",
      executionId: "triage-execution",
      item: work,
    });

    const engine = yield* Layer.build(
      Probe.toLayer(() => Effect.orDie(Effect.map(triage.workflow(work), summaryOf))).pipe(
        Layer.provideMerge(WorkflowEngine.layerMemory),
        Layer.provide(Layer.succeedContext(Context.add(context, Run, run))),
        Layer.provide(quietLog),
      ),
    );

    const id = yield* Effect.provideContext(Probe.execute({}, { discard: true }), engine);

    const polled = yield* Effect.provideContext(Probe.poll(id), engine).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("2 millis"),
        until: (found) => Option.exists(found, (now) => !Predicate.isTagged(now, "Suspended")),
        times: 1000,
      }),
    );

    const summary = Option.match(polled, {
      onNone: () => "still running",
      onSome: (result) => {
        if (Predicate.isTagged(result, "Suspended")) {
          return "suspended";
        }

        return Exit.match(result.exit, { onSuccess: (gave) => gave, onFailure: () => "failed" });
      },
    });

    return { asked, checkedOut, summary };
  });

const RUN_A = "aaaaaaaa-0000-4000-8000-000000000001";
const RUN_B = "bbbbbbbb-0000-4000-8000-000000000002";
const RUN_C = "cccccccc-0000-4000-8000-000000000003";
const RUN_D = "dddddddd-0000-4000-8000-000000000004";

const marked = (runIds: ReadonlyArray<string>) =>
  `<!-- chernabog-triage-runs [${runIds.map((id) => `"${id}"`).join(",")}] -->`;

const RunsMarked = /chernabog-triage-runs (\[.*?\])/;

const runsIn = (body: string) =>
  Option.getOrElse(
    Option.map(Option.fromNullOr(RunsMarked.exec(body)), (match) => match[1]),
    () => "",
  );

// The item the trigger gives for these runs, on this GitHub.
const itemFor = (
  github: FakeGitHub,
  runs: ReadonlyArray<EndedRun>,
  logs: Record<string, string> = {},
) =>
  Effect.gen(function* () {
    const items = yield* triggerRun(github, Option.some(historyOf(runs, logs)));

    expect(items.map((found) => found.key)).toEqual(["triage-runs"]);

    return items[0];
  });

const ItemRuns = Schema.Struct({
  runs: Schema.Array(
    Schema.Struct({
      runId: Schema.String,
      log: Schema.OptionFromNullOr(Schema.String),
      persona: Schema.OptionFromNullOr(Schema.String),
    }),
  ),
});

const finding = (
  runs: ReadonlyArray<string>,
  verdict: string,
  extra: Record<string, Json> = {},
): Json => ({
  runs: [...runs],
  verdict,
  title: `${verdict}: ${runs.join(",")}`,
  body: `Root cause for ${verdict}.`,
  ...extra,
});

// The issues the flow wrote, oldest first.
const newIssues = (github: FakeGitHub) =>
  [...github.issues.values()].filter((issue) => issue.number > 100);

const promptOf = (asked: ReadonlyArray<AgentRequest>) =>
  asked.map((request) => request.prompt).join("\n");

describe("triage's trigger", () => {
  effect("finds nothing without RunHistory, as off the hub", () =>
    Effect.gen(function* () {
      const github = makeGitHub();

      expect(yield* triggerRun(github, Option.none())).toEqual([]);
      expect(github.requests).toEqual([]);
    }),
  );

  effect("finds nothing when no run ended badly lately but triage's own", () =>
    Effect.gen(function* () {
      const github = makeGitHub();

      const runs = [
        ended(RUN_A, { status: "done" }),
        ended(RUN_B, { status: "ended-at-park" }),
        ended(RUN_C, { flow: "triage" }),
        ended(RUN_D, { hoursAgo: 49 }),
      ];

      expect(yield* triggerRun(github, Option.some(historyOf(runs)))).toEqual([]);
      // Nothing worth a look costs no GitHub call.
      expect(github.requests).toEqual([]);
    }),
  );

  effect("finds nothing when every bad run is named by a triage issue, open or closed", () =>
    Effect.gen(function* () {
      const github = makeGitHub([
        { ...seeded(40, ["triage"], marked([RUN_A])), state: "closed" },
        seeded(41, ["triage"], marked([RUN_B])),
      ]);

      const runs = [ended(RUN_A), ended(RUN_B, { status: "interrupted" })];

      expect(yield* triggerRun(github, Option.some(historyOf(runs)))).toEqual([]);
    }),
  );

  effect("hands the workflow the untriaged runs, newest first, with their logs", () =>
    Effect.gen(function* () {
      const github = makeGitHub([
        seeded(40, ["triage"], marked([RUN_A])),
        seeded(41, ["triage", "auto:ship"], marked(["someone-else"])),
      ]);

      const runs = [
        ended(RUN_A),
        ended(RUN_B, { hoursAgo: 3, status: "needs-human", itemKey: "issue-41" }),
        ended(RUN_C, { hoursAgo: 2, itemKey: "pr-55-changes-1", flow: "address-review" }),
        ended(RUN_D, { hoursAgo: 5, persona: Option.none(), summary: Option.none() }),
      ];

      const work = yield* itemFor(github, runs, { [RUN_C]: "line one\nline two" });
      const data = yield* Schema.decodeUnknownEffect(ItemRuns)(work.data);

      expect(work.title).toBe("Triage 3 run(s) that ended badly");
      expect(data.runs).toEqual([
        {
          runId: RUN_C,
          log: Option.some("line one\nline two"),
          persona: Option.some("chernabog-bot"),
        },
        { runId: RUN_B, log: Option.none(), persona: Option.some("chernabog-bot") },
        { runId: RUN_D, log: Option.none(), persona: Option.none() },
      ]);
    }),
  );

  effect("takes at most the ten newest runs", () =>
    Effect.gen(function* () {
      const github = makeGitHub();

      const runs = Array.from({ length: 12 }, (_, index) =>
        ended(`run-${String(index).padStart(2, "0")}`, { hoursAgo: index + 1 }),
      );

      const work = yield* itemFor(github, runs);
      const data = yield* Schema.decodeUnknownEffect(ItemRuns)(work.data);

      expect(data.runs.map((run) => run.runId)).toEqual(runs.slice(0, 10).map((run) => run.runId));
    }),
  );
});

describe("triage's workflow", () => {
  effect("diagnoses every run in one session, in a read-only checkout of the base", () =>
    Effect.gen(function* () {
      const github = makeGitHub();

      const work = yield* itemFor(github, [ended(RUN_A), ended(RUN_B, { hoursAgo: 2 })], {
        [RUN_A]: "2026-12-08T10:00:00.000Z gate failed: 3 tests failed",
      });

      const ran = yield* workflowRun(github, work, () => ({
        issues: [finding([RUN_A, RUN_B], "intended")],
      }));

      const prompt = promptOf(ran.asked);

      expect(ran.checkedOut).toEqual(["triage origin/main"]);
      expect(ran.asked).toHaveLength(1);
      expect(prompt).toContain(`### ${RUN_A}`);
      expect(prompt).toContain("gate failed: 3 tests failed");
      expect(prompt).toContain(`### ${RUN_B}`);
      expect(prompt).not.toContain("{{");
    }),
  );

  effect("writes each verdict with its labels and state, naming its runs", () =>
    Effect.gen(function* () {
      const github = makeGitHub([seeded(50, ["bug"])]);

      const runs = [RUN_A, RUN_B, RUN_C, RUN_D].map((id, index) =>
        ended(id, { hoursAgo: index + 1 }),
      );

      const work = yield* itemFor(github, runs);

      const ran = yield* workflowRun(github, work, () => ({
        issues: [
          finding([RUN_A], "fix"),
          finding([RUN_B], "person"),
          finding([RUN_C], "intended"),
          finding([RUN_D], "known", { existing: 50 }),
        ],
      }));

      const written = newIssues(github).map((issue) => ({
        labels: issue.labels,
        state: issue.state,
        reason: issue.stateReason,
        runs: runsIn(issue.body),
      }));

      expect(written).toEqual([
        {
          labels: ["triage", "auto:ship"],
          state: "open",
          reason: Option.none(),
          runs: `["${RUN_A}"]`,
        },
        {
          labels: ["triage", "auto:needs-human"],
          state: "open",
          reason: Option.none(),
          runs: `["${RUN_B}"]`,
        },
        {
          labels: ["triage"],
          state: "closed",
          reason: Option.some("not_planned"),
          runs: `["${RUN_C}"]`,
        },
        {
          labels: ["triage"],
          state: "closed",
          reason: Option.some("duplicate"),
          runs: `["${RUN_D}"]`,
        },
      ]);
      expect(github.comments.map((comment) => comment.on)).toEqual([50]);
      expect(github.comments.map((comment) => comment.body).join("")).toContain(
        "Root cause for known.",
      );
      expect(github.requests).toContain(`POST /repos/${SLUG}/labels`);
      expect(ran.summary).toBe(
        "wrote #101 fix (1 run(s)); #102 person (1 run(s)); #103 intended (1 run(s)); #104 known (1 run(s))",
      );
    }),
  );

  effect("writes a ninth open fix for a person instead", () =>
    Effect.gen(function* () {
      const fixBody = "<!-- chernabog-triage-verdict fix -->";

      const open = Arr.range(60, 66).map((number) =>
        // The implement run took auto:ship off some, but they are still open fixes.
        seeded(
          number,
          Arr.filter(["triage", "auto:ship"], (label) => label === "triage" || number % 2 === 0),
          `${marked([`x${number}`])}\n${fixBody}`,
        ),
      );

      const github = makeGitHub([
        ...open,
        {
          ...seeded(70, ["triage", "auto:ship"], `${marked(["z"])}\n${fixBody}`),
          state: "closed",
        },
      ]);

      const work = yield* itemFor(github, [ended(RUN_A), ended(RUN_B, { hoursAgo: 2 })]);

      yield* workflowRun(github, work, () => ({
        issues: [finding([RUN_A], "fix"), finding([RUN_B], "fix")],
      }));

      const written = newIssues(github);

      expect(written.map((issue) => issue.labels)).toEqual([
        ["triage", "auto:ship"],
        ["triage", "auto:needs-human"],
      ]);
      expect(written.map((issue) => issue.body).join("")).toContain(
        "as many fixes as triage queues at once are still open",
      );
    }),
  );

  effect("holds fixes back at the openFixes setting, over the document's three", () =>
    Effect.gen(function* () {
      const fixBody = "<!-- chernabog-triage-verdict fix -->";

      const github = makeGitHub([
        seeded(60, ["triage", "auto:ship"], `${marked(["x"])}\n${fixBody}`),
      ]);

      const work = yield* itemFor(github, [ended(RUN_A)]);

      yield* workflowRun(github, work, () => ({ issues: [finding([RUN_A], "fix")] }), {
        openFixes: 1,
      });

      expect(newIssues(github).map((issue) => issue.labels)).toEqual([
        ["triage", "auto:needs-human"],
      ]);
    }),
  );

  effect("writes a known cause with no issue named for a person", () =>
    Effect.gen(function* () {
      const github = makeGitHub();
      const work = yield* itemFor(github, [ended(RUN_A)]);

      yield* workflowRun(github, work, () => ({ issues: [finding([RUN_A], "known")] }));

      const written = newIssues(github);

      expect(written.map((issue) => [issue.labels, issue.state])).toEqual([
        [["triage", "auto:needs-human"], "open"],
      ]);
      expect(written.map((issue) => issue.body).join("")).toContain("named no open issue");
      expect(github.comments).toEqual([]);
    }),
  );

  effect("writes a run on triage's own work for a person, whatever the diagnosis", () =>
    Effect.gen(function* () {
      const github = makeGitHub([seeded(41, ["triage", "auto:ship"], marked(["earlier"]))]);
      const work = yield* itemFor(github, [ended(RUN_A, { itemKey: "issue-41" })]);

      yield* workflowRun(github, work, () => ({ issues: [finding([RUN_A], "fix")] }));

      const written = newIssues(github);

      expect(written.map((issue) => issue.labels)).toEqual([["triage", "auto:needs-human"]]);
      expect(written.map((issue) => issue.body).join("")).toContain(
        "a fix triage asked for failed",
      );
    }),
  );

  effect("keeps only the runs it was given, each once, and redacts tokens it was told", () =>
    Effect.gen(function* () {
      const github = makeGitHub();
      const work = yield* itemFor(github, [ended(RUN_A)]);
      // Built at runtime, so no scanner takes this file for a leak.
      const token = `ghp_${"Ab3".repeat(12)}`;

      yield* workflowRun(github, work, () => ({
        issues: [
          finding([RUN_A, "not-given"], "person", { body: `token ${token} leaked` }),
          finding([RUN_A], "person"),
        ],
      }));

      const written = newIssues(github);
      const bodies = written.map((issue) => issue.body).join("");

      expect(written.map((issue) => issue.labels)).toEqual([["triage", "auto:needs-human"]]);
      expect(bodies).toContain("token [redacted] leaked");
      expect(bodies).not.toContain(token);
      expect(written.map((issue) => runsIn(issue.body))).toEqual([`["${RUN_A}"]`]);
    }),
  );

  effect("is safe to repeat: runs an issue names are neither diagnosed nor written again", () =>
    Effect.gen(function* () {
      const github = makeGitHub();
      const work = yield* itemFor(github, [ended(RUN_A), ended(RUN_B, { hoursAgo: 2 })]);

      // An earlier attempt wrote RUN_A's issue while the agent was diagnosing.
      const first = yield* workflowRun(github, work, () => {
        github.issues.set(90, seeded(90, ["triage"], marked([RUN_A])));

        return { issues: [finding([RUN_A], "fix"), finding([RUN_B], "person")] };
      });

      expect(newIssues(github).map((issue) => runsIn(issue.body))).toEqual([`["${RUN_B}"]`]);
      // The earlier attempt's issue is taken as written, and said.
      expect(first.summary).toBe("wrote #90 fix (1 run(s)); #101 person (1 run(s))");

      const again = yield* workflowRun(github, work, () => ({ issues: [] }));

      expect(again.asked).toEqual([]);
      expect(again.summary).toBe("no new runs to triage");
      expect(newIssues(github)).toHaveLength(1);
    }),
  );

  effect("queues the open issue a known cause is on for an agent, and says so", () =>
    Effect.gen(function* () {
      const github = makeGitHub([seeded(50, ["bug"])]);
      const work = yield* itemFor(github, [ended(RUN_A)]);

      yield* workflowRun(github, work, () => ({
        issues: [finding([RUN_A], "known", { existing: 50 })],
      }));

      expect(github.issues.get(50)?.labels).toEqual(["bug", "auto:eligible", "auto:ship"]);
      expect(github.comments).toHaveLength(1);
      expect(github.comments[0].body).toContain("triage added `auto:eligible` and `auto:ship`");
    }),
  );

  for (const [name, existing] of [
    ["auto:eligible", seeded(50, ["auto:eligible"])],
    ["auto:ship", seeded(50, ["auto:ship"])],
    ["auto:needs-human", seeded(50, ["auto:needs-human"])],
    ["auto:epic", seeded(50, ["auto:epic"])],
    ["closed", { ...seeded(50, ["bug"]), state: "closed" as const }],
  ] as const) {
    effect(`only comments on a known issue that is ${name}`, () =>
      Effect.gen(function* () {
        const github = makeGitHub([existing]);
        const work = yield* itemFor(github, [ended(RUN_A)]);

        yield* workflowRun(github, work, () => ({
          issues: [finding([RUN_A], "known", { existing: 50 })],
        }));

        expect(github.issues.get(50)?.labels).toEqual(existing.labels);
        expect(github.comments).toHaveLength(1);
        expect(github.comments[0].body).not.toContain("auto:eligible");
      }),
    );
  }

  effect("writes a person's issue and a fix for chernabog's behaviour from one cause", () =>
    Effect.gen(function* () {
      const github = makeGitHub();
      const work = yield* itemFor(github, [ended(RUN_A)]);

      yield* workflowRun(github, work, () => ({
        issues: [
          finding([RUN_A], "person", { title: "Start Docker" }),
          finding([RUN_A], "fix", { title: "Wait for Docker, don't hand off" }),
          finding([RUN_A], "fix", { title: "A third" }),
        ],
      }));

      expect(newIssues(github).map((issue) => [issue.title, issue.labels])).toEqual([
        ["Start Docker", ["triage", "auto:needs-human"]],
        ["Wait for Docker, don't hand off", ["triage", "auto:ship"]],
      ]);
    }),
  );

  const stranded = (github: FakeGitHub, doneLater: boolean) =>
    Effect.gen(function* () {
      const runs = [
        ended(RUN_A, { status: "needs-human", hoursAgo: 3 }),
        ...Arr.filter(
          [ended(RUN_B, { status: "done", itemKey: "issue-30", hoursAgo: 1 })],
          () => doneLater,
        ),
      ];

      const work = yield* itemFor(github, [runs[0]]);

      return yield* workflowRun(
        github,
        work,
        () => ({
          issues: [finding([RUN_A], "person", { setupFailure: true })],
        }),
        {},
        Option.some(historyOf(runs)),
      );
    });

  effect("puts an issue a setup failure left with a person back in the queue", () =>
    Effect.gen(function* () {
      const github = makeGitHub([seeded(12, ["auto:needs-human"])]);

      yield* stranded(github, true);

      expect(github.issues.get(12)?.labels).toEqual(["auto:eligible"]);
      expect(github.comments.find((comment) => comment.on === 12)?.body).toContain(RUN_A);
    }),
  );

  effect("leaves a stranded issue while the machine hasn't run anything since", () =>
    Effect.gen(function* () {
      const github = makeGitHub([seeded(12, ["auto:needs-human"])]);

      yield* stranded(github, false);

      expect(github.issues.get(12)?.labels).toEqual(["auto:needs-human"]);
      expect(github.comments).toEqual([]);
    }),
  );

  effect("never requeues an issue when the diagnosis names no setup failure", () =>
    Effect.gen(function* () {
      const github = makeGitHub([seeded(12, ["auto:needs-human"])]);

      const runs = [
        ended(RUN_A, { status: "needs-human", hoursAgo: 3 }),
        ended("done-1", { status: "done", hoursAgo: 1 }),
      ];

      const work = yield* itemFor(github, [runs[0]]);

      yield* workflowRun(
        github,
        work,
        () => ({ issues: [finding([RUN_A], "person")] }),
        {},
        Option.some(historyOf(runs)),
      );

      expect(github.issues.get(12)?.labels).toEqual(["auto:needs-human"]);
    }),
  );
});
