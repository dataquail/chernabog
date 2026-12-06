// Claims as refs of their own, apart from the work branch, against an
// in-memory GitHub: who holds an issue or a pull request, letting go when the
// run ends, adopting a branch nobody claims, and the claims runs of an earlier
// version hold by their branch and comments alone.

import {
  activity,
  awaitSignal,
  claimMarker,
  Claims,
  DEFAULT_LABELS,
  defineFlow,
  Implement,
  Markers,
  PullRequest,
  Review,
  reviewMarker,
  Run,
  StepFailed,
} from "@chernabog/sdk";
import { describe, expect } from "bun:test";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import addressReview from "../packages/recipes/flows/address-review.ts";
import implement from "../packages/recipes/flows/implement.ts";
import reviewFlow from "../packages/recipes/flows/review.ts";
import { flowHandle } from "../src/modules/runs/infrastructure/runtime/engine.ts";
import { listRunWaitsHandler } from "../src/modules/runs/queries/list-run-waits.handler.ts";
import { readRunHistoryHandler } from "../src/modules/runs/queries/read-run-history.handler.ts";
import { readRunMadeHandler } from "../src/modules/runs/queries/read-run-made.handler.ts";
import { effect } from "./effect-test.ts";
import { organismFlow } from "./organisms.ts";
import {
  type Fake,
  flowTriggered,
  HEAD,
  ISSUE,
  item,
  makeFake,
  onFake,
  PULL,
  repo,
  runToEnd,
  runUntil,
  summaryOf,
} from "./sdk-fakes.ts";

// The resolve-conflicts organism (ADR 25), which the recipe ships as.
const resolveConflicts = organismFlow("resolve-conflicts");

const implementing = flowHandle(repo, "implement", implement);

// The human-initiated organism (ADR 25), which the recipe ships as.
const starting = Effect.map(organismFlow("human-initiated"), (flow) =>
  flowHandle(repo, "human-initiated", flow),
);

const work = item(`issue-${ISSUE}`, { issue: ISSUE });
const POOL = { reviewers: ["zach", "data-quail"] };
const ISSUE_REF = Claims.refFor(Claims.issue(ISSUE));
const PULL_REF = Claims.refFor(Claims.pullRequest(PULL));

const OTHER: Claims.Holder = {
  runId: "another-run",
  persona: "data-quail",
  flow: "implement",
  claimedAt: "2026-10-26T14:00:00Z",
  withPerson: false,
};

// The claim ref names a run of another machine's.
const heldBy = (fake: Fake, ref: string, holder: Claims.Holder = OTHER) => {
  fake.commits.set("held0000", Claims.messageOf(holder));
  fake.refs.set(ref, "held0000");
};

const holderOf = (fake: Fake, ref: string) =>
  Option.flatMap(Option.fromUndefinedOr(fake.refs.get(ref)), (sha) =>
    Claims.holderOf(fake.commits.get(sha) ?? ""),
  );

// Every claim this fake was asked to commit, oldest first.
const claimsMade = (fake: Fake) =>
  [...fake.commits.values()].flatMap((message) => Option.toArray(Claims.holderOf(message)));

