// Step definitions for a sandboxed session (test/features/sandbox.feature),
// over its own domain layer (sandbox-domain.ts) only.
//
// "The run" is the run of the issue the scenario filed, once a step has seen
// it; "its session" is the agent session that run's container ran.

import { expect } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { Login } from "../domain.ts";
import type { RunSeen, SandboxDomain, SandboxWorld } from "../sandbox-domain.ts";
import { defineSteps } from "./registry.ts";

type State = {
  issue: Option.Option<number>;
  run: Option.Option<string>;
};

const failed = (message: string) => Effect.die(message);

const theIssue = (state: State) =>
  Option.match(state.issue, {
    onNone: () => failed("no issue has been filed yet"),
    onSome: Effect.succeed,
  });

const theRun = (state: State) =>
  Option.match(state.run, {
    onNone: () => failed("no run of the issue has been seen yet"),
    onSome: Effect.succeed,
  });

// The latest run of the issue, as anyone.
const runOf = (world: SandboxWorld, issue: number) =>
  Arr.findLast(world.runs, (run) => Option.contains(run.issue, issue));

const ended = (run: RunSeen) => run.status !== "running";

// The pull request opened for the issue, by `author` when one is named.
const pullRequestOf = (world: SandboxWorld, issue: number, author: Option.Option<Login>) =>
  Arr.findFirst(
    world.pullRequests,
    (pull) =>
      Option.contains(pull.issue, issue) &&
      Option.match(author, { onNone: () => true, onSome: (login) => pull.author === login }),
  );

// Waits for the issue's run to end, and gives it.
const endedRun = (domain: SandboxDomain, state: State) =>
  Effect.gen(function* () {
    const issue = yield* theIssue(state);

    return yield* domain.waitUntil(`the run of #${issue} to end`, (world) =>
      Option.filter(runOf(world, issue), ended),
    );
  });

const noContainerLeft = (domain: SandboxDomain, state: State) =>
  Effect.gen(function* () {
    const run = yield* theRun(state);

    yield* domain.waitUntil(`the run's containers to be gone`, (world) =>
      Option.liftPredicate(world, (seen) =>
        seen.containersLeft.every((container) => container.run !== run),
      ),
    );
  });

const isRefusal = (status: number) => status >= 400 && status < 500;

