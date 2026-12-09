// A repo as this process runs its flows: its config layers and flows, read
// from the trusted tree on its default branch (or the working copy, to try a
// change), and each persona's services, built once and shared by every
// trigger, gate and run of its flows as that persona.

import {
  describeError,
  type Flow,
  Machine,
  NO_SANDBOX,
  RunLog,
  type SetupError,
  type WorkItem,
} from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import type * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { type Persona, samePersona } from "../../../../kernel/persona.value-object.ts";
import { RunId } from "../../../../kernel/run-id.id.ts";
import { ConfigError } from "../../../../platform/config-error.ts";
import { snapshotConfig, snapshotTree } from "../../../../platform/config-snapshot.ts";
import { HostEnvironment } from "../../../../platform/environment.ts";
import { type Exec } from "../../../../platform/exec.ts";
import { loadFlows, type PackageOverrides } from "../../../../platform/flow-loader.ts";
import { GateSlotsLive } from "../../../../platform/gate-slots.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import {
  checkFlowSettings,
  checkManualSchedules,
  type EffectiveRepo,
  type EnrolledRepo,
  loadRepo,
  type MachineConfig,
  type PersonaRepo,
} from "../../../../repo-config.ts";
import { RunsCommands } from "../../runs.command-handlers.ts";
import { RunsQueries } from "../../runs.query-handlers.ts";
import {
  defaultPersona,
  type FlowOrigin,
  repoServices,
  RunFailed,
  type ServicesFor,
} from "./engine.ts";
import { withRepoOver } from "./flow-registry.ts";
import { sandboxedSpawner } from "./sandboxed-commands.ts";

// Runs a flow's trigger with the repo's services, as the runtime does, for a
// composition root that asks one itself (a foreground run, a rehearsal): it
// reads this machine's runs through the runs' queries.
const runningHere = (runId: string) =>
  RunsQueries.use((runs) => runs.FindRunQuery({ runId: RunId.make(runId) })).pipe(
    Effect.map((found) => Option.map(found.run, (run) => run.status === "running")),
  );

export const withRepo = withRepoOver(runningHere);

// withRepo for a CI run job (#519), to whose trigger the reservation its plan
// job made is a run that has ended: a trigger that leaves alone a pull request
// another run owns (the SDK's ownedByARun) would leave the job's own item
// alone otherwise.
export const withRepoReservedFor = (reservation: Option.Option<string>) =>
  withRepoOver((runId: string) => {
    if (Option.contains(reservation, runId)) {
      return Effect.succeedSome(false);
    }

    return runningHere(runId);
  });

export type OpenRepo = {
  readonly repo: EffectiveRepo;
  readonly flows: ReadonlyMap<string, Flow>;
  readonly tree: Option.Option<string>;
};

// The trusted .chernabog/ comes from the config branch, GitHub's default; `fromCheckout` reads the
// working copy instead, for trying out a change before merging it. `pinned` reads the snapshot of
// one tree instead, as a spoke reads the tree its hub trusted and loaded.
export const repoConfigDir = (
  enrolled: EnrolledRepo,
  fromCheckout: boolean,
  pinned: Option.Option<string> = Option.none(),
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    let tree = Option.none<string>();
    let configDir = `${enrolled.path}/.chernabog`;

    if (!fromCheckout) {
      const snapshot = yield* Option.match(pinned, {
        onNone: () => snapshotConfig(enrolled.path),
        onSome: (one) => snapshotTree(enrolled.path, one),
      });

      tree = Option.some(snapshot.tree);
      configDir = snapshot.configDir;
    }

    if (!(yield* fs.exists(configDir))) {
      return yield* new ConfigError({
        message: `${enrolled.path}: no .chernabog/; run chernabog init`,
      });
    }

    return { tree, configDir };
  });

// A repo's flow `name` as the snapshot of `tree` has it, extracted and
// installed again if it's gone: what a run that started from that tree resumes.
const flowFromTree = (enrolled: EnrolledRepo, tree: string, name: string) =>
  Effect.gen(function* () {
    const snapshot = yield* snapshotTree(enrolled.path, tree);
    const flows = yield* loadFlows(snapshot.configDir);

    return yield* Effect.fromOption(Option.fromUndefinedOr(flows.get(name))).pipe(
      Effect.mapError(
        () =>
          new RunFailed({ message: `.chernabog/ as this run started from it has no flow ${name}` }),
      ),
    );
  }).pipe(
    Effect.mapError((error) =>
      Option.getOrElse(
        Option.liftPredicate(error, Schema.is(RunFailed)),
        () =>
          new RunFailed({
            message: `loading .chernabog/ as this run started from it (tree ${tree}): ${describeError(error)}`,
          }),
      ),
    ),
  );

// Where a repo's flows, loaded from `tree`, come from, by flow name: so a run
// that started from another tree resumes against that tree's snapshot.
export const flowOrigins = (enrolled: EnrolledRepo, tree: string) =>
  Effect.map(
    Effect.context<Effect.Services<ReturnType<typeof flowFromTree>>>(),
    (context) =>
      (name: string): FlowOrigin => ({
        tree,
        flowAt: (at) => flowFromTree(enrolled, at, name).pipe(Effect.provideContext(context)),
      }),
  );

// `overrides` reads recipe packages from directories of their own, as
// `chernabog rehearse --package` does.
export const openRepo = (
  machine: MachineConfig,
  enrolled: EnrolledRepo,
  fromCheckout: boolean,
  overrides: PackageOverrides = new Map(),
  pinned: Option.Option<string> = Option.none(),
) =>
  Effect.gen(function* () {
    const { configDir, tree } = yield* repoConfigDir(enrolled, fromCheckout, pinned);
    const repo = yield* loadRepo(machine, enrolled, configDir, overrides);
    const flows = yield* loadFlows(configDir, overrides);
    yield* checkManualSchedules(repo, flows);
    yield* checkFlowSettings(repo, flows);

    return { repo, flows, tree } satisfies OpenRepo;
  });

