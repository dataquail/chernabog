// A machine whose repo runs its agent sessions in a real Docker or Podman
// (ADR 24), for the container driver (test/features/drivers/container.ts):
// openSandbox's real CLI and daemon against the fake GitHub, with the fake
// claude (test/fakebin/claude) baked into the repo's image, so the agent is
// fake and everything around it is real: the image build, `run`'s mounts and
// labels, the hub's session API reached from inside the container, cancel
// and the cleanup by label.
//
// A real container gets only the session's own environment, so what each
// persona's agent is to try goes in .fake-claude.json, committed on main,
// and the agent says what it tried in the work it commits. What the machine
// shows:
//
// - runs, from the home's state.db;
// - containers, by the labels chernabog gives them, from the runtime itself:
//   the ones it holds now, and the ones it ran, from a look every POLL_MS
//   that keeps each one with a run label;
// - what reached a session's routes, from the hub's telemetry, whose HTTP
//   server spans name each request's path and status;
// - the pull requests on the fake GitHub, and what their agent tried, from
//   fake-claude-tried.json at their head;
// - agent sessions on the host, as fakebin/claude logs them outside a
//   container, where it has the sandbox's FAKE_CLAUDE_LOG.

import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Database } from "bun:sqlite";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { issueOfBranch } from "../features/drivers/cast.ts";
import type {
  ContainerSeen,
  PullRequestSeen,
  RunSeen,
  SessionCallSeen,
  TriedSeen,
} from "../features/sandbox-domain.ts";
import { type CliResult, openSandbox, type Sandbox } from "./sandbox.ts";

export type Runtime = "docker" | "podman";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// How often the runtime's containers are looked at.
const POLL_MS = 500;

// The repo's flows tick every two seconds.
const OFTEN = { schedule: "*/2 * * * * *" };

// The Claude token a sandboxed session signs in with, as `claude setup-token`
// prints one.
const CLAUDE_TOKEN = "sk-ant-oat01-container-machine-token";

// The labels chernabog gives a run's containers (ADR 24, decision 9).
const RUN_LABEL = "chernabog.run";
const SESSION_LABEL = "chernabog.session";

// What the driver was asked to run on, from CHERNABOG_FEATURES_CONTAINER.
export const namedRuntime = () => Option.fromUndefinedOr(process.env.CHERNABOG_FEATURES_CONTAINER);

// Where PATH finds the runtime's CLI.
export const whichRuntime = (runtime: Runtime) => Option.fromNullishOr(Bun.which(runtime));

