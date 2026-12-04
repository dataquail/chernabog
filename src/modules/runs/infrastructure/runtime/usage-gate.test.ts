import {
  DEFAULT_LABELS,
  HEADLESS,
  printJson,
  type RepoSettings,
  Usage as UsageService,
} from "@chernabog/core";
import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";

import { effect, effectAtHomeWith } from "../../../../../test/effect-test.ts";
import { fixture } from "../../../../../test/fixtures.ts";
import { HostEnvironment } from "../../../../platform/environment.ts";
import { Exec, execOk, execTestLayer } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import { DEFAULT_LIMITS } from "../../../../repo-config.ts";
import { UsageLive } from "./sdk-live.ts";
import {
  checkAccount,
  decideLaunch,
  type GateConfig,
  isExpired,
  keychainServiceFor,
  parseUsageReading,
  readingStands,
  readStoredOAuth,
  readUsageLogLine,
  refreshByRunningClaude,
  runUsageGate,
  statuslineSettings,
  statuslineUsage,
  UsageResponse,
} from "./usage-gate.ts";

const config: GateConfig = {
  targetEndUsage: 0.95,
  taskCostEstimate: 0.04,
  fiveHourCeiling: 0.4,
  humanRatePerHour: 0.005,
};

const now = DateTime.makeUnsafe("2026-10-15T20:00:00Z");

const recorded = fixture("usage.json", UsageResponse).pipe(
  Effect.flatMap((response) => parseUsageReading(response, now)),
);

type Usage = {
  readonly fiveHour?: number;
  readonly sevenDay?: number;
  readonly sevenDayResetsAt?: string;
};

const reading = (usage: Usage) =>
  parseUsageReading(
    {
      five_hour: { utilization: usage.fiveHour ?? 10, resets_at: "2026-10-15T21:00:00Z" },
      seven_day: {
        utilization: usage.sevenDay ?? 20,
        resets_at: usage.sevenDayResetsAt ?? "2026-10-18T20:00:00Z",
      },
    },
    now,
  );

const launches = (usage: Usage) =>
  reading(usage).pipe(Effect.map((parsed) => decideLaunch(parsed, config, now)));

test("the personal config dir reads its own keychain item, the one Claude Code names after its path", () => {
  expect(keychainServiceFor(Option.some("/Users/dev/.claude-personal"))).toBe(
    "Claude Code-credentials-402de754",
  );
});

effect("the recorded reading, early in the week with little used, launches", () =>
  Effect.gen(function* () {
    const decision = decideLaunch(yield* recorded, config, now);
    expect(decision.launch).toBe(true);
  }),
);

effect("utilization arrives as a percentage and is compared as a fraction", () =>
  Effect.gen(function* () {
    expect((yield* recorded).fiveHour.used).toBe(0.01);
  }),
);

effect("five-hour usage at the ceiling skips, leaving room for interactive work", () =>
  Effect.gen(function* () {
    const decision = yield* launches({ fiveHour: 40 });
    expect(decision.launch).toBe(false);
    expect(decision.reason).toMatch(/five-hour/);
  }),
);

effect("weekly headroom below one task skips", () =>
  Effect.gen(function* () {
    // 0.95 − 0.80 − 0.005 × 72h = −0.21
    expect((yield* launches({ sevenDay: 80 })).launch).toBe(false);
  }),
);

effect("close to the weekly reset, what is left gets used", () =>
  Effect.gen(function* () {
    // 0.95 − 0.80 − 0.005 × 2h = 0.14
    expect(
      (yield* launches({ sevenDay: 80, sevenDayResetsAt: "2026-10-15T22:00:00Z" })).launch,
    ).toBe(true);
  }),
);

effect("headroom exactly equal to the estimate launches despite float error", () =>
  Effect.gen(function* () {
    // 0.95 − 0.55 − 0.005 × 72h = 0.04
    expect((yield* launches({ sevenDay: 55 })).launch).toBe(true);
  }),
);