// What a trigger, gate or step logs outside any run goes to stderr.
const consoleRunLog = RunLog.of({
  log: (line) => Console.error(line),
  step: () => Effect.void,
  stepDone: () => Effect.void,
  stepFinished: () => Effect.void,
});

// The platform a repo's flows run commands with: a sandboxed repo's run in
// containers from its image (ADR 24, decision 10), anything else's on the host.
const flowPlatform = (
  repo: PersonaRepo,
  platform: Context.Context<
    | FileSystem.FileSystem
    | ChildProcessSpawner.ChildProcessSpawner
    | Exec
    | Crypto.Crypto
    | HostEnvironment
  >,
) => {
  const sandbox = repo.settings.sandbox ?? NO_SANDBOX;

  if (sandbox.name === "none") {
    return platform;
  }

  return Context.add(
    platform,
    ChildProcessSpawner.ChildProcessSpawner,
    sandboxedSpawner(
      {
        sandbox: { ...sandbox, name: sandbox.name },
        settings: repo.settings,
        user: {
          uid: Option.fromUndefinedOr(process.getuid?.()),
          gid: Option.fromUndefinedOr(process.getgid?.()),
        },
        platform: process.platform,
        host: Context.get(platform, HostEnvironment).variables,
      },
      platform,
    ),
  );
};

// One repo's services as one persona, with its account, agent and launcher,
// built once at its composition point and shared by every trigger, gate and
// run of its flows as that persona, beside the logins this machine acts as.
// Fails with the setup error that stops the persona acting, such as a login gh
// doesn't have.
export const buildRepoContext = (repo: PersonaRepo, machine: MachineConfig) =>
  Effect.gen(function* () {
    const gatesDir = homePaths((yield* Home).root).gates;

    const platform = yield* Effect.context<
      | FileSystem.FileSystem
      | ChildProcessSpawner.ChildProcessSpawner
      | Exec
      | Crypto.Crypto
      | HostEnvironment
    >();

    const services = yield* Layer.build(
      Layer.mergeAll(
        repoServices(
          repo.settings,
          machine.usageGate,
          machine.agents,
          repo.persona,
          repo.announcePhases,
        ),
        Layer.succeed(RunLog, consoleRunLog),
        Layer.succeed(Machine, Machine.of({ personas: machine.github })),
        GateSlotsLive(gatesDir, machine.gates),
      ),
    );

    return Context.merge(flowPlatform(repo, platform), services);
  });

export type RepoContext = Effect.Success<ReturnType<typeof buildRepoContext>>;

// The services in a repo context.
export type RepoServices = RepoContext extends Context.Context<infer R> ? R : never;

// A persona's services, or the setup error that stops it acting.
export type PersonaContext = {
  readonly persona: Persona;
  readonly services: Effect.Effect<RepoContext, SetupError>;
};

// One persona's services, built now, and built again each time they're asked
// for while setup fails, so a persona logged in after the daemon started acts
// without a restart.
const personaServices = (own: PersonaRepo, machine: MachineConfig) =>
  Effect.gen(function* () {
    const build = Effect.provideContext(
      buildRepoContext(own, machine),
      yield* Effect.context<Effect.Services<ReturnType<typeof buildRepoContext>>>(),
    );

    return { build, built: yield* Ref.make(yield* Effect.result(build)) };
  }).pipe(
    Effect.map(({ build, built }) => {
      const again = Effect.result(build).pipe(
        Effect.tap((result) => Ref.set(built, result)),
        Effect.flatMap(Effect.fromResult),
      );

      return Ref.get(built).pipe(
        Effect.flatMap(Result.match({ onSuccess: Effect.succeed, onFailure: () => again })),
      );
    }),
  );

// The repo's services for each of its personas.
export const buildPersonaContexts = (repo: EffectiveRepo, machine: MachineConfig) =>
  Effect.forEach(repo.personas, (own) =>
    Effect.map(personaServices(own, machine), (services): PersonaContext => ({
      persona: own.persona,
      services,
    })),
  );

// Picks a run's services by its persona.
export const servicesFrom =
  (contexts: ReadonlyArray<PersonaContext>): ServicesFor<RepoServices> =>
  (persona) =>
    Option.map(
      Arr.findFirst(contexts, (candidate) => samePersona(candidate.persona, persona)),
      (found) => found.services,
    );

// Once a repo has named personas, its runs from before them become its first
// persona's, so they keep resuming and holding that persona's slots.
export const adoptRuns = (repo: EffectiveRepo) =>
  Option.match(defaultPersona(repo), {
    onNone: () => Effect.void,
    onSome: (login) =>
      RunsCommands.use((runs) =>
        runs.AdoptImplicitRunsCommand({ repo: repo.settings.name, login }),
      ).pipe(Effect.asVoid),
  });

// The item a person named that the trigger didn't report, when the flow can
// find it by its key, as `start` finds the issue `chernabog start` names.
export const unreportedItem = (
  flow: Flow,
  named: Option.Option<string>,
  items: ReadonlyArray<WorkItem>,
) =>
  Option.match(
    Option.filter(
      Option.product(named, Option.fromUndefinedOr(flow.item)),
      ([key]) => !items.some((found) => found.key === key),
    ),
    {
      onNone: () => Effect.succeed<ReadonlyArray<WorkItem>>([]),
      onSome: ([key, find]) => Effect.map(find(key), Option.toArray),
    },
  );