describe("a claim commit", () => {
  effect("records whose run holds the claim, and reads back", () =>
    Effect.sync(() => {
      const message = Claims.messageOf({ ...OTHER, withPerson: true });
      expect(message).toBe(
        [
          "chernabog claim",
          "",
          "Run: another-run",
          "Persona: data-quail",
          "Flow: implement",
          "Claimed-At: 2026-10-26T14:00:00Z",
          "With-Person: true",
        ].join("\n"),
      );
      expect(Claims.holderOf(message)).toEqual(Option.some({ ...OTHER, withPerson: true }));
      expect(Claims.holderOf(Claims.messageOf(OTHER))).toEqual(Option.some(OTHER));
      expect(Claims.holderOf("Merge branch main")).toEqual(Option.none());
    }),
  );

  effect("reads back a claim an App's bot holds", () =>
    Effect.sync(() => {
      const app = { ...OTHER, persona: "chernabog-review[bot]" };

      expect(Claims.messageOf(app)).toContain("Persona: chernabog-review[bot]");
      expect(Claims.holderOf(Claims.messageOf(app))).toEqual(Option.some(app));
    }),
  );

  effect("reads back a claim whose lines a tool indented or ended in a carriage return", () =>
    Effect.sync(() => {
      const message = Claims.messageOf({ ...OTHER, withPerson: true })
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\r\n");

      expect(Claims.holderOf(message)).toEqual(Option.some({ ...OTHER, withPerson: true }));
    }),
  );

  effect("names no holder for a message that isn't a claim's, whatever trailers it has", () =>
    Effect.sync(() => {
      const body = Claims.messageOf(OTHER).split("\n").slice(1).join("\n");
      expect(Claims.holderOf(`Merge branch main\n${body}`)).toEqual(Option.none());
      // A line that names a trailer partway along is no trailer.
      expect(Claims.holderOf("chernabog claim\n\nTaken from Run: another-run")).toEqual(
        Option.none(),
      );
    }),
  );

  effect("reads a claim that names only its run, with nothing for whose or since when", () =>
    Effect.sync(() => {
      expect(Claims.holderOf("chernabog claim\n\nRun: another-run")).toEqual(
        Option.some({
          runId: "another-run",
          persona: "",
          flow: "",
          claimedAt: "",
          withPerson: false,
        }),
      );
    }),
  );

  effect("records the base the run claimed the item on, when it names one, and reads it back", () =>
    Effect.sync(() => {
      const based = { ...OTHER, base: "auto/issue-9" };
      expect(Claims.messageOf(based).split("\n")).toContain("Base: auto/issue-9");
      expect(Claims.holderOf(Claims.messageOf(based))).toEqual(Option.some(based));
      expect(Claims.messageOf(OTHER)).not.toContain("Base:");
    }),
  );
});

// Runs `body` against the fake as the run `runId` of implement, outside the engine.
const asRun = <A, E, R>(fake: Fake, runId: string, body: Effect.Effect<A, E, R>) =>
  onFake(
    fake,
    Effect.provideService(body, Run, {
      flow: "implement",
      runId,
      executionId: `execution-${runId}`,
      item: work,
    }),
  );

const CLAIM = Claims.issue(ISSUE);

describe("acquiring and releasing a claim", () => {
  effect(
    "records whose run claimed the item, with no person unless asked, on the base it names",
    () =>
      Effect.gen(function* () {
        const fake = makeFake("approve");
        expect(
          (yield* asRun(fake, "a-run", Claims.acquire(CLAIM, { base: "auto/issue-9" }))).acquired,
        ).toBe(true);

        const held = Option.getOrThrow(holderOf(fake, ISSUE_REF));
        expect(held).toMatchObject({
          runId: "a-run",
          flow: "implement",
          withPerson: false,
          base: "auto/issue-9",
        });

        const plain = makeFake("approve");
        yield* asRun(plain, "a-run", Claims.acquire(CLAIM));
        expect(Option.getOrThrow(holderOf(plain, ISSUE_REF)).base).toBeUndefined();
      }),
  );

  effect("a run lets go of its own claim, and says so, but leaves another run's", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      yield* asRun(fake, "a-run", Claims.acquire(CLAIM));

      expect(yield* asRun(fake, "a-run", Claims.release(CLAIM))).toBe(true);
      expect(fake.refs.has(ISSUE_REF)).toBe(false);

      heldBy(fake, ISSUE_REF);
      expect(yield* asRun(fake, "a-run", Claims.release(CLAIM))).toBe(false);
      expect(holderOf(fake, ISSUE_REF)).toEqual(Option.some(OTHER));
    }),
  );
  effect(
    "forgets the run's hold on the claim, so no lane's fence reads the released ref as lost",
    () =>
      Effect.gen(function* () {
        const fake = makeFake("approve");
        const order: Array<string> = [];

        const flow = defineFlow({
          trigger: Effect.succeed([]),
          workflow: () =>
            Effect.gen(function* () {
              yield* activity(
                "claim",
                Claims.acquire(CLAIM).pipe(Effect.map((taken) => taken.acquired)),
                Schema.Boolean,
              );

              const marked = Option.getOrThrow(
                Context.getOption(yield* Effect.context<never>(), Markers.MarkerHolds),
              );

              const deleteRef = fake.refs.delete.bind(fake.refs);

              fake.refs.delete = (ref) => {
                order.push("ref deleted");

                return deleteRef(ref);
              };

              // Another lane's fence reads the holds at any moment, so the
              // hold must be gone before the ref is.
              yield* activity("release", Claims.release(CLAIM), Schema.Boolean).pipe(
                Effect.provideService(Markers.MarkerHolds, {
                  ...marked,
                  forget: (name, args) =>
                    Effect.sync(() => order.push("hold forgotten")).pipe(
                      Effect.andThen(marked.forget(name, args)),
                    ),
                }),
              );

              return order.join(", ");
            }),
        });

        const finished = yield* runToEnd(flowHandle(repo, "releasing", flow), fake, item("done"));

        expect(summaryOf(finished)).toBe("hold forgotten, ref deleted");
      }),
  );
});

