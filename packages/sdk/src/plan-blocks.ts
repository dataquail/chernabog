// The plan recipe's blocks. A run claims a spec labelled auto:plan, has the
// agent draft a plan of tasks in a read-only checkout, checks it in code and
// sends it back to be fixed, posts it on the spec and parks until a person
// answers. Approved, each task becomes a sub-issue and the spec an epic;
// changes asked, the next round drafts it again with them.
//
// The checks and their fixes are plan.draft's own, with outcomes, rather than
// logic in a document. What runs once a run is on its way out (making the
// issues, the epic, removing the checkout, posting questions) takes no round:
// a document runs it after its repeat's exit (ADR 25, decision 12), so its
// step names are the recipe's.

import {
  Claims,
  GitHub,
  NeedsHuman,
  reportAs,
  Run,
  Skip,
  sleep,
  type WorkItem,
} from "@chernabog/core";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  type Days,
  defineAtom,
  defineSource,
  type FailureContext,
  IssueNumber,
  ToPerson,
} from "./block.ts";
import * as Events from "./events.ts";
import * as Implement from "./implement.ts";
import { PHASES } from "./phases.ts";
import * as Plan from "./plan.ts";
import * as Resume from "./resume.ts";
import * as Routing from "./routing.ts";
import * as Settings from "./settings.ts";
import * as StatusLabels from "./status-labels.ts";

// That a person approved the plan, which only plan.awaitAnswer gives, so no
// document makes a plan's issues before a person has said yes.
export class PlanApproved extends Schema.TaggedClass<
  PlanApproved,
  { readonly brand: "PlanApproved" }
>()("PlanApproved", {}) {}

// What a person asked to change of the last plan, for the next round's draft:
// none in the first round.
export type PlanChanges = Option.Option<string>;

// What a plan's rounds start with, by the name a document uses it by, given
// the run's work item.
export const planLoopStates = {
  "plan.changes": (_item: WorkItem): PlanChanges => Option.none(),
};

type Scoped<A, E, R> = (context: FailureContext) => Effect.Effect<A, E, R>;

// A spec: an issue to plan. Its failures going to a person remove the plan's
// checkout, label the spec auto:needs-human and say why, as the recipe's do,
// and its claim goes however the run ends; a run parked on its plan keeps it.
export const specSubject = {
  fields: ["issue", "queued"],
  kinds: { issue: "IssueNumber", queued: "how the issue was queued" },
  failureContext: [],
  read: (item: WorkItem) =>
    Effect.gen(function* () {
      return {
        issue: IssueNumber(yield* Implement.issueOf(item)),
        queued: yield* Implement.queuedBy(item),
      };
    }),
  scope: <A, E, R>(
    trigger: { readonly issue: IssueNumber },
    options: { readonly claims: boolean },
    body: Scoped<A, E | ToPerson, R>,
  ) => {
    const handled = Effect.suspend(() => body({ pr: Option.none() })).pipe(
      Effect.catchIf(
        (failure): failure is ToPerson => failure instanceof ToPerson,
        (failure) =>
          Plan.doneDrafting(trigger.issue).pipe(
            Effect.andThen(Plan.handToHuman(trigger.issue, failure.reason)),
            Effect.flatMap(Implement.endForPerson),
          ),
      ),
    );

    if (options.claims) {
      return handled.pipe(StatusLabels.releasing(Claims.issue(trigger.issue)));
    }

    return handled;
  },
  stillValid: Option.some(Plan.stillValid),
};

export const planSources = {
  "plan.queued": defineSource(
    "plan.queued",
    "spec",
    () => ({
      trigger: Effect.gen(function* () {
        const queued = yield* (yield* GitHub).queuedIssuesLabelled(Plan.LABELS.plan);

        return yield* Effect.forEach(queued, (issue) =>
          Implement.routed(issue, Implement.issueItem(issue, Option.some(Plan.LABELS.plan))),
        );
      }).pipe(reportAs("trigger")),
      contributes: {
        settings: { ...Routing.Settings.fields, ...Settings.Board.fields },
        labels: Plan.flowLabels,
      },
    }),
    { events: [Events.issueLabelled] },
  ),
};

// How often a wait inside the run reads the answer again: every few
// minutes, or an eighth of a shorter `within`.
const ANSWER_POLL = Duration.minutes(5);

