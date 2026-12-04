// Decides whether a Claude subscription has room for one more autonomous task
// this week. Each account (work `claude`, personal `pclaude`) has its own quota.

import { createHash } from "node:crypto";

import { type Account, printJson, type ResolvedLauncher, UsageError } from "@chernabog/core";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  CLAUDE_OAUTH_TOKEN,
  claudeHomeOf,
  claudeTokenOf,
  claudeTokenVariables,
} from "../../../../platform/agent-accounts.ts";
import {
  type Environment,
  HostEnvironment,
  withVariables,
} from "../../../../platform/environment.ts";
import { execOk } from "../../../../platform/exec.ts";
import { Home, homePaths } from "../../../../platform/home.ts";
import { selfCommand } from "../../../../platform/self.ts";
import {
  decideLaunch,
  type GateConfig,
  type LaunchDecision,
  type UsageReading,
} from "../../domain/usage/usage.value-object.ts";
import { API_KEYS } from "./agents/adapter.ts";
import { type Launcher, launcherFor } from "./launchers.ts";
import { shellQuote } from "./launchers/launcher.ts";
import { LaunchSpecJson } from "./launchers/shim.ts";

export { decideLaunch, type GateConfig, type LaunchDecision, type UsageReading };

export { UsageError };

// Claude Code keeps each CLAUDE_CONFIG_DIR's login in its own keychain item,
// named after a hash of the directory, so the work and personal logins never mix.
export const keychainServiceFor = (configDir: Option.Option<string>) =>
  Option.match(configDir, {
    onNone: () => "Claude Code-credentials",
    onSome: (dir) =>
      `Claude Code-credentials-${createHash("sha256").update(dir).digest("hex").slice(0, 8)}`,
  });

// The environment `claude` runs with for an account: its config directory, or
// none for the default one, and a token only when the account has its own, so
// a token left in the shell never logs in another account.
export const accountEnv = (account: Account, base: Environment) => {
  const withoutToken = withVariables(base, {}, [CLAUDE_OAUTH_TOKEN]);

  const env = Option.match(account.configDir, {
    onNone: () => withVariables(withoutToken, {}, ["CLAUDE_CONFIG_DIR"]),
    onSome: (dir) => withVariables(withoutToken, { CLAUDE_CONFIG_DIR: dir }, []),
  });

  return { ...env, ...claudeTokenVariables(account, base) };
};

// One window of the usage endpoint's answer, as it arrives: utilization in
// percent. No reset time means no window is running: nothing used since the
// last one ended.
const UsageWindowWire = Schema.Struct({
  utilization: Schema.Finite,
  resets_at: Schema.NullOr(Schema.String),
});

export const UsageResponse = Schema.Struct({
  five_hour: UsageWindowWire,
  seven_day: UsageWindowWire,
});

export type UsageResponse = typeof UsageResponse.Type;

// A window that is not running yet starts with the next use, so it resets a whole window from now.
const toWindow = (
  wire: typeof UsageWindowWire.Type,
  name: string,
  length: Partial<DateTime.DateTime.PartsForMath>,
  now: DateTime.Utc,
) =>
  Option.match(Option.fromNullishOr(wire.resets_at), {
    onNone: () =>
      Effect.succeed({ used: wire.utilization / 100, resetsAt: DateTime.add(now, length) }),
    onSome: (resetsAt) =>
      Option.match(DateTime.make(resetsAt), {
        onNone: () =>
          Effect.fail(
            new UsageError({ message: `Usage reading has no usable ${name} window: ${resetsAt}` }),
          ),
        onSome: (parsed) =>
          Effect.succeed({ used: wire.utilization / 100, resetsAt: DateTime.toUtc(parsed) }),
      }),
  });

export const parseUsageReading = (response: UsageResponse, now: DateTime.Utc) =>
  Effect.all({
    fiveHour: toWindow(response.five_hour, "five_hour", { hours: 5 }, now),
    sevenDay: toWindow(response.seven_day, "seven_day", { days: 7 }, now),
  });

const StoredOAuth = Schema.Struct({
  accessToken: Schema.String,
  expiresAt: Schema.optionalKey(Schema.Finite),
});

export type StoredOAuth = typeof StoredOAuth.Type;

// What Claude Code stores for a login, in the keychain item or the credentials file.
const StoredCredentials = Schema.fromJsonString(Schema.Struct({ claudeAiOauth: StoredOAuth }));

export const isExpired = (oauth: StoredOAuth, now: DateTime.Utc) =>
  Option.exists(
    Option.fromUndefinedOr(oauth.expiresAt),
    (expiresAt) => expiresAt < DateTime.toEpochMillis(now),
  );