// Whether `info` reaches the runtime's daemon or machine.
export const runtimeReachable = (path: string) =>
  Bun.spawnSync([path, "info"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;

// The image the repo's sessions run in: Bun, for the fake claude, and git and
// curl, which a session needs; its user is the person's, as the template's is.
const dockerfile = () => `FROM oven/bun:${Bun.version}-slim
RUN apt-get update \\
  && apt-get install -y --no-install-recommends ca-certificates curl git \\
  && rm -rf /var/lib/apt/lists/*
COPY claude /usr/local/bin/claude
RUN chmod 0755 /usr/local/bin/claude
ARG AGENT_UID=1000
ARG AGENT_GID=1000
RUN if ! getent group "$AGENT_GID" > /dev/null; then groupadd --gid "$AGENT_GID" agent; fi \\
  && if ! getent passwd "$AGENT_UID" > /dev/null; then useradd --uid "$AGENT_UID" --gid "$AGENT_GID" --create-home --shell /bin/sh agent; fi
USER \${AGENT_UID}:\${AGENT_GID}
`;

// What a persona's agent is to try.
export type Plan = {
  readonly wait: boolean;
  readonly readSecret: boolean;
  readonly callOutside: boolean;
};

export type ContainerSetup = {
  readonly runtime: Runtime;
  // The runtime's CLI, which the daemon's PATH finds before fakebin's.
  readonly path: string;
  readonly personas: ReadonlyArray<string>;
  readonly sandboxed: boolean;
  // Whether the machine holds a secret file outside the worktree.
  readonly secret: boolean;
  // Whether the machine has no container runtime.
  readonly noRuntime: boolean;
  readonly plans: Readonly<Record<string, Plan>>;
};

const runtimeOut = async (path: string, args: ReadonlyArray<string>) => {
  const child = Bun.spawn([path, ...args], { stdout: "pipe", stderr: "ignore" });
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);

  if (code !== 0) {
    return "";
  }

  return stdout;
};

const idsIn = (listed: string) => listed.split(/\s+/).filter((id) => id !== "");

const LABELS_FORMAT = `{{.Id}}\t{{index .Config.Labels "${RUN_LABEL}"}}\t{{index .Config.Labels "${SESSION_LABEL}"}}`;

const containerOf = (line: string): ReadonlyArray<ContainerSeen> => {
  const [id = "", run = "", session = ""] = line.trim().split("\t");

  if (id === "" || run === "") {
    return [];
  }

  return [{ id, run, session: Option.liftPredicate(session, (named) => named !== "") }];
};

// The containers the runtime holds now with a run label, running or not.
const containersNow = async (path: string): Promise<ReadonlyArray<ContainerSeen>> => {
  const ids = idsIn(await runtimeOut(path, ["ps", "-aq", "--filter", `label=${RUN_LABEL}`]));

  if (ids.length === 0) {
    return [];
  }

  const inspected = await runtimeOut(path, ["inspect", "--format", LABELS_FORMAT, ...ids]);

  return inspected.split("\n").flatMap(containerOf);
};

const RunRow = Schema.Struct({
  id: Schema.String,
  item_key: Schema.String,
  persona: Schema.NullOr(Schema.String),
  status: Schema.String,
  summary: Schema.NullOr(Schema.String),
});

const ISSUE_KEY = /^issue-(\d+)$/;

const runSeen = (row: typeof RunRow.Type): RunSeen => ({
  id: row.id,
  issue: Option.map(Option.fromNullishOr(ISSUE_KEY.exec(row.item_key)), (found) =>
    Number(found[1]),
  ),
  persona: Option.fromNullishOr(row.persona),
  status: row.status,
  summary: Option.fromNullishOr(row.summary),
});

const hasRuns = (db: Database) =>
  db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'om_runs'").all()
    .length > 0;

// The runs this home recorded; none before the daemon made state.db.
const runsOf = (sandbox: Sandbox): ReadonlyArray<RunSeen> => {
  const file = join(sandbox.home, "state.db");

  if (!existsSync(file)) {
    return [];
  }

  const db = new Database(file, { readonly: true });

  if (!hasRuns(db)) {
    db.close();

    return [];
  }

  const rows = Schema.decodeUnknownSync(Schema.Array(RunRow))(
    db.query("SELECT id, item_key, persona, status, summary FROM om_runs").all(),
  );

  db.close();

  return rows.map(runSeen);
};

// A session route's path, as the session API serves it (session-api.server.ts).
const SESSION_ROUTE =
  /^\/runs\/([A-Za-z0-9-]+)\/sessions\/([A-Za-z0-9-]+)\/([a-z]+(?:\/[a-z-]+)?)$/;

const SpanLine = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("span"),
    attributes: Schema.Struct({
      "url.path": Schema.String,
      "http.response.status_code": Schema.Finite,
    }),
  }),
);

const sessionCallOf = (line: string): ReadonlyArray<SessionCallSeen> =>
  Option.toArray(
    Option.flatMap(Schema.decodeOption(SpanLine)(line), (span) =>
      Option.map(
        Option.fromNullishOr(SESSION_ROUTE.exec(span.attributes["url.path"])),
        ([, run = "", session = "", route = ""]) => ({
          run,
          session,
          route,
          status: span.attributes["http.response.status_code"],
        }),
      ),
    ),
  );

// The requests the hub's session API answered, from the daemon's telemetry,
// which its HTTP server's spans are in.
const sessionCallsOf = (sandbox: Sandbox): ReadonlyArray<SessionCallSeen> => {
  const telemetry = join(sandbox.home, "telemetry");

  if (!existsSync(telemetry)) {
    return [];
  }

  return [...new Bun.Glob("*/daemon-*.jsonl").scanSync(telemetry)].flatMap((file) =>
    readFileSync(join(telemetry, file), "utf8")
      .split("\n")
      .filter((line) => line.includes('"url.path":"/runs/'))
      .flatMap(sessionCallOf),
  );
};

