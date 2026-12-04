// The check runs on a commit, and making and moving one as the App the token
// is for (#790). Only an App can make a check run, and only the App that made
// it can change it.

import type {
  CheckRun,
  CheckRunConclusion,
  CheckRunOutput,
  CheckRunStatus,
  CheckRunUpdate,
  NewCheckRun,
} from "@chernabog/core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { githubGetAllPages, githubJson } from "../../../../platform/github-api.ts";

const CONCLUSIONS: ReadonlyArray<CheckRunConclusion> = [
  "success",
  "failure",
  "neutral",
  "cancelled",
  "skipped",
  "timed_out",
  "action_required",
  "stale",
];

const RestCheckRun = Schema.Struct({
  id: Schema.Finite,
  name: Schema.String,
  head_sha: Schema.String,
  status: Schema.String,
  conclusion: Schema.OptionFromNullOr(Schema.String),
  details_url: Schema.optionalKey(Schema.OptionFromNullOr(Schema.String)),
  app: Schema.optionalKey(Schema.OptionFromNullOr(Schema.Struct({ slug: Schema.String }))),
});

const RestCheckRunsPage = Schema.Struct({ check_runs: Schema.Array(RestCheckRun) });

// Actions' requested, waiting and pending are a check run not yet running.
const statusOf = (status: string): CheckRunStatus => {
  if (status === "completed" || status === "in_progress") {
    return status;
  }

  return "queued";
};

export const toCheckRun = (run: typeof RestCheckRun.Type): CheckRun => ({
  id: run.id,
  name: run.name,
  headSha: run.head_sha,
  status: statusOf(run.status),
  conclusion: Option.flatMap(run.conclusion, (said) =>
    Option.fromUndefinedOr(CONCLUSIONS.find((conclusion) => conclusion === said)),
  ),
  app: Option.map(Option.flatten(Option.fromUndefinedOr(run.app)), (app) => app.slug),
  detailsUrl: Option.flatten(Option.fromUndefinedOr(run.details_url)),
});

// What GitHub takes for a check run's page and link, left out when not given.
const shown = (check: { readonly detailsUrl?: string; readonly output?: CheckRunOutput }) => ({
  ...Option.match(Option.fromUndefinedOr(check.detailsUrl), {
    onNone: () => ({}),
    onSome: (url) => ({ details_url: url }),
  }),
  ...Option.match(Option.fromUndefinedOr(check.output), {
    onNone: () => ({}),
    onSome: (output) => ({ output }),
  }),
});

// A completed check run's conclusion, which GitHub requires with completed.
const conclusionOf = (update: CheckRunUpdate): Option.Option<CheckRunConclusion> => {
  if (update.status === "completed") {
    return Option.some(update.conclusion);
  }

  return Option.none();
};

export const readCheckRuns = (repo: string, sha: string, name: Option.Option<string>) =>
  githubGetAllPages(
    `/repos/${repo}/commits/${sha}/check-runs?per_page=100${Option.match(name, {
      onNone: () => "",
      onSome: (only) => `&check_name=${encodeURIComponent(only)}`,
    })}`,
    RestCheckRunsPage,
    (page) => page.check_runs,
  ).pipe(Effect.map((runs) => runs.map(toCheckRun).toSorted((left, right) => right.id - left.id)));

export const createCheckRun = (repo: string, check: NewCheckRun) =>
  githubJson(
    "POST",
    `/repos/${repo}/check-runs`,
    RestCheckRun,
    Option.some({
      name: check.name,
      head_sha: check.headSha,
      status: check.status,
      ...shown(check),
    }),
  ).pipe(Effect.map(toCheckRun));

export const updateCheckRun = (repo: string, id: number, update: CheckRunUpdate) =>
  githubJson(
    "PATCH",
    `/repos/${repo}/check-runs/${id}`,
    RestCheckRun,
    Option.some({
      status: update.status,
      ...Option.match(conclusionOf(update), {
        onNone: () => ({}),
        onSome: (conclusion) => ({ conclusion }),
      }),
      ...shown(update),
    }),
  ).pipe(Effect.map(toCheckRun));