const usageError = (error: { readonly message: string }) =>
  new UsageError({ message: error.message });

const tokenUnset = (name: string, variable: string) =>
  new UsageError({
    message: `the ${name} account takes its token from ${variable}, which is not set; claude setup-token makes one`,
  });

const decodeStored = (stored: string, where: string) =>
  Schema.decodeEffect(StoredCredentials)(stored.trim()).pipe(
    Effect.map((item) => item.claudeAiOauth),
    Effect.mapError(() => new UsageError({ message: `No claudeAiOauth.accessToken in ${where}` })),
  );

// An account with its own token reads only its variable: a token from
// `claude setup-token`, which carries no expiry and never refreshes. Otherwise
// the login is in the keychain on macOS, and elsewhere in .credentials.json in
// the config directory.
export const readStoredOAuth = (account: Account) =>
  Effect.gen(function* () {
    const host = yield* HostEnvironment;

    if (Option.isSome(account.oauthTokenEnv)) {
      const variable = account.oauthTokenEnv.value;

      const token = yield* Effect.fromOption(claudeTokenOf(account, host.variables)).pipe(
        Effect.mapError(() => tokenUnset(account.name, variable)),
      );

      return { accessToken: token } satisfies StoredOAuth;
    }

    if (host.platform === "darwin") {
      const service = keychainServiceFor(account.configDir);

      return yield* decodeStored(
        yield* execOk("security", ["find-generic-password", "-s", service, "-w"]),
        `keychain item "${service}"`,
      );
    }

    const file = `${claudeHomeOf(account, (yield* Home).user)}/.credentials.json`;

    const stored = yield* (yield* FileSystem.FileSystem)
      .readFileString(file)
      .pipe(
        Effect.mapError(
          () => new UsageError({ message: `No Claude login in ${file}; run claude auth login` }),
        ),
      );

    return yield* decodeStored(stored, file);
  });

// How the token gets refreshed: under the repo's launcher, in its checkout,
// where Claude already trusts the folder.
export type TokenRefresh = { readonly launcher: ResolvedLauncher; readonly cwd: string };

const REFRESH_PROMPT = "Reply with OK.";

const tokenRefreshed = (account: Account) =>
  Effect.gen(function* () {
    const oauth = yield* readStoredOAuth(account);

    return !isExpired(oauth, yield* DateTime.now);
  }).pipe(Effect.orElseSucceed(() => false));

// The directory in the home's sessions/ a short session keeps its files in.
const shortSessionDir = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = `${homePaths((yield* Home).root).sessions}/${name}`;
    yield* fs.makeDirectory(dir, { recursive: true });

    return dir;
  });

// The one-line prompt as an ordinary session under the launcher, its files in
// the short session's directory, with any further arguments for claude, closed
// once done says so or after two minutes.
const shortSession = <R>(options: {
  readonly name: string;
  readonly account: Account;
  readonly launcher: Launcher;
  readonly cwd: string;
  readonly args: ReadonlyArray<string>;
  readonly done: Effect.Effect<boolean, never, R>;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const host = yield* HostEnvironment;
    const { account, cwd, launcher } = options;
    const dir = yield* shortSessionDir(options.name);
    yield* fs.writeFileString(`${dir}/prompt.md`, REFRESH_PROMPT);
    const env = withVariables(accountEnv(account, host.variables), {}, API_KEYS);

    const spec = yield* Schema.encodeEffect(LaunchSpecJson)({
      command: "claude",
      args: ["--model", "haiku", "--permission-mode", "auto", ...options.args],
      cwd,
      env,
      promptFile: `${dir}/prompt.md`,
    });

    yield* fs.writeFileString(`${dir}/spec.json`, spec);

    const handle = yield* launcher.start({
      title: `chernabog-${options.name}`,
      cwd,
      command: [...selfCommand(), "__launch", `${dir}/spec.json`],
      log: (line) => Effect.logInfo(line),
    });

    yield* options.done.pipe(
      Effect.repeat({ schedule: Schedule.spaced("2 seconds"), until: (done) => done }),
      Effect.timeout("2 minutes"),
      Effect.ignore,
      Effect.ensuring(Effect.ignore(launcher.close(handle))),
    );
  });

// The same one-line prompt as an ordinary session, closed once the token is fresh.
const refreshInteractively = (account: Account, launcher: Launcher, cwd: string) =>
  shortSession({
    name: `refresh-${account.name}`,
    account,
    launcher,
    cwd,
    args: [],
    done: tokenRefreshed(account),
  }).pipe(
    Effect.mapError(
      (error) =>
        new UsageError({
          message: `refreshing the ${account.name} token in ${launcher.name}: ${error.message}`,
        }),
    ),
  );