effect("a reading without a usable window fails loudly", () =>
  Effect.gen(function* () {
    const failed = yield* Effect.flip(reading({ sevenDayResetsAt: "whenever" }));
    expect(failed.message).toMatch(/seven_day/);
  }),
);

effect("a five-hour window not running yet, as when nothing was used in it, launches", () =>
  Effect.gen(function* () {
    const idle = yield* fixture("usage-five-hour-idle.json", UsageResponse).pipe(
      Effect.flatMap((response) => parseUsageReading(response, now)),
    );

    expect(idle.fiveHour.used).toBe(0);
    expect(decideLaunch(idle, config, now).launch).toBe(true);
  }),
);

effect(
  "a weekly window not running yet resets a week from now, so the human allowance covers the whole week",
  () =>
    Effect.gen(function* () {
      const unused = yield* fixture("usage-unused.json", UsageResponse).pipe(
        Effect.flatMap((response) => parseUsageReading(response, now)),
      );

      expect(DateTime.formatIso(unused.sevenDay.resetsAt)).toBe("2026-10-22T20:00:00.000Z");
      // 0.95 − 0 − 0.005 × 168h = 0.11
      expect(decideLaunch(unused, config, now).reason).toMatch(/headroom 0\.110/);
    }),
);

test("a token past its expiry is expired; one without an expiry is trusted", () => {
  const nowMs = DateTime.toEpochMillis(now);
  expect(isExpired({ accessToken: "x", expiresAt: nowMs - 1 }, now)).toBe(true);
  expect(isExpired({ accessToken: "x", expiresAt: nowMs + 60_000 }, now)).toBe(false);
  expect(isExpired({ accessToken: "x" }, now)).toBe(false);
});

const execCalls: Array<string> = [];
let refreshStarted = false;

// The keychain's token turns fresh once a tmux session has started.
const effectRefreshing = effectAtHomeWith(
  execTestLayer((command, args) => {
    execCalls.push([command, ...args.slice(0, 2)].join(" "));

    if (command === "tmux" && args[0] === "new-session") {
      refreshStarted = true;
    }

    let expiresAt = 1;

    if (refreshStarted) {
      expiresAt = 4102444800000;
    }

    if (command === "security") {
      return Option.some({
        exitCode: 0,
        stdout: printJson({ claudeAiOauth: { accessToken: "token", expiresAt } }),
        stderr: "",
      });
    }

    return Option.some({ exitCode: 0, stdout: "", stderr: "" });
  }),
  "darwin",
);

effectRefreshing(
  "under a launcher, an expired token refreshes in a short interactive session, never claude -p",
  () =>
    Effect.gen(function* () {
      const account = {
        name: "personal",
        configDir: Option.some("/Users/dev/.claude-personal"),
        expectedEmail: Option.none<string>(),
        oauthTokenEnv: Option.none<string>(),
        usageGate: "usage" as const,
      };

      yield* refreshByRunningClaude(account, {
        launcher: { ...HEADLESS, name: "tmux", from: "machine config" },
        cwd: "/code/demo",
      });
      expect(execCalls).toContain("tmux new-session -d");
      expect(execCalls).toContain("tmux kill-session -t");
      expect(execCalls.filter((call) => call.startsWith("claude"))).toEqual([]);
    }),
);

// On Linux nothing runs `security`; the login is a file in the config directory.
const effectOnLinux = effectAtHomeWith(
  execTestLayer((command) => {
    if (command === "security") {
      return Option.some({ exitCode: 44, stdout: "", stderr: "security: command not found" });
    }

    return Option.none();
  }),
  "linux",
);

const writeCredentials = (dir: string, contents: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(`${dir}/.credentials.json`, contents);
  });