describe("releasing a claim as soon as the work ends", () => {
  const releasingFlow = (fake: Fake) =>
    defineFlow({
      trigger: Effect.succeed([]),
      workflow: (released) =>
        Effect.gen(function* () {
          const claimed = activity(
            "claim",
            Claims.acquire(CLAIM).pipe(Effect.map((taken) => taken.acquired)),
            Schema.Boolean,
          );

          if (released.key === "waits") {
            return yield* Claims.releasing(CLAIM)(
              claimed.pipe(
                Effect.andThen(awaitSignal(["pushed"], { id: "wait", timeout: "1 hour" })),
              ),
            );
          }

          yield* Claims.releasing(CLAIM)(claimed);

          const still = yield* activity(
            "after",
            Effect.sync(() => fake.refs.has(ISSUE_REF)),
            Schema.Boolean,
          );

          return `claimed after: ${String(still)}`;
        }),
    });

  effect("lets the claim go in its own step, before the run goes on", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      const steps: Array<string> = [];

      const finished = yield* runUntil(
        flowHandle(repo, "releasing", releasingFlow(fake)),
        fake,
        item("done"),
        (run) =>
          readRunHistoryHandler({ runId: run.id }).pipe(
            Effect.orDie,
            Effect.map((history) => {
              steps.splice(0, steps.length, ...history.steps.map((step) => step.step));

              return run.status !== "running";
            }),
          ),
      );

      expect(summaryOf(finished)).toBe("claimed after: false");
      expect(steps).toEqual(["claim", "release-claim-issue-3", "after"]);
    }),
  );

  effect("keeps the claim while the run waits, and lets it go when the park ends the run", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      let whileWaiting = Option.none<string>();

      const parked = yield* runUntil(
        flowHandle(repo, "releasing", releasingFlow(fake)),
        fake,
        item("waits"),
        (run) =>
          listRunWaitsHandler({ runId: run.id, signal: "pushed" }).pipe(
            Effect.map(({ waits }) => waits.length > 0),
            Effect.tap((waiting) =>
              Effect.sync(() => {
                if (waiting) {
                  whileWaiting = Option.map(holderOf(fake, ISSUE_REF), (holder) => holder.runId);
                }
              }),
            ),
          ),
      );

      expect(whileWaiting).toEqual(Option.some(parked.id));
      expect(parked.status).toBe("ended-at-park");
      expect(holderOf(fake, ISSUE_REF)).toEqual(Option.none());
    }),
  );
});