// The stored token only refreshes when claude itself runs. A one-line prompt on
// the cheapest model is the smallest thing that makes it do so: headless as
// `claude -p`, else as a short session under the repo's launcher.
export const refreshByRunningClaude = (account: Account, refresh: TokenRefresh) =>
  Option.match(launcherFor(refresh.launcher), {
    onSome: (launcher) => refreshInteractively(account, launcher, refresh.cwd),
    onNone: () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* Home;
        const host = yield* HostEnvironment;
        yield* fs.makeDirectory(home.root, { recursive: true });
        yield* execOk("claude", ["-p", REFRESH_PROMPT, "--model", "haiku"], {
          cwd: home.root,
          env: accountEnv(account, host.variables),
          timeout: "2 minutes",
        });
      }).pipe(Effect.mapError(usageError)),
  });

const freshAccessToken = (account: Account, refresh: TokenRefresh) =>
  Effect.gen(function* () {
    const oauth = yield* readStoredOAuth(account);

    if (!isExpired(oauth, yield* DateTime.now)) {
      return oauth.accessToken;
    }

    yield* refreshByRunningClaude(account, refresh);
    const refreshed = yield* readStoredOAuth(account);

    if (isExpired(refreshed, yield* DateTime.now)) {
      return yield* new UsageError({
        message: `The ${account.name} account's OAuth token is expired and did not refresh; open a session with it once`,
      });
    }

    return refreshed.accessToken;
  });

const fetchUsage = (accessToken: string) =>
  Effect.gen(function* () {
    // CHERNABOG_USAGE_URL points at a test server.
    const url = yield* Config.String("CHERNABOG_USAGE_URL").pipe(
      Config.withDefault("https://api.anthropic.com/api/oauth/usage"),
    );

    const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);

    const request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.bearerToken(accessToken),
      HttpClientRequest.setHeader("anthropic-beta", "oauth-2025-04-20"),
    );

    return yield* client
      .execute(request)
      .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(UsageResponse)));
  }).pipe(
    Effect.mapError((error) => new UsageError({ message: `Usage endpoint: ${error.message}` })),
  );

const UsageLogEntry = Schema.fromJsonString(
  Schema.Struct({
    at: Schema.String,
    five_hour: UsageWindowWire,
    seven_day: UsageWindowWire,
    launch: Schema.Boolean,
    reason: Schema.String,
  }),
);

export type UsageLogEntry = typeof UsageLogEntry.Type;

// Each reading and what the gate made of it, one line per check; the TUI shows the latest.
export const logUsage = (account: Account, response: UsageResponse, decision: LaunchDecision) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* Home;
    const at = DateTime.formatIso(yield* DateTime.now);
    const line = yield* Schema.encodeEffect(UsageLogEntry)({ at, ...response, ...decision });
    yield* fs.makeDirectory(home.root, { recursive: true });
    yield* fs.writeFileString(homePaths(home.root).usageLog(account.name), `${line}\n`, {
      flag: "a",
    });
  });

export const readUsageLogLine = (line: string) => Schema.decodeOption(UsageLogEntry)(line);

// What an account with usageGate none launches on.
export const ungated = (account: Account): LaunchDecision => ({
  launch: true,
  reason: `the ${account.name} account runs without a usage gate (usageGate: none)`,
});

// A window as Claude Code gives it to a statusline command: the share used, in
// whole percent, and when it resets, in epoch seconds.
const StatuslineWindow = Schema.Struct({
  used_percentage: Schema.Finite,
  resets_at: Schema.Finite,
});

// What a statusline command is given on stdin, as far as the gate reads it.
// Claude Code fills rate_limits from the anthropic-ratelimit-unified-* headers
// of the session's own responses, which a setup-token token gets as any login
// does, so it is absent until the session's first request (#788).
const StatuslineInput = Schema.fromJsonString(
  Schema.Struct({
    rate_limits: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          five_hour: Schema.optionalKey(Schema.NullOr(StatuslineWindow)),
          seven_day: Schema.optionalKey(Schema.NullOr(StatuslineWindow)),
        }),
      ),
    ),
  }),
);