effectOnLinux("on Linux, the default account reads ~/.claude/.credentials.json", () =>
  Effect.gen(function* () {
    const home = yield* Home;
    yield* writeCredentials(
      `${home.user}/.claude`,
      printJson({ claudeAiOauth: { accessToken: "linux-token", expiresAt: 4102444800000 } }),
    );

    const account = {
      name: "work",
      configDir: Option.none<string>(),
      expectedEmail: Option.none<string>(),
      oauthTokenEnv: Option.none<string>(),
      usageGate: "usage" as const,
    };

    expect((yield* readStoredOAuth(account)).accessToken).toBe("linux-token");
  }),
);

effectOnLinux(
  "on Linux, an account with its own config directory reads the credentials file there",
  () =>
    Effect.gen(function* () {
      const home = yield* Home;
      const configDir = `${home.user}/.claude-personal`;
      yield* writeCredentials(
        configDir,
        printJson({ claudeAiOauth: { accessToken: "personal-token" } }),
      );

      const account = {
        name: "personal",
        configDir: Option.some(configDir),
        expectedEmail: Option.none<string>(),
        oauthTokenEnv: Option.none<string>(),
        usageGate: "usage" as const,
      };

      expect((yield* readStoredOAuth(account)).accessToken).toBe("personal-token");
    }),
);

effectOnLinux("on Linux, a missing credentials file says to log in", () =>
  Effect.gen(function* () {
    const account = {
      name: "work",
      configDir: Option.none<string>(),
      expectedEmail: Option.none<string>(),
      oauthTokenEnv: Option.none<string>(),
      usageGate: "usage" as const,
    };

    const failed = yield* Effect.flip(readStoredOAuth(account));
    expect(failed.message).toMatch(/\.credentials\.json; run claude auth login/);
  }),
);

effectOnLinux("on Linux, a credentials file without an OAuth login fails loudly", () =>
  Effect.gen(function* () {
    const home = yield* Home;
    yield* writeCredentials(`${home.user}/.claude`, printJson({}));

    const account = {
      name: "work",
      configDir: Option.none<string>(),
      expectedEmail: Option.none<string>(),
      oauthTokenEnv: Option.none<string>(),
      usageGate: "usage" as const,
    };

    const failed = yield* Effect.flip(readStoredOAuth(account));
    expect(failed.message).toMatch(/No claudeAiOauth.accessToken in .*\.credentials\.json/);
  }),
);

// A runner with a token and no login of its own: nothing answers `security`, and `claude auth status` answers with authStatus.
let authStatus = printJson({ loggedIn: true, authMethod: "oauth_token" });

// An HTTP client is there for the gate's types; a test that reaches the usage endpoint fails.
const effectWithToken = effectAtHomeWith(
  Layer.mergeAll(
    FetchHttpClient.layer,
    HostEnvironment.fixed({ PATH: "/usr/bin", CI_CLAUDE_TOKEN: "ci-token" }, "linux"),
    execTestLayer((command, args) => {
      if (command === "claude" && args[0] === "auth") {
        return Option.some({ exitCode: 0, stdout: authStatus, stderr: "" });
      }

      return Option.none();
    }),
  ),
  "linux",
);

const tokenAccount = (variable: string, expectedEmail = Option.none<string>()) => ({
  name: "ci",
  configDir: Option.none<string>(),
  expectedEmail,
  oauthTokenEnv: Option.some(variable),
  usageGate: "usage" as const,
});

effectWithToken(
  "an account with oauthTokenEnv reads its token from that variable, with no expiry to refresh",
  () =>
    Effect.gen(function* () {
      const oauth = yield* readStoredOAuth(tokenAccount("CI_CLAUDE_TOKEN"));
      expect(oauth.accessToken).toBe("ci-token");
      expect(isExpired(oauth, now)).toBe(false);
    }),
);

effectWithToken(
  "a token variable that is not set says how to make one, rather than falling back to a login",
  () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(readStoredOAuth(tokenAccount("MISSING_TOKEN")));
      expect(failed.message).toMatch(
        /MISSING_TOKEN, which is not set; claude setup-token makes one/,
      );
    }),
);