// What a wait inside the run comes to: a person's answer; `timeout`, once
// `within` has passed since the plan was posted; `gone`, once the spec is
// closed or a person has it; or `unanswered`, once the run has waited as
// long as it may.
type Waited = "approved" | "changes-requested" | "timeout" | "gone" | "unanswered";

// A document's wait on a person's answer to the plan of `round`, inside the
// run: a block never parks (ADR 25, decision 11), so it reads the answer
// again, durably, for at most Settings.InRunWaitMost, or `within` where that is
// shorter, and stops early once the spec is closed or a person has it.
// The plan organism parks on the answer instead (plan.readAnswer, then a
// park on proposed until plan.answerSettled).
// A wait's time up is `within` run out, or, when the run may not wait that
// long, the run having waited as long as it may.
const whenCapped = (found: Plan.Answer, capped: boolean): Waited => {
  if (found === "timeout" && capped) {
    return "unanswered";
  }

  return found;
};

const documentAnswer = (spec: number, round: number, within: Days) =>
  Effect.gen(function* () {
    const most = yield* Settings.InRunWaitMost;
    // Short of `within` when the run may not wait that long.
    const capped = Duration.isLessThan(most, Duration.fromInputUnsafe(within));
    const limit = Duration.min(Duration.fromInputUnsafe(within), most);
    const every = Duration.min(ANSWER_POLL, Duration.divideUnsafe(limit, 8));
    const polls = Math.ceil(Duration.toMillis(limit) / Duration.toMillis(every)) + 1;

    for (let poll = 1; poll <= polls; poll++) {
      if (poll > 1) {
        yield* sleep(`plan-${round}-answer-wait-${poll}`, every);
      }

      // Timed out once `limit` has passed since the plan was proposed.
      const answer = yield* Plan.answerPolled(spec, round, limit, poll);

      if (Option.isSome(answer)) {
        return whenCapped(answer.value, capped);
      }

      if (!(yield* Plan.stillWaiting(spec, `plan-${round}-still-waiting-${poll}`))) {
        return "gone" satisfies Waited;
      }
    }

    return whenCapped("timeout", capped);
  });

// What a person answered, and the plan they answered: the one plan.propose
// posted, or, for a run that took the wait up, the one the spec's record
// keeps as a blob (Plan.posted), as plan.create makes it.
type Answered = { readonly answer: Plan.Answer; readonly plan: Option.Option<Plan.Plan> };

const answered = (answer: Plan.Answer, plan: Option.Option<Plan.Plan>): Answered => ({
  answer,
  plan: Option.filter(plan, () => answer === "approved"),
});

// The answer. Nobody answering within `within` is a person's to pick up,
// and so is a run that waited in place as long as it may, which says so: no
// run offers the spec again until a person queues it. A spec closed or
// handed to a person meanwhile leaves the run nothing to do.
const answerOrPerson = <E, R>(answer: Effect.Effect<Waited, E, R>, spec: number, within: Days) =>
  Effect.flatMap(
    Effect.zip(answer, Settings.InRunWaitMost),
    ([found, most]): Effect.Effect<Plan.Answer, NeedsHuman | Skip> => {
      if (found === "timeout") {
        return Effect.fail(new NeedsHuman({ reason: `nobody answered the plan within ${within}` }));
      }

      if (found === "unanswered") {
        return Effect.fail(
          new NeedsHuman({
            reason: `nobody answered the plan while this run waited (${Duration.format(most)}); answer it, then queue #${spec} again`,
          }),
        );
      }

      if (found === "gone") {
        return Effect.fail(
          new Skip({ reason: `#${spec} was closed or handed to a person while its plan waited` }),
        );
      }

      if (found === "approved") {
        return Effect.succeed<Plan.Answer>("approved");
      }

      return Effect.succeed<Plan.Answer>("changes-requested");
    },
  );

// What every plan block suits: each reads or writes the spec's plan, whose
// checkout only a spec's scope removes when a person must take over.
const ON_SPEC = ["spec"];