// The usage endpoint rounds a window's use up (40.3 % is 41) and the statusline
// doesn't (it showed 40), so a statusline reading counts one point more, never
// less cautious than the endpoint.
const statuslineWindow = (reported: typeof StatuslineWindow.Type): typeof UsageWindowWire.Type => ({
  utilization: Math.min(100, reported.used_percentage + 1),
  resets_at: DateTime.formatIso(DateTime.makeUnsafe(reported.resets_at * 1000)),
});

// A statusline command's input as a usage reading, in the endpoint's shape;
// none until the session has heard both windows from the API. Its own request
// starts any window that wasn't running, so a reading with one missing isn't
// taken as nothing used.
export const statuslineUsage = (text: string): Option.Option<UsageResponse> =>
  Schema.decodeOption(StatuslineInput)(text).pipe(
    Option.flatMap((input) => Option.fromNullishOr(input.rate_limits)),
    Option.flatMap((limits) =>
      Option.all({
        five_hour: Option.map(Option.fromNullishOr(limits.five_hour), statuslineWindow),
        seven_day: Option.map(Option.fromNullishOr(limits.seven_day), statuslineWindow),
      }),
    ),
  );

// The statusline setting that keeps what the session reports in file, replaced
// whole so a reader never sees half of it.
export const statuslineSettings = (file: string) => {
  const partial = `${file}.partial`;

  return {
    statusLine: {
      type: "command",
      command: `cat > ${shellQuote(partial)} && mv ${shellQuote(partial)} ${shellQuote(file)}`,
    },
  };
};

const noInteractiveSession = (account: Account, launcher: string) =>
  new UsageError({
    message: `the ${account.name} account logs in with a token, whose usage only an interactive session reports, and the ${launcher} launcher runs claude -p; choose a launcher such as tmux, or add usageGate: none to the account`,
  });

// A token account's usage, from the one-line prompt run as a short session
// under the repo's launcher, its statusline keeping what the session reports.
// A token can't read the usage endpoint (#788), and `claude -p` runs no
// statusline, so the headless launcher can't read it either.
export const probeUsage = (account: Account, refresh: TokenRefresh) =>
  Effect.gen(function* () {
    const launcher = yield* Effect.fromOption(launcherFor(refresh.launcher)).pipe(
      Effect.mapError(() => noInteractiveSession(account, refresh.launcher.name)),
    );

    const fs = yield* FileSystem.FileSystem;
    const name = `usage-${account.name}`;
    const dir = yield* shortSessionDir(name);
    const reported = `${dir}/statusline.json`;
    yield* fs.remove(reported, { force: true });
    yield* fs.writeFileString(`${dir}/settings.json`, printJson(statuslineSettings(reported)));

    const reading = fs.readFileString(reported).pipe(
      Effect.option,
      Effect.map((text) => Option.flatMap(text, statuslineUsage)),
    );

    yield* shortSession({
      name,
      account,
      launcher,
      cwd: refresh.cwd,
      args: ["--settings", `${dir}/settings.json`],
      done: Effect.map(reading, Option.isSome),
    }).pipe(
      Effect.mapError(
        (error) =>
          new UsageError({
            message: `reading the ${account.name} account's usage in ${launcher.name}: ${error.message}`,
          }),
      ),
    );

    return yield* reading.pipe(
      Effect.flatMap(Effect.fromOption),
      Effect.mapError(
        () =>
          new UsageError({
            message: `the ${account.name} account's session in ${launcher.name} reported no usage within 2 minutes`,
          }),
      ),
    );
  });

// How long a token account's reading is decided on again before another probe.
export const READING_KEPT = Duration.minutes(10);

// Whether a logged reading still stands: taken under READING_KEPT ago, and no
// window has reset since, which would leave its use counted twice.
export const readingStands = (entry: UsageLogEntry, now: DateTime.Utc) => {
  const recent = Option.exists(
    DateTime.make(entry.at),
    (taken) =>
      DateTime.isLessThanOrEqualTo(taken, now) &&
      Duration.isLessThan(DateTime.distance(taken, now), READING_KEPT),
  );

  const resetSince = [entry.five_hour, entry.seven_day].some((window) =>
    Option.exists(
      Option.flatMap(Option.fromNullishOr(window.resets_at), (at) => DateTime.make(at)),
      (resetsAt) => DateTime.isLessThanOrEqualTo(resetsAt, now),
    ),
  );

  return recent && !resetSince;
};

// The account's last logged reading, while it stands.
const standingReading = (account: Account, now: DateTime.Utc) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* Home;

    const log = yield* fs
      .readFileString(homePaths(home.root).usageLog(account.name))
      .pipe(Effect.option);

    return Option.flatMap(log, (text) =>
      Arr.last(text.trim().split("\n")).pipe(
        Option.flatMap(readUsageLogLine),
        Option.filter((entry) => readingStands(entry, now)),
      ),
    );
  });

