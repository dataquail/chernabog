// Trusting a repo's .chernabog/ from the dashboard: the page reads what
// changed since the tree trusted before (GET /api/trust/:name), and its Trust
// button sends back the tree the person reviewed (POST /api/trust/:name),
// which the daemon trusts only while it's still the one on the default
// branch, and only for a request that passes the listener's token, Origin and
// Content-Type checks. A change pushed since is a desktop notification, once.

import { type ChildProcess, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  DaemonStatus,
  PendingTrust,
  Refusal,
  TrustGranted,
} from "../../src/interface/daemon/daemon.protocol.ts";
import { openSandbox, type Sandbox, waitFor } from "./sandbox.ts";

// A port nothing listens on now.
const freePort = () => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);

  return port ?? 0;
};

const decodePending = Schema.decodeUnknownSync(PendingTrust);
const decodeGranted = Schema.decodeUnknownSync(TrustGranted);
const decodeRefusal = Schema.decodeUnknownSync(Refusal);
const decodeStatus = Schema.decodeUnknownSync(DaemonStatus);

describe("trusting a repo from the dashboard", () => {
  let sandbox: Sandbox;
  let daemon: Option.Option<ChildProcess> = Option.none();
  let exit: Promise<number> = Promise.resolve(0);
  const port = freePort();
  const page = `http://127.0.0.1:${port}`;
  const socket = () => join(sandbox.home, "daemon.sock");

  const startDaemon = async () => {
    const started = sandbox.cli(["daemon"]);
    daemon = Option.some(started);

    exit = new Promise((resolve) => {
      started.on("close", (code) => {
        resolve(code ?? -1);
      });
    });

    await waitFor(() => existsSync(socket()), "the daemon's socket");
  };

  const stopDaemon = async () => {
    if (Option.exists(daemon, (running) => Option.isNone(Option.fromNullishOr(running.exitCode)))) {
      Option.getOrThrow(daemon).kill("SIGTERM");
    }

    await exit;
  };

  // The cookie the listener sets for the token, as a browser sends it back.
  const cookie = async () => {
    const token = readFileSync(join(sandbox.home, "dashboard.token"), "utf8").trim();
    const landing = await fetch(`${page}/?token=${token}`, { redirect: "manual" });

    return (landing.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  };

  // The page's own request: same origin, JSON, with the cookie.
  const asPage = async () => ({
    cookie: await cookie(),
    origin: page,
    "content-type": "application/json",
  });

  const pending = async () => {
    const response = await fetch(`${page}/api/trust/demo`, {
      headers: { cookie: await cookie() },
    });

    expect(response.status).toBe(200);

    return decodePending(await response.json());
  };

  const trust = async (tree: string, headers: Record<string, string>) =>
    fetch(`${page}/api/trust/demo`, {
      method: "POST",
      headers,
      body: JSON.stringify({ tree }),
    });

  const repoStatus = async () => {
    const response = await fetch(`${page}/api/status`, { headers: { cookie: await cookie() } });

    return decodeStatus(await response.json()).repos.map((repo) => [repo.name, repo.status]);
  };

  const notifications = () => {
    const log = join(sandbox.root, "notify.log");

    if (!existsSync(log)) {
      return [];
    }

    return readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line.length > 0);
  };

  const git = (...args: Array<string>) => {
    const ran = spawnSync("git", ["-C", sandbox.checkout, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
    });

    expect(ran.status).toBe(0);
  };

  beforeAll(async () => {
    sandbox = openSandbox();
    await startDaemon();
    const started = await sandbox.runCli(["ui", "start", "--port", String(port)]);
    expect(started.code).toBe(0);
  }, 60_000);

  afterAll(async () => {
    if ("DEBUG_DAEMON" in process.env) {
      process.stdout.write(`${sandbox.daemonLog()}\n`);
    }

    await stopDaemon();
    await sandbox.github.stop();
  }, 30_000);

  test("shows what a first trust approves, trusting nothing", async () => {
    const shown = await pending();

    expect(shown.repo).toBe("dataquail/demo");
    expect(shown.tree).toMatch(/^[0-9a-f]{40}$/);
    expect(shown.trusted).toEqual(Option.none());
    expect(Option.getOrElse(shown.changes, () => "")).toContain("first trust; .chernabog/ holds:");
    expect(await repoStatus()).toEqual([["demo", "untrusted"]]);
  }, 30_000);

  test("refuses a Trust without the cookie, from another origin, or not as JSON", async () => {
    const { tree } = await pending();
    const headers = await asPage();

    expect((await trust(tree, { origin: page, "content-type": "application/json" })).status).toBe(
      401,
    );
    expect((await trust(tree, { ...headers, origin: "http://evil.example" })).status).toBe(403);
    expect(
      (await trust(tree, { ...headers, "content-type": "application/x-www-form-urlencoded" }))
        .status,
    ).toBe(415);
    expect((await trust(tree, { ...headers, host: `attacker.example:${port}` })).status).toBe(403);

    expect(existsSync(join(sandbox.home, "trust.json"))).toBe(false);
    expect(await repoStatus()).toEqual([["demo", "untrusted"]]);
  }, 30_000);

  test("refuses a tree other than the one on the default branch, trusting nothing", async () => {
    const response = await trust("0".repeat(40), await asPage());
    const refusal = decodeRefusal(await response.json());

    expect([response.status, refusal.tag]).toEqual([409, "ConfigTreeMoved"]);
    expect(refusal.error).toContain("nothing was trusted, review it again");
    expect(existsSync(join(sandbox.home, "trust.json"))).toBe(false);
  }, 30_000);

  test("trusts the tree reviewed, and the daemon restarts on it", async () => {
    const { tree } = await pending();
    const response = await trust(tree, await asPage());

    expect(response.status).toBe(200);
    expect(decodeGranted(await response.json())).toEqual({
      repo: "dataquail/demo",
      tree,
      trusted: true,
    });
    expect(await exit).toBe(75);
    expect(sandbox.daemonLog()).toContain(
      `dataquail/demo: trusted ${tree.slice(0, 8)} from the dashboard`,
    );

    await startDaemon();
    await waitFor(
      () => sandbox.daemonLog().split(`dashboard listening on ${page}/`).length > 2,
      "the dashboard to open again",
    );
    expect(await repoStatus()).toEqual([["demo", "ready"]]);
  }, 60_000);

  test("a change pushed since is one desktop notification, and shows what changed", async () => {
    const config = join(sandbox.checkout, ".chernabog", "config.yaml");
    writeFileSync(config, `${readFileSync(config, "utf8")}# reviewed from the dashboard\n`);
    git("add", ".chernabog/config.yaml");
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "change");
    git("push", "-q", "origin", "main");

    for (const _ of [1, 2]) {
      const reloaded = await fetch("http://daemon/reload", { method: "POST", unix: socket() });
      expect(reloaded.status).toBe(200);
    }

    const shown = notifications();
    expect(shown.length).toBe(1);
    expect(shown[0]).toContain("demo waits on your trust");
    expect(shown[0]).toContain("review it on the dashboard (chernabog ui)");

    expect(await repoStatus()).toEqual([["demo", "untrusted"]]);
    const changed = await pending();
    expect(Option.isSome(changed.trusted)).toBe(true);
    expect(Option.getOrElse(changed.changes, () => "")).toContain("# reviewed from the dashboard");
  }, 60_000);
});