describe("claiming an issue", () => {
  effect(
    "claimed again by the same run for a later attempt, takes the base it is given now and takes the queue label off again",
    () =>
      Effect.gen(function* () {
        const fake = makeFake("approve", POOL);
        fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);

        // The first attempt is stacked on another task's branch; by the
        // second, that branch has merged, and the task's base is main.
        const twice = defineFlow({
          trigger: Effect.succeed([]),
          workflow: () =>
            Effect.gen(function* () {
              const first = yield* Implement.claim(ISSUE, { base: "auto/issue-9", id: "task-1" });
              fake.existing.branch = true;
              fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
              const second = yield* Implement.claim(ISSUE, { base: "main", id: "task-1-2" });

              return `${first.base ?? ""} then ${second.base ?? ""}`;
            }),
        });

        const finished = yield* runToEnd(flowHandle(repo, "twice", twice), fake, work);
        expect(summaryOf(finished)).toBe("auto/issue-9 then main");
        expect(fake.labelsOf(ISSUE)).not.toContain(DEFAULT_LABELS.eligible);
      }),
  );

  effect("takes the claim ref, and lets it go when the run ends, keeping the pull request", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", POOL);
      fake.setLabels(ISSUE, [DEFAULT_LABELS.eligible]);
      const finished = yield* runToEnd(implementing, fake, work);
      expect(finished.status).toBe("done");

      expect(claimsMade(fake).map((claim) => [claim.runId, claim.flow, claim.persona])).toEqual([
        [finished.id, "implement", "chernabog-bot"],
      ]);
      expect(fake.refs.has(ISSUE_REF)).toBe(false);
      expect(fake.git.opened).toBe(true);
      // The pull request it opened is the run's subject.
      expect(finished.subjects).toEqual([`pr-${PULL}`]);

      // The comment a person reads says the claim is a ref.
      expect(
        fake.comments.some((comment) =>
          Option.exists(claimMarker.read(comment.body), (claim) => claim.ref === true),
        ),
      ).toBe(true);
    }),
  );

  effect("skips an issue whose claim ref another run holds, and leaves the claim to it", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", POOL);
      heldBy(fake, ISSUE_REF);
      const skipped = yield* runToEnd(implementing, fake, work);
      expect(skipped.status).toBe("skipped");
      expect(summaryOf(skipped)).toBe(
        `#${ISSUE} is already claimed (run another-run of implement holds ${ISSUE_REF})`,
      );
      expect(holderOf(fake, ISSUE_REF)).toEqual(Option.some(OTHER));
      expect(fake.requests).toEqual([]);
    }),
  );

  effect("adopts a branch nobody claims, as the work to go on with", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", POOL);
      fake.existing.branch = true;
      const finished = yield* runToEnd(implementing, fake, work);
      expect(finished.status).toBe("done");
      expect(fake.requests).toHaveLength(1);
      expect(fake.refs.has(ISSUE_REF)).toBe(false);
    }),
  );
});

describe("claiming an issue with a person", () => {
  effect("a session the person closes lets the claim go, so the next start takes it up again", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", POOL);
      fake.author.closes = true;
      expect((yield* runToEnd(yield* starting, fake, work)).status).toBe("failed");
      expect(claimsMade(fake).map((claim) => claim.withPerson)).toEqual([true]);
      expect(fake.refs.has(ISSUE_REF)).toBe(false);
      // Its in-progress label shows the claim (StatusLabels), so it goes too.
      expect(fake.labelsOf(ISSUE)).toEqual([]);

      fake.author.closes = false;
      fake.existing.branch = true;
      expect((yield* runToEnd(yield* starting, fake, work)).status).toBe("done");
    }),
  );

  effect("leaves an issue another run holds to it, whoever started it", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve", POOL);
      heldBy(fake, ISSUE_REF, { ...OTHER, flow: "human-initiated", withPerson: true });
      const skipped = yield* runToEnd(yield* starting, fake, work);
      expect(skipped.status).toBe("skipped");
      expect(summaryOf(skipped)).toContain("`chernabog cancel another-run` to start it here");
      expect(fake.requests).toEqual([]);
    }),
  );
});

// Each item key names how its run owns the pull request.
const owningFlow = defineFlow({
  trigger: Effect.succeed([]),
  workflow: (owned) =>
    Effect.gen(function* () {
      if (owned.key === "owning-waits") {
        return yield* PullRequest.owning(PULL)(
          awaitSignal(["pushed"], { id: "wait", timeout: "1 hour" }),
        );
      }

      return yield* PullRequest.owning(PULL)(Review.round(PULL, 1)).pipe(
        Effect.map((review) => review.verdict),
      );
    }).pipe(
      Effect.catchTags({
        NotFound: (gone) => Effect.fail(new StepFailed({ step: owned.key, message: gone.message })),
        PullRequestClosed: (closed) =>
          Effect.fail(new StepFailed({ step: owned.key, message: closed.message })),
      }),
    ),
});

const owning = flowHandle(repo, "demo", owningFlow);

const requested = (fake: Fake) => {
  fake.people.requested = [fake.people.me];

  return fake;
};

