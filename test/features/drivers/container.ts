// The container driver (#726): test/features/sandbox.feature's domain layer
// (sandbox-domain.ts) over a machine whose repo runs its agent sessions in a
// real Docker or Podman (test/acceptance/container-machine.ts says how it
// works and what it sees).
//
// It runs only where a person (or CI, #727) says which runtime to use:
//
//   CHERNABOG_FEATURES_CONTAINER=docker bun test test/acceptance/sandbox.container.feature.test.ts
//
// That runtime must be installed and running; Linux with Docker is the
// target. Unconfigured, the entry registers one skipped test that says so,
// as the live driver's does; named and not there, it fails.
//
// The machine starts the first time a scenario acts or looks, once the
// scenario has said what is on it, and closing the scenario's scope stops it.

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";

import {
  type ContainerMachine,
  openContainerMachine,
  type Plan,
  type Runtime,
} from "../../acceptance/container-machine.ts";
import { DomainFailed, type Login } from "../domain.ts";
import type { Driver } from "../runner.ts";
import type { SandboxDomain, SandboxWorld } from "../sandbox-domain.ts";
import { pollFor, type Polling } from "./daemon-settle.ts";

export const HOW_TO_RUN =
  "CHERNABOG_FEATURES_CONTAINER=docker (or podman) bun test test/acceptance/sandbox.container.feature.test.ts";

const RUNTIMES: ReadonlyArray<Runtime> = ["docker", "podman"];

const isRuntime = (name: string): name is Runtime => RUNTIMES.some((runtime) => runtime === name);

export type ContainerConfig = {
  readonly runtime: Runtime;
  // Where the runtime's CLI is.
  readonly path: string;
};

export type Configured =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "misconfigured"; readonly why: string }
  | { readonly kind: "configured"; readonly config: ContainerConfig };

const misconfigured = (why: string): Configured => ({ kind: "misconfigured", why });

// The driver's configuration from the runtime CHERNABOG_FEATURES_CONTAINER
// names, where `which` finds it, and whether `reachable` says its `info`
// reaches its daemon or machine.
export const configuredBy = (
  named: Option.Option<string>,
  which: (runtime: Runtime) => Option.Option<string>,
  reachable: (path: string) => boolean,
): Configured =>
  Option.match(named, {
    onNone: (): Configured => ({ kind: "unconfigured" }),
    onSome: (value) => {
      const runtime = value.trim();

      if (!isRuntime(runtime)) {
        return misconfigured(
          `CHERNABOG_FEATURES_CONTAINER must be docker or podman: ${HOW_TO_RUN}`,
        );
      }

      return Option.match(which(runtime), {
        onNone: () =>
          misconfigured(`CHERNABOG_FEATURES_CONTAINER is ${runtime}, which isn't on PATH`),
        onSome: (path) => {
          if (!reachable(path)) {
            return misconfigured(
              `CHERNABOG_FEATURES_CONTAINER is ${runtime}, but \`${runtime} info\` failed: start it first`,
            );
          }

          return { kind: "configured", config: { runtime, path } };
        },
      });
    },
  });

// How often a wait looks again, and how long it waits: the first session
// builds the repo's image.
const POLL_MS = 500;
const WAIT_MS = 300_000;

const failed = (message: string) => new DomainFailed({ message });

// What a scenario set up before anything happened.
type Setup = {
  personas: ReadonlyArray<Login>;
  sandboxed: boolean;
  secret: boolean;
  noRuntime: boolean;
  readingSecret: Set<Login>;
  callingOutside: Set<Login>;
  waiting: Set<Login>;
  running: Option.Option<ContainerMachine>;
};

const planOf = (setup: Setup, login: Login): Plan => ({
  wait: setup.waiting.has(login),
  readSecret: setup.readingSecret.has(login),
  callOutside: setup.callingOutside.has(login),
});

const machineFor = (setup: Setup, config: ContainerConfig) =>
  openContainerMachine({
    ...config,
    personas: setup.personas,
    sandboxed: setup.sandboxed,
    secret: setup.secret,
    noRuntime: setup.noRuntime,
    plans: Object.fromEntries(setup.personas.map((login) => [login, planOf(setup, login)])),
  });

