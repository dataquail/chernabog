// The arbiter settles a dead end of the review loop before a person is asked
// (#909): a fresh agent session, with none of the reviewer's or author's
// context, running as the reviewer persona since only it can approve. It
// reads the pull request's diff, its issue, every review and every reply or
// dispute, and rules approve, revise or person. A ruling is recorded as the
// review it posts: an approval is `approved`, a revision a request for
// changes that carries `arbiter: true` (binding: the author can't dispute
// it, and a re-review checks only its list), and the count of rulings
// rides in every review's record after it (Phases.Reviewed).

import {
  activity,
  adapterFor,
  Agent,
  GitHub,
  type Json,
  Repo,
  Run,
  StepFailed,
  Worktree,
} from "@chernabog/core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ARBITER } from "./default-prompts.ts";
import { sessionIdFor } from "./implement.ts";
import * as Phases from "./phases.ts";
import { renderPromptOr } from "./prompt.ts";
import { closedIssue } from "./pull-request.ts";
import * as Review from "./review.ts";
import * as Settings from "./settings.ts";

export const ArbiterAnswer = Schema.Struct({
  ruling: Schema.Literals(["approve", "revise", "person"]),
  summary: Schema.String,
  changes: Schema.Array(Schema.String),
  followUps: Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String })),
});

export type ArbiterAnswer = typeof ArbiterAnswer.Type;

export const arbiterJsonSchema = {
  type: "object",
  properties: {
    ruling: { type: "string", enum: ["approve", "revise", "person"] },
    summary: { type: "string", description: "Your reasons, in Markdown, for a person to read" },
    changes: {
      type: "array",
      description: "On revise, the short, binding list of changes; otherwise empty",
      items: { type: "string" },
    },
    followUps: {
      type: "array",
      description:
        "On approve, each finding still worth doing, as a follow-up issue; otherwise empty",
      items: {
        type: "object",
        properties: { title: { type: "string" }, body: { type: "string" } },
        required: ["title", "body"],
        additionalProperties: false,
      },
    },
  },
  required: ["ruling", "summary", "changes", "followUps"],
  additionalProperties: false,
} satisfies Json;

// What the arbiter ruled, as a block routes it: `text` is the approval's
// summary, the revision's list or the reason a person decides.
export const ArbiterRuling = Schema.Struct({
  ruling: Schema.Literals(["approve", "revise", "person"]),
  text: Schema.String,
});

export type ArbiterRuling = typeof ArbiterRuling.Type;

const times = (count: number) => {
  if (count === 1) {
    return "1 time";
  }

  return `${count} times`;
};

// Whether the arbiter may rule on a pull request it has ruled on `rulings`
// times already, and if it may not, the reason a person decides by. With
// arbiterRounds 0 the arbiter is off, and the reason is the dead end's own.
export const spent = (rulings: number, rounds: number, why: string) => {
  if (rulings < rounds) {
    return Option.none<string>();
  }

  if (rounds === 0) {
    return Option.some(why);
  }

  return Option.some(
    `${why}\n\nThe arbiter has already ruled on it ${times(rulings)}, and arbiterRounds is ${rounds}, so a person decides.`,
  );
};

const asRuling = (answer: ArbiterAnswer): ArbiterRuling => {
  if (answer.ruling === "revise" && answer.changes.length === 0) {
    return {
      ruling: "person",
      text: `the arbiter asked for changes but listed none. Its reasons:\n\n${answer.summary}`,
    };
  }

  if (answer.ruling === "revise") {
    return { ruling: "revise", text: answer.changes.map((change) => `- ${change}`).join("\n") };
  }

  return { ruling: answer.ruling, text: answer.summary };
};

const linkedIssue = (pull: Parameters<typeof closedIssue>[0]) =>
  Option.match(closedIssue(pull), {
    onNone: () => Effect.succeed("The pull request names no issue."),
    onSome: (number) =>
      GitHub.use((github) => github.issue(number)).pipe(
        Effect.map((issue) => `#${issue.number} ${issue.title}\n\n${issue.body}`),
        Effect.catchTag("NotFound", () => Effect.succeed(`#${number} is gone.`)),
      ),
  });

// Every review, and every comment on the pull request's conversation, which
// holds the author's replies and disputes.
const discussion = (pullRequest: number) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const notes = (yield* github.reviewComments(pullRequest)).filter((note) => note.trusted);

    const said = (yield* github.trustedComments(pullRequest)).map(
      (comment) => `${comment.author}: ${comment.body}`,
    );

    return [...notes.map(Review.describeNote), ...said];
  });