effectWithToken(
  "a token account passes the check on Claude saying it is logged in, with no email to show",
  () =>
    Effect.gen(function* () {
      authStatus = printJson({ loggedIn: true, authMethod: "oauth_token" });
      expect(yield* checkAccount(tokenAccount("CI_CLAUDE_TOKEN"))).toBe(
        "a token from CI_CLAUDE_TOKEN",
      );
    }),
);

effectWithToken("a token Claude does not accept fails the check", () =>
  Effect.gen(function* () {
    authStatus = printJson({ loggedIn: false, authMethod: "none" });
    const failed = yield* Effect.flip(checkAccount(tokenAccount("CI_CLAUDE_TOKEN")));
    expect(failed.message).toMatch(/does not accept the ci account's token from CI_CLAUDE_TOKEN/);
  }),
);

effectWithToken("an expectedEmail the token cannot show fails closed", () =>
  Effect.gen(function* () {
    authStatus = printJson({ loggedIn: true, authMethod: "oauth_token" });

    const failed = yield* Effect.flip(
      checkAccount(tokenAccount("CI_CLAUDE_TOKEN", Option.some("dev@example.com"))),
    );

    expect(failed.message).toMatch(/shows no email, not dev@example.com/);
  }),
);

effectWithToken(
  "under the headless launcher a token account's gate fails with what to change, since claude -p reports no usage",
  () =>
    Effect.gen(function* () {
      const gate = runUsageGate(tokenAccount("CI_CLAUDE_TOKEN"), config, {
        launcher: { ...HEADLESS, name: "headless", from: "machine config" },
        cwd: "/code/demo",
      });

      const failed = yield* Effect.flip(gate);
      expect(failed.message).toMatch(
        /only an interactive session reports, and the headless launcher runs claude -p; choose a launcher such as tmux, or add usageGate: none/,
      );
    }),
);

const hoursFromNow = (hours: number) =>
  Math.round(DateTime.toEpochMillis(DateTime.add(DateTime.nowUnsafe(), { hours })) / 1000);

// What Claude Code gives a statusline command once the session has heard from the API.
const statusline = (fiveHour: number, sevenDay: number) =>
  printJson({
    model: { id: "claude-haiku-5-5" },
    rate_limits: {
      five_hour: { used_percentage: fiveHour, resets_at: hoursFromNow(3) },
      seven_day: { used_percentage: sevenDay, resets_at: hoursFromNow(48) },
    },
  });

test("a statusline reading counts a point more than it shows, and resets when it says, in the endpoint's shape", () => {
  const read = statuslineUsage(
    printJson({
      rate_limits: {
        five_hour: { used_percentage: 1, resets_at: 1796408400 },
        seven_day: { used_percentage: 100, resets_at: 1796482800 },
      },
    }),
  );

  expect(read).toEqual(
    Option.some({
      five_hour: { utilization: 2, resets_at: "2026-12-04T18:20:00.000Z" },
      seven_day: { utilization: 100, resets_at: "2026-12-05T15:00:00.000Z" },
    }),
  );
});

test("a statusline input before the session's first request, or missing a window, is no reading", () => {
  expect(statuslineUsage(printJson({ model: { id: "claude-haiku-5-5" } }))).toEqual(Option.none());
  expect(statuslineUsage('{"rate_limits":null}')).toEqual(Option.none());

  expect(
    statuslineUsage(
      printJson({ rate_limits: { five_hour: { used_percentage: 3, resets_at: 1796408400 } } }),
    ),
  ).toEqual(Option.none());

  expect(statuslineUsage("not json")).toEqual(Option.none());
});

// Real commands, for the statusline's own.
const effectRunning = effectAtHomeWith(Exec.layer);

effectRunning("the statusline command keeps what the session gives it, whole, in the file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "statusline 'quoted' " });
    const file = `${dir}/statusline.json`;

    // Once: its reset times are taken from the clock.
    const given = statusline(5, 40);

    yield* execOk("/bin/sh", ["-c", statuslineSettings(file).statusLine.command], {
      stdin: given,
    });

    expect(yield* fs.readFileString(file)).toBe(given);
    expect(yield* fs.exists(`${file}.partial`)).toBe(false);
  }),
);