describe("owning a pull request", () => {
  effect(
    "holds the pull request's claim ref while the run waits, and lets it go at the park and at the end",
    () =>
      Effect.gen(function* () {
        const waiting = makeFake("approve");

        let whileWaiting = Option.none<string>();

        const parked = yield* runUntil(owning, waiting, item("owning-waits"), (run) =>
          listRunWaitsHandler({ runId: run.id, signal: "pushed" }).pipe(
            Effect.map(({ waits }) => waits.length > 0),
            Effect.tap((found) =>
              Effect.sync(() => {
                if (found) {
                  whileWaiting = Option.map(holderOf(waiting, PULL_REF), (holder) => holder.runId);
                }
              }),
            ),
          ),
        );

        expect(whileWaiting).toEqual(Option.some(parked.id));
        // The park ends the run, which lets go of its claim ref, as a spoke's does.
        expect(parked.status).toBe("ended-at-park");
        expect(waiting.refs.has(PULL_REF)).toBe(false);

        const done = makeFake("approve");
        expect((yield* runToEnd(owning, done, item("owning"))).status).toBe("done");
        expect(done.refs.has(PULL_REF)).toBe(false);
      }),
  );

  effect("keeps the claim ref a parked run took in its journal, for what cleans up after it", () =>
    Effect.gen(function* () {
      const waiting = makeFake("approve");
      const made: Array<ReadonlyArray<{ readonly item: string; readonly runId: string }>> = [];

      const parked = yield* runUntil(owning, waiting, item("owning-waits"), (run) =>
        Effect.gen(function* () {
          const { waits } = yield* listRunWaitsHandler({ runId: run.id, signal: "pushed" });

          if (waits.length === 0) {
            return false;
          }

          made.push((yield* readRunMadeHandler({ runId: run.id })).claims);

          return true;
        }),
      );

      expect(made).toEqual([[{ item: Claims.pullRequest(PULL), runId: parked.id }]]);
    }),
  );

  effect("skips a pull request another run owns", () =>
    Effect.gen(function* () {
      const fake = makeFake("approve");
      heldBy(fake, PULL_REF);
      const skipped = yield* runToEnd(owning, fake, item("owning"));
      expect(skipped.status).toBe("skipped");
      expect(summaryOf(skipped)).toContain(`#${PULL} is owned by another run`);
      expect(fake.reviews).toEqual([]);
      expect(holderOf(fake, PULL_REF)).toEqual(Option.some(OTHER));
    }),
  );

  effect(
    "the review trigger decides from the claim ref, and takes the pull request once this machine knows its holder ended",
    () =>
      Effect.gen(function* () {
        const fake = requested(makeFake("approve"));
        heldBy(fake, PULL_REF);
        expect(yield* flowTriggered(fake, reviewFlow)).toEqual([]);

        fake.knowRun(false);
        expect((yield* flowTriggered(fake, reviewFlow)).map((found) => found.key)).toEqual([
          `pr-${PULL}`,
        ]);
      }),
  );
});