const TriedFile = Schema.fromJsonString(
  Schema.Struct({
    read: Schema.optionalKey(
      Schema.Struct({
        text: Schema.optionalKey(Schema.String),
        error: Schema.optionalKey(Schema.String),
      }),
    ),
    otherSession: Schema.optionalKey(Schema.Finite),
    commands: Schema.optionalKey(Schema.Finite),
  }),
);

const NOTHING_TRIED: TriedSeen = {
  secret: Option.none(),
  otherSession: Option.none(),
  commands: Option.none(),
};

// What the agent said it tried, in fake-claude-tried.json at `sha`.
const triedAt = (sandbox: Sandbox, sha: string): TriedSeen => {
  const shown = Bun.spawnSync(["git", "show", `${sha}:fake-claude-tried.json`], {
    cwd: sandbox.bare,
    stdout: "pipe",
    stderr: "ignore",
  });

  if (shown.exitCode !== 0) {
    return NOTHING_TRIED;
  }

  return Option.match(Schema.decodeOption(TriedFile)(shown.stdout.toString()), {
    onNone: () => NOTHING_TRIED,
    onSome: (tried) => ({
      secret: Option.map(Option.fromUndefinedOr(tried.read), (read) =>
        Option.fromUndefinedOr(read.text),
      ),
      otherSession: Option.fromUndefinedOr(tried.otherSession),
      commands: Option.fromUndefinedOr(tried.commands),
    }),
  });
};

const pullRequestsOf = (sandbox: Sandbox): ReadonlyArray<PullRequestSeen> =>
  [...sandbox.github.pulls.values()].map((pull) => ({
    number: pull.number,
    author: pull.author,
    issue: issueOfBranch(pull.head),
    tried: Option.match(
      Option.orElse(sandbox.github.refSha(`refs/heads/${pull.head}`), () =>
        Option.fromUndefinedOr(pull.mergedHead),
      ),
      { onNone: () => NOTHING_TRIED, onSome: (sha) => triedAt(sandbox, sha) },
    ),
  }));

// What fakebin/claude reads from .fake-claude.json, by persona.
const PlansFile = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      wait: Schema.Boolean,
      read: Schema.optionalKey(Schema.String),
      callOutside: Schema.Boolean,
    }),
  ),
);

const plansFile = (setup: ContainerSetup, secret: string) =>
  `${Schema.encodeSync(PlansFile)(
    Object.fromEntries(
      Object.entries(setup.plans).map(([login, plan]) => [
        login,
        {
          wait: plan.wait,
          callOutside: plan.callOutside,
          ...Object.fromEntries(
            Option.toArray(Option.liftPredicate(["read", secret], () => plan.readSecret)),
          ),
        },
      ]),
    ),
  )}\n`;

// The team's config: its personas, and its sandbox when the scenario gives it
// one; none, on the host, otherwise.
const repoConfigOf = (setup: ContainerSetup) => {
  const personas = [...setup.personas];

  if (setup.sandboxed) {
    return { personas, sandbox: setup.runtime };
  }

  return { personas, sandbox: "none" };
};

const sandboxFor = (setup: ContainerSetup) =>
  openSandbox(repoConfigOf(setup), {
    launcher: "tmux",
    github: [...setup.personas],
    personas: [...setup.personas],
    recipes: ["implement"],
    personaFlows: Object.fromEntries(setup.personas.map((login) => [login, { implement: OFTEN }])),
    repoFiles: {
      "sandbox/Dockerfile": dockerfile(),
      "sandbox/claude": readFileSync(join(ROOT, "test/fakebin/claude"), "utf8"),
    },
  });

// The CLI's and daemon's environment: a PATH that finds the real runtime
// before fakebin's stand-in, or, with no runtime, the stand-in answering as
// if none were installed.
type RuntimeEnv = { readonly PATH: string; readonly FAKE_RUNTIME_MISSING: string };