const entry = (at: DateTime.Utc, resetsAt: DateTime.Utc) => ({
  at: DateTime.formatIso(at),
  five_hour: { utilization: 2, resets_at: DateTime.formatIso(resetsAt) },
  seven_day: { utilization: 41, resets_at: "2099-01-01T00:00:00Z" },
  launch: true,
  reason: "room",
});

test("a reading stands for 10 minutes, until a window resets", () => {
  const at = DateTime.makeUnsafe("2026-12-04T13:00:00Z");
  const later = (minutes: number) => DateTime.add(at, { minutes });
  const resetsSoon = DateTime.makeUnsafe("2026-12-04T13:05:00Z");
  const resetsLater = DateTime.makeUnsafe("2026-12-04T18:00:00Z");

  expect(readingStands(entry(at, resetsLater), later(9))).toBe(true);
  expect(readingStands(entry(at, resetsLater), later(10))).toBe(false);
  expect(readingStands(entry(at, resetsSoon), later(4))).toBe(true);
  expect(readingStands(entry(at, resetsSoon), later(5))).toBe(false);
  // A reading from the future (a clock moved back) doesn't stand.
  expect(readingStands(entry(at, resetsLater), later(-1))).toBe(false);
});

// The probe's tmux session: what each call was.
const probeCalls: Array<string> = [];

const effectProbing = effectAtHomeWith(
  Layer.mergeAll(
    FetchHttpClient.layer,
    HostEnvironment.fixed({ PATH: "/usr/bin", CI_CLAUDE_TOKEN: "ci-token" }, "linux"),
    execTestLayer((command, args) => {
      probeCalls.push([command, ...args.slice(0, 2)].join(" "));

      return Option.some({ exitCode: 0, stdout: "", stderr: "" });
    }),
  ),
  "linux",
);

// As Claude Code runs the statusline command once its session has an answer:
// once the probe's session is launched, what it reports is in the file.
const reportsOnceLaunched = (report: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = `${homePaths((yield* Home).root).sessions}/usage-ci`;

    yield* fs
      .exists(`${dir}/spec.json`)
      .pipe(
        Effect.repeat({ schedule: Schedule.spaced("20 millis"), until: (launched) => launched }),
      );
    yield* fs.writeFileString(`${dir}/statusline.json`, report);
  }).pipe(Effect.forkScoped);

const underTmux = {
  launcher: { ...HEADLESS, name: "tmux", from: "machine config" as const },
  cwd: "/code/demo",
};

const logged = (account: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* Home;

    const text = yield* fs
      .readFileString(`${home.root}/usage-${account}.jsonl`)
      .pipe(Effect.orElseSucceed(() => ""));

    return text
      .trim()
      .split("\n")
      .filter((line) => line.length > 0);
  });

effectProbing(
  "a token account reads its usage from a short session's statusline, launches under the threshold and logs the reading",
  () =>
    Effect.gen(function* () {
      probeCalls.length = 0;
      yield* reportsOnceLaunched(statusline(10, 20));

      const decision = yield* runUsageGate(tokenAccount("CI_CLAUDE_TOKEN"), config, underTmux);

      expect(decision.launch).toBe(true);
      expect(probeCalls).toContain("tmux new-session -d");
      expect(probeCalls).toContain("tmux kill-session -t");
      expect(probeCalls.filter((call) => call.startsWith("claude"))).toEqual([]);

      const lines = yield* logged("ci");
      expect(lines).toHaveLength(1);
      expect(
        Option.flatMap(Arr.head(lines), readUsageLogLine).pipe(Option.getOrThrow),
      ).toMatchObject({
        five_hour: { utilization: 11 },
        seven_day: { utilization: 21 },
        launch: true,
      });
    }),
);