const worldOf = (machine: ContainerMachine, config: ContainerConfig) =>
  Effect.map(
    Effect.promise(() => machine.containersLeft()),
    (containersLeft): SandboxWorld => ({
      runtime: config.runtime,
      runs: machine.runs(),
      containersRan: machine.containersRan(),
      containersLeft,
      sessionCalls: machine.sessionCalls(),
      pullRequests: machine.pullRequests(),
      hostSessions: machine.hostSessions(),
    }),
  );

const pollingOf = (machine: ContainerMachine): Polling => ({
  pollMs: POLL_MS,
  waitMs: WAIT_MS,
  tail: () => `the daemon's log ends:\n${machine.daemonLog().split("\n").slice(-40).join("\n")}`,
});

export const openContainer = (
  config: ContainerConfig,
): Effect.Effect<SandboxDomain, never, Scope.Scope> =>
  Effect.gen(function* () {
    const setup: Setup = {
      personas: [],
      sandboxed: false,
      secret: false,
      noRuntime: false,
      readingSecret: new Set(),
      callingOutside: new Set(),
      waiting: new Set(),
      running: Option.none(),
    };

    yield* Effect.addFinalizer(() =>
      Effect.forEach(
        Option.toArray(setup.running),
        (machine) => Effect.promise(() => machine.stop()),
        { discard: true },
      ),
    );

    // The machine, started the first time a scenario acts or looks.
    const running = Effect.suspend(() =>
      Option.match(setup.running, {
        onSome: Effect.succeed,
        onNone: () =>
          Effect.gen(function* () {
            const machine = yield* Effect.try({
              try: () => machineFor(setup, config),
              catch: (error) => failed(`the machine didn't open: ${String(error)}`),
            });

            setup.running = Option.some(machine);

            yield* Effect.tryPromise({
              try: () => machine.start(),
              catch: (error) => failed(`the machine didn't start: ${String(error)}`),
            });

            return machine;
          }),
      }),
    );

    // Setting up the machine comes before anything happens on it.
    const settingUp = (what: string, change: () => void) =>
      Option.match(setup.running, {
        onNone: () => Effect.sync(change),
        onSome: () => Effect.fail(failed(`${what} must be set up before anything happens`)),
      });

    return {
      personas: (logins) =>
        settingUp("personas", () => {
          setup.personas = [
            ...setup.personas,
            ...logins.filter((login) => !setup.personas.includes(login)),
          ];
        }),
      sandboxed: Effect.suspend(() =>
        settingUp("the sandbox", () => {
          setup.sandboxed = true;
        }),
      ),
      holdSecret: Effect.suspend(() =>
        settingUp("the secret file", () => {
          setup.secret = true;
        }),
      ),
      willReadSecret: (login) =>
        settingUp("what the agent tries", () => {
          setup.readingSecret.add(login);
        }),
      willCallOutside: (login) =>
        settingUp("what the agent tries", () => {
          setup.callingOutside.add(login);
        }),
      willWaitUntilStopped: (login) =>
        settingUp("what the agent tries", () => {
          setup.waiting.add(login);
        }),
      noRuntime: Effect.suspend(() =>
        settingUp("the runtime", () => {
          setup.noRuntime = true;
        }),
      ),
      fileIssue: (labels) => Effect.map(running, (machine) => machine.fileIssue(labels)),
      cancel: (run) =>
        Effect.flatMap(running, (machine) =>
          Effect.tryPromise({
            try: () => machine.cancel(run),
            catch: (error) => failed(`the run couldn't be cancelled: ${String(error)}`),
          }),
        ),
      world: Effect.flatMap(running, (machine) => worldOf(machine, config)),
      waitUntil: (description, find) =>
        Effect.flatMap(running, (machine) =>
          pollFor(
            pollingOf(machine),
            () => Effect.map(worldOf(machine, config), find),
            () => `waited ${WAIT_MS / 1000}s for ${description}`,
          ),
        ),
    } satisfies SandboxDomain;
  });

export const container = (config: ContainerConfig): Driver<SandboxDomain> => ({
  name: "container",
  open: openContainer(config),
  timeout: WAIT_MS + 120_000,
});