const decideAndLog = (account: Account, response: UsageResponse, gate: GateConfig) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const decision = decideLaunch(yield* parseUsageReading(response, now), gate, now);
    yield* logUsage(account, response, decision);

    return decision;
  });

// One token account's gate at a time in this process, as flows tick together:
// its probe has one session name, and a gate that waited decides on the
// reading the one before it took.
const tokenGates = new Map<string, Semaphore.Semaphore>();

const oneTokenGateAtATime = (account: Account) => {
  const held = tokenGates.get(account.name) ?? Semaphore.makeUnsafe(1);
  tokenGates.set(account.name, held);

  return Semaphore.withPermit(held);
};

// A token account decides on its last reading while it stands, not logging it
// again so that it ages, and otherwise probes.
const tokenGate = (account: Account, gate: GateConfig, refresh: TokenRefresh) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const standing = yield* standingReading(account, now);

    if (Option.isSome(standing)) {
      return decideLaunch(yield* parseUsageReading(standing.value, now), gate, now);
    }

    return yield* decideAndLog(account, yield* probeUsage(account, refresh), gate);
  }).pipe(oneTokenGateAtATime(account));

export const runUsageGate = (account: Account, gate: GateConfig, refresh: TokenRefresh) =>
  Option.match(account.oauthTokenEnv, {
    onSome: () => tokenGate(account, gate, refresh),
    onNone: () =>
      Effect.gen(function* () {
        const response = yield* fetchUsage(yield* freshAccessToken(account, refresh));

        return yield* decideAndLog(account, response, gate);
      }),
  }).pipe(Effect.mapError(usageError));

const AuthStatus = Schema.fromJsonString(
  Schema.Struct({
    loggedIn: Schema.optionalKey(Schema.Boolean),
    authMethod: Schema.optionalKey(Schema.String),
    email: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);

const authStatus = (account: Account) =>
  Effect.gen(function* () {
    const host = yield* HostEnvironment;

    const status = yield* execOk("claude", ["auth", "status"], {
      env: accountEnv(account, host.variables),
    });

    return yield* Schema.decodeEffect(AuthStatus)(status.trim()).pipe(
      Effect.mapError(
        (issue) => new UsageError({ message: `claude auth status: ${issue.message}` }),
      ),
    );
  });

export const loggedInEmail = (account: Account) =>
  authStatus(account).pipe(Effect.map((status) => Option.fromNullishOr(status.email)));

// A token login has no email to show. `claude auth status` reports any token
// as logged in without checking it, and the endpoints that could check it need
// a scope a setup-token token lacks, so this only confirms the token is there
// and Claude takes it: a bad one fails when its session starts. An
// expectedEmail it cannot show fails closed.
const checkTokenAccount = (account: Account, variable: string) =>
  Effect.gen(function* () {
    const host = yield* HostEnvironment;

    if (Option.isNone(claudeTokenOf(account, host.variables))) {
      return yield* tokenUnset(account.name, variable);
    }

    const status = yield* authStatus(account);

    if (status.loggedIn !== true) {
      return yield* new UsageError({
        message: `Claude does not accept the ${account.name} account's token from ${variable}`,
      });
    }

    const email = Option.fromNullishOr(status.email);

    if (
      Option.isSome(account.expectedEmail) &&
      !Option.contains(email, account.expectedEmail.value)
    ) {
      const shown = Option.getOrElse(email, () => "no email");

      return yield* new UsageError({
        message: `the ${account.name} account's token shows ${shown}, not ${account.expectedEmail.value}`,
      });
    }

    return Option.getOrElse(email, () => `a token from ${variable}`);
  });

// Fails closed when the account is logged out or logged in as someone unexpected,
// so a personal repo never spends the work quota or the other way round.
export const checkAccount = (account: Account) =>
  Effect.gen(function* () {
    if (Option.isSome(account.oauthTokenEnv)) {
      return yield* checkTokenAccount(account, account.oauthTokenEnv.value);
    }

    const email = yield* loggedInEmail(account);

    if (Option.isNone(email)) {
      return yield* new UsageError({ message: `the ${account.name} account is not logged in` });
    }

    if (Option.isSome(account.expectedEmail) && email.value !== account.expectedEmail.value) {
      return yield* new UsageError({
        message: `the ${account.name} account is logged in as ${email.value}, not ${account.expectedEmail.value}`,
      });
    }

    return email.value;
  }).pipe(Effect.mapError(usageError));