const envFor = (setup: ContainerSetup, sandbox: Sandbox): RuntimeEnv => {
  if (setup.noRuntime) {
    return { PATH: sandbox.env.PATH, FAKE_RUNTIME_MISSING: "1" };
  }

  const bin = join(sandbox.root, "runtime-bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(setup.path, join(bin, setup.runtime));

  return { PATH: `${bin}:${sandbox.env.PATH}`, FAKE_RUNTIME_MISSING: "" };
};

const ok = (args: ReadonlyArray<string>, result: CliResult) => {
  if (result.code !== 0) {
    throw new Error(`chernabog ${args.join(" ")} failed: ${result.output}`);
  }
};

export const openContainerMachine = (setup: ContainerSetup) => {
  const sandbox = sandboxFor(setup);
  const env = envFor(setup, sandbox);
  const secret = join(sandbox.root, "secret.txt");
  const ran = new Map<string, ContainerSeen>();
  let daemon = Option.none<ChildProcess>();
  const watch = { looking: true };

  // Keeps each container the runtime runs with a run label, until stopped.
  const watched = (async () => {
    while (watch.looking) {
      for (const container of await containersNow(setup.path)) {
        ran.set(container.id, container);
      }

      await Bun.sleep(POLL_MS);
    }
  })();

  const cli = async (args: ReadonlyArray<string>) => {
    const result = await sandbox.runCli(args, env);
    ok(args, result);
  };

  // Sets the machine up as the scenario said, and starts the daemon: the
  // agents' plans on main, the account's Claude token, and the repo trusted.
  const start = async () => {
    if (setup.secret) {
      writeFileSync(secret, "the machine's secret\n");
    }

    writeFileSync(join(sandbox.checkout, ".fake-claude.json"), plansFile(setup, secret));
    sandbox.git(sandbox.checkout, "add", ".fake-claude.json");
    sandbox.git(sandbox.checkout, "commit", "-qm", "test: what the fake agents try");
    sandbox.git(sandbox.checkout, "push", "-q", "origin", "main");

    const args = ["accounts", "set-token", "work"];
    ok(args, await sandbox.runCliWithInput(args, `${CLAUDE_TOKEN}\n`, env));
    await cli(["trust", "demo"]);

    daemon = Option.some(sandbox.cli(["daemon"], env));
    await sandbox.daemonReady();
  };

  const ours = () => new Set(runsOf(sandbox).map((run) => run.id));

  // Stops the daemon and the look at the runtime, then removes, by their run
  // label, any container of this machine's runs a failed scenario left, and
  // stops the fake GitHub.
  const stop = async () => {
    watch.looking = false;
    await watched;

    for (const child of Option.toArray(daemon)) {
      await sandbox.stopDaemon(child);
    }

    for (const run of ours()) {
      const ids = idsIn(
        await runtimeOut(setup.path, ["ps", "-aq", "--filter", `label=${RUN_LABEL}=${run}`]),
      );

      if (ids.length > 0) {
        await runtimeOut(setup.path, ["rm", "-f", ...ids]);
      }
    }

    await sandbox.github.stop();
  };

  return {
    start,
    stop,
    fileIssue: (labels: ReadonlyArray<string>) => sandbox.github.addIssue("Filed work", labels),
    // As a person ends a sandboxed run: a plain cancel leaves its session,
    // and so its container, open for them (cancel-run.handler.ts).
    cancel: (run: string) => cli(["cancel", run, "--close-session"]),
    runs: () => runsOf(sandbox),
    containersRan: () => {
      const runs = ours();

      return [...ran.values()].filter((container) => runs.has(container.run));
    },
    containersLeft: async () => {
      const runs = ours();

      return (await containersNow(setup.path)).filter((container) => runs.has(container.run));
    },
    sessionCalls: () => sessionCallsOf(sandbox),
    pullRequests: () => pullRequestsOf(sandbox),
    hostSessions: () => sandbox.claudeCalls().length,
    daemonLog: () => sandbox.daemonLog(),
  };
};

export type ContainerMachine = ReturnType<typeof openContainerMachine>;