effectProbing("a token account holds back over the five-hour ceiling", () =>
  Effect.gen(function* () {
    yield* reportsOnceLaunched(statusline(45, 20));

    const decision = yield* runUsageGate(tokenAccount("CI_CLAUDE_TOKEN"), config, underTmux);

    expect(decision.launch).toBe(false);
  }),
);

effectProbing(
  "a standing reading is decided on again without a session, and one whose window has reset is read anew",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* Home;
      const log = `${home.root}/usage-ci.jsonl`;
      const current = yield* DateTime.now;
      const minutesAgo = (minutes: number) => DateTime.subtract(current, { minutes });
      const inHours = (hours: number) => DateTime.add(current, { hours });
      probeCalls.length = 0;
      yield* reportsOnceLaunched(statusline(10, 20));

      yield* fs.writeFileString(log, `${printJson(entry(minutesAgo(2), inHours(3)))}\n`);
      yield* runUsageGate(tokenAccount("CI_CLAUDE_TOKEN"), config, underTmux);
      expect(probeCalls).toEqual([]);
      expect(yield* logged("ci")).toHaveLength(1);

      yield* fs.writeFileString(log, `${printJson(entry(minutesAgo(2), minutesAgo(1)))}\n`);
      yield* runUsageGate(tokenAccount("CI_CLAUDE_TOKEN"), config, underTmux);
      expect(probeCalls).toContain("tmux new-session -d");
      expect(yield* logged("ci")).toHaveLength(2);
    }),
);

effectProbing("token gates that start together share one session's reading", () =>
  Effect.gen(function* () {
    probeCalls.length = 0;
    yield* reportsOnceLaunched(statusline(10, 20));

    const decisions = yield* Effect.forEach(
      [1, 2, 3],
      () => runUsageGate(tokenAccount("CI_CLAUDE_TOKEN"), config, underTmux),
      { concurrency: 3 },
    );

    expect(decisions.map((decision) => decision.launch)).toEqual([true, true, true]);
    expect(probeCalls.filter((call) => call === "tmux new-session -d")).toHaveLength(1);
    expect(yield* logged("ci")).toHaveLength(1);
  }),
);

const repoSettings = (account: RepoSettings["account"]): RepoSettings => ({
  name: "demo",
  slug: "dataquail/demo",
  personas: [],
  path: "/code/demo",
  baseBranch: "main",
  account,
  agent: "claude",
  agentAccounts: {},
  launcher: { ...HEADLESS, name: "headless", from: "machine config" },
  flowAgents: {},
  labels: DEFAULT_LABELS,
  install: Option.none(),
  localGate: [],
  humanOnly: [],
  humanOnlyPaths: [],
  notes: [],
  board: Option.none(),
  reviewTrigger: Option.none(),
  limits: DEFAULT_LIMITS,
  env: {},
  configDir: "/code/demo/.chernabog",
});

// The repo's Usage service, as a run sees it. Nothing fakes the usage endpoint, so a reading would fail.
const usageOf = (account: RepoSettings["account"]) =>
  UsageService.use((usage) => Effect.all({ decision: usage.gate, who: usage.checkAccount })).pipe(
    Effect.provide(UsageLive(repoSettings(account), config)),
  );

effectWithToken(
  "usageGate none launches without reading usage, and the account is still checked",
  () =>
    Effect.gen(function* () {
      authStatus = printJson({ loggedIn: true, authMethod: "oauth_token" });

      const { decision, who } = yield* usageOf({
        ...tokenAccount("CI_CLAUDE_TOKEN"),
        usageGate: "none",
      });

      expect(decision).toEqual({
        launch: true,
        reason: "the ci account runs without a usage gate (usageGate: none)",
      });
      expect(who).toBe("a token from CI_CLAUDE_TOKEN");

      const unset = yield* Effect.flip(
        usageOf({ ...tokenAccount("MISSING_TOKEN"), usageGate: "none" }),
      );

      expect(unset.message).toMatch(/MISSING_TOKEN, which is not set/);
    }),
);