export const sandboxSteps = defineSteps<State, SandboxDomain>(
  () => ({ issue: Option.none(), run: Option.none() }),
  ({ Given, Then, When }) => [
    Given("{word} is a persona on this machine", ({ domain }, login) => domain.personas([login])),

    Given("the repo runs its sessions in a sandbox", ({ domain }) => domain.sandboxed),

    Given(
      "the machine holds a secret file outside the worktree",
      ({ domain }) => domain.holdSecret,
    ),

    Given("{word} will try to read the secret file", ({ domain }, login) =>
      domain.willReadSecret(login),
    ),

    Given(
      "{word} will try to call another session's routes and the daemon's commands",
      ({ domain }, login) => domain.willCallOutside(login),
    ),

    Given("{word}'s session will wait until it is stopped", ({ domain }, login) =>
      domain.willWaitUntilStopped(login),
    ),

    Given("the machine has no container runtime", ({ domain }) => domain.noRuntime),

    When("someone files an {word} issue", ({ domain, state }, label) =>
      Effect.map(domain.fileIssue([label]), (number) => {
        state.issue = Option.some(number);
      }),
    ),

    When("someone cancels the run", ({ domain, state }) =>
      Effect.flatMap(theRun(state), (run) => domain.cancel(run)),
    ),

    Then("{word}'s session runs in a container labelled with its run", ({ domain, state }, login) =>
      Effect.gen(function* () {
        const issue = yield* theIssue(state);

        const run = yield* domain.waitUntil(
          `${login}'s session on #${issue} to run in a container labelled with its run`,
          (world) =>
            Option.filter(
              runOf(world, issue),
              (found) =>
                Option.contains(found.persona, login) &&
                world.containersRan.some(
                  (container) => container.run === found.id && Option.isSome(container.session),
                ),
            ),
        );

        state.run = Option.some(run.id);
      }),
    ),

    Then("{word} opens a pull request for it", ({ domain, state }, login) =>
      Effect.gen(function* () {
        const issue = yield* theIssue(state);

        yield* domain.waitUntil(`${login} to open a pull request for #${issue}`, (world) =>
          pullRequestOf(world, issue, Option.some(login)),
        );
      }),
    ),

    Then(
      /^(?:her|his|their) session's stop and answer reached chernabog through its session's routes$/,
      ({ domain, state }) =>
        Effect.gen(function* () {
          const run = yield* theRun(state);

          const world = yield* domain.waitUntil(
            "the session's stop and answer to reach the hub",
            (seen) =>
              Option.liftPredicate(seen, () =>
                ["stop", "answer"].every((route) =>
                  seen.sessionCalls.some((call) => call.run === run && call.route === route),
                ),
              ),
          );

          // Each through the routes of the session the run's container ran,
          // and answered.
          const sessions = world.containersRan
            .filter((container) => container.run === run)
            .flatMap((container) => Option.toArray(container.session));

          const calls = world.sessionCalls.filter(
            (call) => call.run === run && ["stop", "answer"].includes(call.route),
          );

          for (const call of calls) {
            expect(sessions).toContain(call.session);
            expect(call.status).toBeLessThan(300);
          }
        }),
    ),

    Then("no container of the run is left once it ends", ({ domain, state }) =>
      Effect.gen(function* () {
        yield* endedRun(domain, state);
        yield* noContainerLeft(domain, state);
      }),
    ),

    Then("no container of the run is left", ({ domain, state }) => noContainerLeft(domain, state)),

    Then("{word} cannot read the secret file", ({ domain, state }, login) =>
      Effect.gen(function* () {
        const issue = yield* theIssue(state);

        const secret = yield* domain.waitUntil(
          `${login}'s agent on #${issue} to say whether it read the secret`,
          (world) =>
            Option.flatMap(
              pullRequestOf(world, issue, Option.some(login)),
              (pull) => pull.tried.secret,
            ),
        );

        expect(Option.getOrElse(secret, () => "")).toBe("");
        expect(Option.isNone(secret)).toBe(true);
      }),
    ),

    Then("both calls are refused", ({ domain, state }) =>
      Effect.gen(function* () {
        const issue = yield* theIssue(state);

        const tried = yield* domain.waitUntil(
          `the agent on #${issue} to say how its calls were answered`,
          (world) =>
            Option.flatMap(pullRequestOf(world, issue, Option.none()), (pull) =>
              Option.all({ otherSession: pull.tried.otherSession, commands: pull.tried.commands }),
            ),
        );

        // The hub answered each, and said no.
        expect(isRefusal(tried.otherSession)).toBe(true);
        expect(isRefusal(tried.commands)).toBe(true);
      }),
    ),

    Then(
      "the run is refused, saying the runtime is missing and how to fix it",
      ({ domain, state }) =>
        Effect.gen(function* () {
          const run = yield* endedRun(domain, state);
          const world = yield* domain.world;
          state.run = Option.some(run.id);

          expect(run.status).not.toBe("done");

          const summary = Option.getOrElse(run.summary, () => "");

          expect(summary).toContain(`\`${world.runtime} info\` failed`);
          expect(summary).toContain(`install ${world.runtime}`);
        }),
    ),

    Then("no agent session runs on the host", ({ domain }) =>
      Effect.map(domain.world, (world) => {
        expect(world.hostSessions).toBe(0);
      }),
    ),

    Then("no pull request is opened", ({ domain, state }) =>
      Effect.gen(function* () {
        const issue = yield* theIssue(state);
        yield* endedRun(domain, state);
        const world = yield* domain.world;

        expect(Option.isNone(pullRequestOf(world, issue, Option.none()))).toBe(true);
      }),
    ),

    Then("the run ends as cancelled", ({ domain, state }) =>
      Effect.gen(function* () {
        const run = yield* endedRun(domain, state);

        expect(run.status).toBe("cancelled");
      }),
    ),
  ],
);