export const planBlocks = {
  "plan.draft": defineAtom({
    name: "plan.draft",
    suits: ON_SPEC,
    about:
      "Has the agent read the spec and the code, in a read-only checkout of the base branch, and propose the tasks it splits into: each a title, a body, a kind (auto for an agent, hybrid for a person with an agent, human for a person) and the tasks that block it. The plan is checked in code: at least one task and at most planNodes, keys that are lowercase letters, digits and dashes, no key twice and none named verify, a known kind, a title, blockers that are tasks, and no cycle. A plan that fails goes back to the agent with what's wrong, up to planRounds times, and then to a person. The agent may answer with questions instead. Given what a person asked to change, it drafts the plan again with that.",
    inputKinds: {
      issue: "IssueNumber: the spec",
      round: "the round",
      changes: "what a person asked to change, from plan.changesAsked: state.changes",
    },
    outputKinds: { draft: "the plan, which passed its checks: for plan.propose" },
    outcomeKinds: { "needs-clarification": "the agent's answer, with its questions" },
    opens: ["remove-checkout"],
    inputs: { issue: "required", round: "required", changes: "required" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly round: number;
      readonly changes: PlanChanges;
    }) =>
      Plan.checkedDraft(input.issue, input.round, input.changes).pipe(
        Effect.map((draft) => ({ draft })),
      ),
    raises: ["NeedsHuman", "NotFound", "Skip", "StepFailed"],
    outcomes: {
      "needs-clarification": (drafted: { readonly draft: Plan.PlanDraft }) =>
        Option.liftPredicate(drafted.draft, (draft) => draft.status === "needs-clarification"),
    },
    mustRoute: ["needs-clarification"],
    contributes: {
      settings: { ...Settings.Base.fields, ...Settings.Rules.fields, ...Settings.Plans.fields },
    },
  }),

  "plan.propose": defineAtom({
    name: "plan.propose",
    suits: ON_SPEC,
    about:
      "Posts the plan on the spec as a comment: its summary, a Mermaid graph of which task blocks which, each task folded, and how to answer it. It adds a verify task last, for a person, blocked by every other, that checks the work against the spec's acceptance criteria. It records the spec's proposed phase, waiting on a person, which projects auto:plan-proposed, with the plan as a blob beside the round: the record, not the comment, is the plan plan.create makes.",
    inputKinds: {
      issue: "IssueNumber: the spec",
      round: "the round",
      draft: "the plan, from plan.draft",
    },
    outputKinds: {
      plan: "the plan as posted, with its verify task: for plan.create",
      issue: "IssueNumber: the spec it was posted on",
      round: "the round it was posted in",
    },
    outcomeKinds: {},
    before: ["plan.awaitAnswer"],
    inputs: { issue: "required", round: "required", draft: "required" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly round: number;
      readonly draft: Plan.PlanDraft;
    }) =>
      Plan.propose(input.issue, input.round, input.draft).pipe(
        Effect.map((plan) => ({ plan, issue: input.issue, round: input.round })),
      ),
    raises: ["NeedsHuman", "NotFound", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    records: [{ item: "issue", phase: PHASES.issue.proposed }],
    contributes: {},
  }),

  "plan.awaitAnswer": defineAtom({
    name: "plan.awaitAnswer",
    suits: ON_SPEC,
    fixed: ["within"],
    about:
      "Waits inside the run until a person answers the posted plan: approved when the spec carries auto:plan-approved, or changes when a member of the repo comments on it. It reads the answer again, durably, every 5 minutes or an eighth of a shorter `within`, and never parks. It waits in the run for an hour at most, well inside a spoke's phase bound: nobody answering by then, or within `within` of when the plan was posted, raises NeedsHuman, for a person. A spec closed or handed to a person meanwhile raises Skip.",
    inputKinds: {
      round: "the round",
      plan: "the plan as posted, from plan.propose",
      within: 'how long, as "14 days"',
    },
    outputKinds: {
      answer: "approved or changes-requested",
      plan: "the plan approved, for plan.create",
    },
    outcomeKinds: {
      approved:
        "an object: with as: approval, approval.approved (PlanApproved), for plan.create, and approval.plan, the plan approved, for plan.create and plan.becomeEpic",
      changes: "nothing: plan.changesAsked reads what to change",
    },
    inputs: { round: "required", plan: "required", within: "required" },
    run: (input: { readonly round: number; readonly plan: Plan.Plan; readonly within: Days }) =>
      Effect.gen(function* () {
        const run = yield* Run;
        const spec = yield* Implement.issueOf(run.item);

        return answered(
          yield* answerOrPerson(
            documentAnswer(spec, input.round, input.within),
            spec,
            input.within,
          ),
          Option.some(input.plan),
        );
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      approved: (done: Answered) =>
        Option.map(
          Option.filter(done.plan, () => done.answer === "approved"),
          (plan) => ({ approved: new PlanApproved({}), plan }),
        ),
      changes: (done: Answered) => Option.liftPredicate({}, () => done.answer !== "approved"),
    },
    mustRoute: ["approved", "changes"],
    exhaustive: true,
    waits: true,
    contributes: {
      // Wakes nothing, and starts nothing: a document's wait on the answer
      // is inside the run. Kept, deprecated (#694), so a document's
      // plan.awaitAnswer still validates.
      wakes: Plan.answers.pipe(reportAs("trigger")),
    },
  }),

  "plan.readAnswer": defineAtom({
    name: "plan.readAnswer",
    suits: ON_SPEC,
    about:
      "Reads a person's answer to the posted plan once, and never waits (plan-answer-read-<round>): approved when the spec carries auto:plan-approved, with the plan the spec's record keeps (posted-plan-<round>); changes when a member of the repo commented on it since; pending while neither, for a park on proposed with plan.answerSettled as its until. A spec closed or handed to a person meanwhile raises Skip.",
    inputKinds: { issue: "IssueNumber: the spec", round: "the round" },
    outputKinds: {
      answer: "approved, changes-requested or pending",
      plan: "the plan approved, for plan.create",
    },
    outcomeKinds: {
      approved:
        "an object: with as: approval, approval.approved (PlanApproved), for plan.create, and approval.plan, the plan approved, for plan.create and plan.becomeEpic",
      changes: "nothing: plan.changesAsked reads what to change",
      pending: "nothing: park until a person answers",
    },
    inputs: { issue: "required", round: "required" },
    run: (input: { readonly issue: IssueNumber; readonly round: number }) =>
      Effect.gen(function* () {
        const read = yield* Plan.answerRead(input.issue, input.round);

        if (read === "gone") {
          return yield* new Skip({
            reason: `#${input.issue} was closed or handed to a person while its plan waited`,
          });
        }

        if (read === "approved") {
          return { answer: read, plan: Option.some(yield* Plan.posted(input.issue, input.round)) };
        }

        return { answer: read, plan: Option.none<Plan.Plan>() };
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {
      approved: (done: { readonly answer: string; readonly plan: Option.Option<Plan.Plan> }) =>
        Option.map(
          Option.filter(done.plan, () => done.answer === "approved"),
          (plan) => ({ approved: new PlanApproved({}), plan }),
        ),
      changes: (done: { readonly answer: string }) =>
        Option.liftPredicate({}, () => done.answer === "changes-requested"),
      pending: (done: { readonly answer: string }) =>
        Option.liftPredicate({}, () => done.answer === "pending"),
    },
    mustRoute: ["approved", "changes", "pending"],
    exhaustive: true,
    // Changes asked are a person's answer since the plan was posted: the next
    // round posts another, which only a new answer answers.
    progressOn: ["changes"],
    contributes: {},
  }),

  "plan.answerSettled": defineAtom({
    name: "plan.answerSettled",
    suits: ON_SPEC,
    about:
      "Says whether a person has answered the posted plan of the round, or the spec was closed or handed to a person, which plan.readAnswer reads. A park's until: the spec is held, with why, while nobody has.",
    inputKinds: { issue: "IssueNumber: the spec", round: "the round" },
    outputKinds: {
      settled: "whether the plan has an answer to read",
      why: "why the spec waits, while it does; empty once settled",
    },
    outcomeKinds: {},
    stepNames: [],
    inputs: { issue: "required", round: "required" },
    run: (input: { readonly issue: IssueNumber; readonly round: number }) =>
      Plan.answerSettled(input.issue, input.round).pipe(reportAs("plan-answer-settled")),
    raises: ["StepFailed"],
    // A person's answer: the approval label, or a comment.
    contributes: { wakeEvents: [Events.issueLabelled, Events.commentCreated] },
    outcomes: {},
    mustRoute: [],
  }),

  "plan.unanswered": defineAtom({
    name: "plan.unanswered",
    suits: ON_SPEC,
    about:
      "Hands the spec to a person, since nobody answered the posted plan within the park's within: removes the plan's checkout and records it with a person (needs-human), saying so. A park's expired: its output is the reason to end with, end: needs-human.",
    inputKinds: { issue: "IssueNumber: the spec" },
    outputKinds: "the reason, for end: needs-human",
    outcomeKinds: {},
    inputs: { issue: "required" },
    run: (input: { readonly issue: IssueNumber }) =>
      Effect.gen(function* () {
        const run = yield* Run;

        const within = Option.getOrElse(
          Option.map(Resume.takenUp(run.item), (park) => park.within),
          () => "its time",
        );

        const reason = `nobody answered the plan within ${within}`;

        yield* Plan.doneDrafting(input.issue);

        return yield* Plan.handToHuman(input.issue, reason);
      }),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "plan.changesAsked": defineAtom({
    name: "plan.changesAsked",
    suits: ON_SPEC,
    about:
      "Reads what a person asked to change of the plan, from the comments of the repo's members since it was posted. Its changes go to the next round, with next: { changes: <this step>.changes }.",
    inputKinds: { issue: "IssueNumber: the spec", round: "the round" },
    outputKinds: { changes: "what to change, for the next round's plan.draft" },
    outcomeKinds: {},
    inputs: { issue: "required", round: "required" },
    run: (input: { readonly issue: IssueNumber; readonly round: number }) =>
      Plan.changesAsked(input.issue, input.round).pipe(
        Effect.map((asked) => ({ changes: Option.some(asked) })),
      ),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "plan.create": defineAtom({
    name: "plan.create",
    suits: ON_SPEC,
    about:
      "Makes each task of the approved plan an issue and a sub-issue of the spec, links each to the tasks that block it, and only then queues them by kind: auto:eligible for auto, a with-person record, which projects auto:needs-human, for human, nothing for hybrid,, so no flow picks one up before its blockers are linked. A task's issue made before a crash is found by its marker, not made twice.",
    inputKinds: {
      issue: "IssueNumber: the spec",
      plan: "the plan approved, from plan.awaitAnswer's approved",
      approved: "PlanApproved: from plan.awaitAnswer",
    },
    outputKinds: { created: "each task's key and issue: for plan.becomeEpic" },
    outcomeKinds: {},
    before: ["plan.becomeEpic"],
    inputs: { issue: "required", plan: "required", approved: "required" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly plan: Plan.Plan;
      readonly approved: PlanApproved;
    }) => Plan.create(input.issue, input.plan).pipe(Effect.map((created) => ({ created }))),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "plan.becomeEpic": defineAtom({
    name: "plan.becomeEpic",
    suits: ON_SPEC,
    about:
      "Labels the spec auto:epic, which the epic flow picks up, and takes auto:plan-approved off it; its became-epic record takes the rest of its status labels off. It deletes its branch, and says which issue each task became.",
    inputKinds: {
      issue: "IssueNumber: the spec",
      plan: "the plan approved, from plan.awaitAnswer's approved",
      created: "the issues, from plan.create",
    },
    outputKinds: "a summary, for `end`'s summary",
    outcomeKinds: {},
    inputs: { issue: "required", plan: "required", created: "required" },
    run: (input: {
      readonly issue: IssueNumber;
      readonly plan: Plan.Plan;
      readonly created: Plan.Created;
    }) => Plan.becomeEpic(input.issue, input.plan, input.created),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    records: [{ item: "issue", phase: PHASES.issue.becameEpic }],
    contributes: {},
  }),

  "plan.doneDrafting": defineAtom({
    name: "plan.doneDrafting",
    suits: ON_SPEC,
    about:
      "Removes the read-only checkout the agent drafted the plan in, before the run ends: as an epic, or with the agent's questions. A failure going to a person removes it too. A failure of its own fails the run.",
    inputKinds: { issue: "IssueNumber: the spec" },
    outputKinds: "nothing",
    outcomeKinds: {},
    closes: ["remove-checkout"],
    inputs: { issue: "required" },
    run: (input: { readonly issue: IssueNumber }) => Plan.doneDrafting(input.issue),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),

  "plan.askClarification": defineAtom({
    name: "plan.askClarification",
    suits: ON_SPEC,
    about:
      "Posts the agent's questions on the spec, records it asked-questions, which projects auto:needs-clarification, and says to answer them and apply auto:plan again. Its output is the reason to end with: end: needs-human, and the run lets the claim go. A failure of its own fails the run.",
    inputKinds: {
      issue: "IssueNumber: the spec",
      draft: "the agent's answer, from plan.draft's needs-clarification",
    },
    outputKinds: "the reason, for `end: needs-human`",
    outcomeKinds: {},
    inputs: { issue: "required", draft: "required" },
    run: (input: { readonly issue: IssueNumber; readonly draft: Plan.PlanDraft }) =>
      Plan.askForClarification(input.issue, input.draft),
    raises: ["NeedsHuman", "Skip", "StepFailed"],
    outcomes: {},
    mustRoute: [],
    contributes: {},
  }),
};