// Files each finding worth doing as an issue the implement flow queues, and
// says so on the pull request.
const fileFollowUps = (pullRequest: number, followUps: ArbiterAnswer["followUps"]) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const { eligible } = yield* Settings.labels;
    const filed: Array<string> = [];

    for (const followUp of followUps) {
      const issue = yield* github.createIssue({
        title: followUp.title,
        body: `${followUp.body}\n\nFiled by the arbiter of #${pullRequest}.`,
        labels: [eligible],
      });

      filed.push(`- #${issue.number} ${followUp.title}`);
    }

    if (filed.length > 0) {
      yield* github.comment(
        pullRequest,
        `The arbiter filed these follow-ups from findings still worth doing:\n\n${filed.join("\n")}`,
      );
    }
  });

const ruling = (pullRequest: number, earlier: Review.ReviewResult, why: string) =>
  Effect.gen(function* () {
    const github = yield* GitHub;
    const repo = yield* Repo;
    const run = yield* Run;
    const rules = yield* Settings.rules;
    const pull = yield* github.pullRequest(pullRequest);
    const rulings = earlier.rulings ?? 0;
    const name = `arbiter-pr-${pullRequest}`;

    const adapter = yield* adapterFor(Option.some("reviewer"));
    const sessionId = sessionIdFor(run.runId, `arbiter-${rulings + 1}`);

    const answer = yield* Effect.gen(function* () {
      const worktree = yield* (yield* Worktree).checkout(name, `origin/${pull.headRef}`);

      const prompt = yield* renderPromptOr("arbiter", ARBITER, {
        pullRequest,
        title: pull.title,
        base: pull.baseRef,
        why,
        description: pull.body,
        issue: yield* linkedIssue(pull),
        discussion: yield* discussion(pullRequest),
        humanOnly: rules.humanOnly,
        notes: rules.notes,
      });

      const result = yield* (yield* Agent).run({
        cwd: worktree,
        prompt,
        sessionId,
        resumePrompt: Option.none(),
        outputSchema: Option.some(arbiterJsonSchema),
        adapter,
      });

      return yield* Schema.decodeUnknownEffect(ArbiterAnswer)(result.output).pipe(
        Effect.mapError(
          (issue) =>
            new StepFailed({
              step: `arbiter-${rulings + 1}`,
              message: `arbiter answer: ${issue.message}`,
            }),
        ),
      );
    }).pipe(Effect.ensuring(Worktree.use((tree) => tree.remove(name)).pipe(Effect.ignore)));

    const decided = asRuling(answer);

    if (decided.ruling === "person") {
      return decided;
    }

    const by = Option.getOrElse(adapter, () => repo.agent);
    const me = yield* Review.reviewerLogin;

    const round =
      Option.getOrElse(
        Option.map(
          Option.flatMap(
            yield* Phases.current(Phases.pullRequestItem(pullRequest)),
            Phases.reviewOf,
          ),
          (kept) => kept.round,
        ),
        () => earlier.round ?? 1,
      ) + 1;

    const reviewed = {
      sha: pull.headSha,
      round,
      reviewer: me,
      sessionId,
      adapter: by,
      rulings: rulings + 1,
    };

    if (decided.ruling === "approve") {
      yield* fileFollowUps(pullRequest, answer.followUps);

      yield* Review.postReview(
        pull,
        { ...reviewed, verdict: "approve" },
        { verdict: "approve", summary: answer.summary, comments: [] },
        `Approved by the arbiter (${by})`,
      );

      return decided;
    }

    yield* Review.postReview(
      pull,
      { ...reviewed, verdict: "request-changes", arbiter: true },
      {
        verdict: "request-changes",
        summary: `The arbiter rules these changes, which are binding: the author makes them and doesn't dispute them, and the re-review checks only them.\n\n${decided.text}\n\n${answer.summary}`,
        comments: [],
      },
      `Changes requested by the arbiter (${by})`,
    );

    return decided;
  });

// The arbiter's ruling on a dead end, `why` it is one. With arbiterRounds
// spent it is a person's, without an agent to ask or a step to journal.
export const arbitrate = (pullRequest: number, earlier: Review.ReviewResult, why: string) =>
  Effect.gen(function* () {
    const { rounds } = yield* Settings.arbiter;
    const rulings = earlier.rulings ?? 0;

    return yield* Option.match(spent(rulings, rounds, why), {
      onSome: (reason) => Effect.succeed<ArbiterRuling>({ ruling: "person", text: reason }),
      onNone: () =>
        activity(`arbiter-${rulings + 1}`, ruling(pullRequest, earlier, why), ArbiterRuling),
    });
  });