// address-review and resolve-conflicts both push to the pull request's branch,
// so each owns it while it runs and leaves one the other owns alone.
describe("the flows that push to a pull request", () => {
  const addressing = flowHandle(repo, "address-review", addressReview);

  const resolving = Effect.map(resolveConflicts, (flow) =>
    flowHandle(repo, "resolve-conflicts", flow),
  );

  const RESOLVING: Claims.Holder = {
    ...OTHER,
    persona: "chernabog-bot",
    flow: "resolve-conflicts",
  };

  const ADDRESSING: Claims.Holder = { ...OTHER, persona: "chernabog-bot", flow: "address-review" };

  const conflictWork = item(`pr-${PULL}-${HEAD.slice(0, 7)}`, {
    pullRequest: PULL,
    headRef: "auto/issue-3",
    baseRef: "main",
  });

  const addressWork = item(`pr-${PULL}-changes-1`, {
    pullRequest: PULL,
    headRef: "auto/issue-3",
    agentWritten: true,
    reviewer: "data-quail",
    reviewedSha: HEAD,
  });

  // The persona's own pull request, which conflicts with its base.
  const conflicting = () => {
    const fake = makeFake("approve");
    fake.setLabels(PULL, []);
    fake.merge.state = "dirty";
    fake.recordPhase(`pr-${PULL}`, "review-asked");

    return fake;
  };

  // The persona's own pull request, implemented by claude, whose latest review asks for changes on its head.
  const changesAsked = () => {
    const fake = makeFake("approve");
    fake.submitted.push({ author: "data-quail", state: "CHANGES_REQUESTED", commitSha: HEAD });
    // As review.round recorded it.
    fake.recordPhase(`pr-${PULL}`, "changes-asked");
    fake.comment(
      reviewMarker.write({
        sha: HEAD,
        round: 1,
        verdict: "request-changes",
        reviewer: "data-quail",
        sessionId: "review-session",
        adapter: "codex",
      }),
    );
    fake.handedOff({
      adapter: "claude",
      sessionId: "implement-session",
      issue: 3,
      branch: "auto/issue-3",
    });
    fake.git.pushes = 1;

    return fake;
  };

  const ownersOf = (fake: Fake) =>
    claimsMade(fake).map((holder) => ({ flow: holder.flow, persona: holder.persona }));

  effect("resolve-conflicts owns the pull request while it merges, and lets it go at the end", () =>
    Effect.gen(function* () {
      const fake = conflicting();
      expect((yield* runToEnd(yield* resolving, fake, conflictWork)).status).toBe("done");
      expect(ownersOf(fake)).toEqual([{ flow: "resolve-conflicts", persona: "chernabog-bot" }]);
      expect(fake.refs.has(PULL_REF)).toBe(false);
    }),
  );

  effect("address-review owns the pull request while it answers, and lets it go at the end", () =>
    Effect.gen(function* () {
      const fake = changesAsked();
      expect((yield* runToEnd(addressing, fake, addressWork)).status).toBe("done");
      expect(ownersOf(fake)).toEqual([{ flow: "address-review", persona: "chernabog-bot" }]);
      expect(fake.refs.has(PULL_REF)).toBe(false);
    }),
  );

  effect("lets the pull request go when it hands it to a person", () =>
    Effect.gen(function* () {
      const fake = conflicting();
      fake.author.resolve = "needs-human";
      expect((yield* runToEnd(yield* resolving, fake, conflictWork)).status).toBe("needs-human");
      expect(fake.refs.has(PULL_REF)).toBe(false);
    }),
  );

  effect("resolve-conflicts leaves a pull request an address-review run owns, until it ends", () =>
    Effect.gen(function* () {
      const fake = conflicting();
      heldBy(fake, PULL_REF, ADDRESSING);
      expect(yield* flowTriggered(fake, yield* resolveConflicts)).toEqual([]);

      const skipped = yield* runToEnd(yield* resolving, fake, conflictWork);
      expect(skipped.status).toBe("skipped");
      expect(summaryOf(skipped)).toContain(`#${PULL} is owned by another run`);
      expect(fake.requests).toEqual([]);
      expect(fake.git.pushes).toBe(0);
      expect(holderOf(fake, PULL_REF)).toEqual(Option.some(ADDRESSING));

      fake.knowRun(false);
      expect(
        (yield* flowTriggered(fake, yield* resolveConflicts)).map((found) => found.key),
      ).toEqual([conflictWork.key]);
    }),
  );

  effect("address-review leaves a pull request a resolve-conflicts run owns, until it ends", () =>
    Effect.gen(function* () {
      const fake = changesAsked();
      heldBy(fake, PULL_REF, RESOLVING);
      expect(yield* flowTriggered(fake, addressReview)).toEqual([]);

      const skipped = yield* runToEnd(addressing, fake, addressWork);
      expect(skipped.status).toBe("skipped");
      expect(summaryOf(skipped)).toContain(`#${PULL} is owned by another run`);
      expect(fake.requests).toEqual([]);
      expect(fake.git.pushes).toBe(1);
      expect(holderOf(fake, PULL_REF)).toEqual(Option.some(RESOLVING));

      // Once it ends, the pull request is address-review's, by its record.
      fake.knowRun(false);
      expect((yield* flowTriggered(fake, addressReview)).map((found) => found.key)).toEqual([
        `pr-${PULL}-changes-asked-v1`,
      ]);
    }),
  );
});
