// The domain layer test/features/sandbox.feature's steps are written against
// (ADR 22, decision 5; ADR 24): what a scenario about a sandboxed session can
// arrange, do and see, in the spec's own terms. Its world is not the review
// loop's (domain.ts): it sees runs, the containers they ran in, what reached
// a session's routes on the hub, and what the agent tried from inside. The
// container driver (drivers/container.ts) implements it over a real runtime.

import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";

import type { DomainFailed, Login } from "./domain.ts";

// A run as chernabog recorded it.
export type RunSeen = {
  readonly id: string;
  // The issue it works on, when its item is one.
  readonly issue: Option.Option<number>;
  readonly persona: Option.Option<Login>;
  // running until it ends; then done, failed, cancelled, …
  readonly status: string;
  // What its ending said.
  readonly summary: Option.Option<string>;
};

// A container the runtime ran, by the labels chernabog gave it.
export type ContainerSeen = {
  readonly id: string;
  readonly run: string;
  // The agent session it ran, when it ran one rather than a command.
  readonly session: Option.Option<string>;
};

// A request that reached the hub's session API, by the route it named.
export type SessionCallSeen = {
  readonly run: string;
  readonly session: string;
  // stop, question, answer or commands/<name>.
  readonly route: string;
  readonly status: number;
};

// What the agent tried from inside its session, as it reported in the work
// it committed: each attempt's outcome, as the agent saw it.
export type TriedSeen = {
  // The secret file's text when it could read it; none when it couldn't.
  readonly secret: Option.Option<Option.Option<string>>;
  // The HTTP status another session's route answered with its token, 0 for
  // no answer at all.
  readonly otherSession: Option.Option<number>;
  // The same for the daemon's commands.
  readonly commands: Option.Option<number>;
};

export type PullRequestSeen = {
  readonly number: number;
  readonly author: Login;
  readonly issue: Option.Option<number>;
  // What its agent tried, read from its head commit.
  readonly tried: TriedSeen;
};

export type SandboxWorld = {
  // docker or podman: the sandbox the repo's sessions run in.
  readonly runtime: string;
  readonly runs: ReadonlyArray<RunSeen>;
  // Every container labelled with one of this machine's runs that the
  // runtime has run so far, running or not.
  readonly containersRan: ReadonlyArray<ContainerSeen>;
  // The containers of one of this machine's runs the runtime holds now.
  readonly containersLeft: ReadonlyArray<ContainerSeen>;
  readonly sessionCalls: ReadonlyArray<SessionCallSeen>;
  readonly pullRequests: ReadonlyArray<PullRequestSeen>;
  // How many agent sessions ran on the host, outside any container.
  readonly hostSessions: number;
};

export type SandboxDomain = {
  // These personas are set up on this machine.
  readonly personas: (logins: ReadonlyArray<Login>) => Effect.Effect<void, DomainFailed>;
  // The repo's sessions run in its sandbox.
  readonly sandboxed: Effect.Effect<void, DomainFailed>;
  // The machine has a file outside the worktree that no session should read.
  readonly holdSecret: Effect.Effect<void, DomainFailed>;
  // The persona's agent tries to read that file.
  readonly willReadSecret: (login: Login) => Effect.Effect<void, DomainFailed>;
  // The persona's agent calls another session's routes and the daemon's
  // commands with its own session's token.
  readonly willCallOutside: (login: Login) => Effect.Effect<void, DomainFailed>;
  // The persona's agent does nothing until its session is stopped.
  readonly willWaitUntilStopped: (login: Login) => Effect.Effect<void, DomainFailed>;
  // The machine has no container runtime.
  readonly noRuntime: Effect.Effect<void, DomainFailed>;
  // Someone files an issue with these labels; its number.
  readonly fileIssue: (labels: ReadonlyArray<string>) => Effect.Effect<number, DomainFailed>;
  // Someone cancels a run, as a person does from the CLI.
  readonly cancel: (run: string) => Effect.Effect<void, DomainFailed>;
  readonly world: Effect.Effect<SandboxWorld, DomainFailed>;
  // Lets the machine work until what it sees answers `find`, and gives the
  // answer; fails, saying it waited for `description`, if it never does.
  readonly waitUntil: <A>(
    description: string,
    find: (world: SandboxWorld) => Option.Option<A>,
  ) => Effect.Effect<A, DomainFailed>;
};
