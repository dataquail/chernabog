// A small npm registry for bun to install recipe packages from, so recipes
// run down the real path (bun add, bun info, .npmrc auth) with no network.
// @chernabog/recipes is packed from packages/recipes/, at 0.1.0 and at 0.2.0,
// which changes the implement recipe; @acme/recipes, a company's own
// package, answers only with its token, at 1.0.0 and at 2.0.0, which is
// written for an SDK the repo doesn't have, and ships a flow and an organism
// (a flow document, which a repo copies and compiles). acme-ci ships molecules alone
// (ADR 25, decision 7): implement.attempt and change.publish, as
// @chernabog/recipes has them, at 2.0.0 and 3.0.0, and, once a test releases
// them, 2.1.0, which changes their bodies alone, and 2.2.0, which breaks
// change.publish's contract within the major. @chernabog/sdk is packed from
// packages/sdk/, as the version released with this binary: each snapshot
// installs it and runs it. @chernabog/core and effect are stubs holding only
// their package.json: the loader always substitutes the binary's own copies,
// so nothing reads what's installed of them.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { type Json, printJson } from "@chernabog/sdk";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import { EFFECT_VERSION } from "../../src/platform/effect-modules.ts";
import { BUNDLED_CORE, RELEASED_SDK } from "../../src/platform/flow-deps.ts";

const RECIPES = fileURLToPath(new URL("../../packages/recipes", import.meta.url));
const SDK = fileURLToPath(new URL("../../packages/sdk", import.meta.url));

export const ACME_TOKEN = "acme-secret";

// A line implement's organism gains in @chernabog/recipes 0.2.0.
export const UPSTREAM_FIX = "# Fixed upstream in 0.2.0.\n";

type Release = {
  readonly manifest: Readonly<Record<string, Json>>;
  readonly files: Readonly<Record<string, string>>;
};

const filesUnder = (root: string, directory: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(join(root, directory)).flatMap((entry) => {
      const path = join(root, directory, entry);

      if (statSync(path).isDirectory()) {
        return Object.entries(filesUnder(root, join(directory, entry)));
      }

      return [[join(directory, entry), readFileSync(path, "utf8")]];
    }),
  );

const PackageJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

const officialRecipes = (version: string, change: (files: Record<string, string>) => void) => {
  const manifest = {
    ...Schema.decodeSync(PackageJson)(readFileSync(join(RECIPES, "package.json"), "utf8")),
    version,
  };

  const files = {
    ...filesUnder(RECIPES, "prompts"),
    ...filesUnder(RECIPES, "molecules"),
    ...filesUnder(RECIPES, "documents"),
  };

  change(files);

  return { manifest, files };
};

// packages/sdk/ as npm would have it, without what only the workspace reads.
const workspaceSdk = (): Release => {
  const { devDependencies: _workspace, ...manifest } = Schema.decodeSync(PackageJson)(
    readFileSync(join(SDK, "package.json"), "utf8"),
  );

  return {
    manifest,
    files: { ...filesUnder(SDK, "src"), "index.ts": readFileSync(join(SDK, "index.ts"), "utf8") },
  };
};

const stub = (name: string, version: string): Release => ({
  manifest: { name, version },
  files: {},
});

export const ACME_DEPLOY = `import { defineFlow, Implement } from "@chernabog/sdk";
import { Effect } from "effect";

export default defineFlow({
  trigger: Implement.triggerFor("deploy"),
  workflow: () => Effect.void,
});
`;

// A company's organism: the implement organism @chernabog/recipes ships,
// under a name and phases of its own, over that package's molecules.
export const ACME_ORGANISM = readFileSync(join(RECIPES, "documents", "implement.yaml"), "utf8")
  .replace("flow: implement", "flow: acme-implement")
  .replaceAll("park: awaiting-", "park: acme-implement-");

const acmeRecipes = (version: string, sdkRange: string): Release => ({
  manifest: {
    name: "@acme/recipes",
    version,
    peerDependencies: { "@chernabog/sdk": sdkRange },
    chernabog: {
      recipes: {
        deploy: {
          description: "Deploys what's labelled deploy",
          flow: "flows/deploy.ts",
          prompts: ["prompts/deploy.md"],
        },
        "acme-implement": {
          description: "Implements, as the company tunes it",
          document: "documents/acme-implement.yaml",
        },
        // A TypeScript recipe, which a repo may import: the last TypeScript
        // implement @chernabog/recipes shipped.
        implement: {
          description: "Implements, as TypeScript",
          flow: "flows/implement.ts",
          prompts: ["prompts/implement.md"],
        },
      },
    },
  },
  files: {
    "flows/implement.ts": readFileSync(
      fileURLToPath(new URL("../copied-recipes/implement.ts", import.meta.url)),
      "utf8",
    ),
    "prompts/implement.md": readFileSync(join(RECIPES, "prompts", "implement.md"), "utf8"),
    "flows/deploy.ts": ACME_DEPLOY,
    "prompts/deploy.md": "Deploy {{repo}}.\n",
    "documents/acme-implement.yaml": ACME_ORGANISM,
  },
});

// A package of molecules alone, as @chernabog/recipes has them, changed.
const acmeCi = (version: string, change: (text: string) => string = (text) => text): Release => ({
  manifest: {
    name: "acme-ci",
    version,
    chernabog: {
      recipes: {},
      molecules: {
        "implement.attempt": {
          description: "Implements the issue and opens the change",
          file: "molecules/implement.attempt.yaml",
        },
        "change.publish": {
          description: "Checks, pushes and opens the change",
          file: "molecules/change.publish.yaml",
        },
        "change.check": {
          description: "Checks and pushes the change",
          file: "molecules/change.check.yaml",
        },
      },
    },
  },
  files: Object.fromEntries(
    Object.entries(filesUnder(RECIPES, "molecules")).map(([path, text]) => [path, change(text)]),
  ),
});

// acme-ci's releases a registry holds back until a test releases them.
const UNRELEASED: ReadonlyArray<string> = ["acme-ci@2.1.0", "acme-ci@2.2.0"];

const PACKAGES = {
  "@chernabog/recipes": {
    "0.1.0": officialRecipes("0.1.0", () => {}),
    "0.2.0": officialRecipes("0.2.0", (files) => {
      files["documents/implement.yaml"] = `${files["documents/implement.yaml"]}${UPSTREAM_FIX}`;
    }),
  },
  "@acme/recipes": {
    "1.0.0": acmeRecipes("1.0.0", `^${RELEASED_SDK}`),
    // Written for an SDK older than the repo's.
    "2.0.0": acmeRecipes("2.0.0", "^0.5.0"),
  },
  "acme-ci": {
    "2.0.0": acmeCi("2.0.0"),
    // The question's binding renamed: a body changed, its contract not.
    "2.1.0": acmeCi("2.1.0", (text) =>
      text
        .replace("as: asked", "as: questioned")
        .replace("outcome: asked }", "outcome: questioned }"),
    ),
    // The local gate dropped, whose step names its callers' journals keep,
    // and the input only it took.
    "2.2.0": acmeCi("2.2.0", (text) =>
      text
        .replace(/ {2}- id: gate\n {4}use: gate\.local\n {4}in:\n( {6}.*\n)+/, "")
        .replace(/ {2}pr\?: .*\n/, ""),
    ),
    "3.0.0": acmeCi("3.0.0"),
  },
  "@chernabog/sdk": { [RELEASED_SDK]: workspaceSdk() },
  "@chernabog/core": { [BUNDLED_CORE]: stub("@chernabog/core", BUNDLED_CORE) },
  effect: { [EFFECT_VERSION]: stub("effect", EFFECT_VERSION) },
} satisfies Readonly<Record<string, Readonly<Record<string, Release>>>>;

// Every package, by any name a request gives.
const REGISTRY: Readonly<Record<string, Readonly<Record<string, Release>>>> = PACKAGES;

// One ustar header and its file, padded to 512-byte blocks.
const tarEntry = (name: string, content: Uint8Array) => {
  const header = new Uint8Array(512);

  const field = (offset: number, length: number, value: string) => {
    header.set(new TextEncoder().encode(value).slice(0, length), offset);
  };

  const octal = (offset: number, length: number, value: number) => {
    field(offset, length, `${value.toString(8).padStart(length - 1, "0")}\0`);
  };

  field(0, 100, name);
  octal(100, 8, 0o644);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, content.length);
  octal(136, 12, 0);
  field(148, 8, "        ");
  field(156, 1, "0");
  field(257, 6, "ustar\0");
  field(263, 2, "00");
  octal(
    148,
    7,
    header.reduce((sum, byte) => sum + byte, 0),
  );

  const padded = new Uint8Array(Math.ceil(content.length / 512) * 512);
  padded.set(content);

  return [header, padded];
};

const tarball = (release: Release) => {
  const entries = Object.entries({
    "package.json": printJson(release.manifest),
    ...release.files,
  }).flatMap(([path, text]) => tarEntry(`package/${path}`, new TextEncoder().encode(text)));

  const tar = new Uint8Array(entries.reduce((size, part) => size + part.length, 1024));
  let offset = 0;

  for (const part of entries) {
    tar.set(part, offset);
    offset += part.length;
  }

  return new Uint8Array(Bun.gzipSync(tar));
};

const packed = new Map<string, Uint8Array<ArrayBuffer>>();

const packedOf = (name: string, version: string, release: Release) => {
  const key = `${name}@${version}`;
  const found = packed.get(key) ?? tarball(release);
  packed.set(key, found);

  return found;
};

export type FakeRegistry = {
  readonly url: string;
  // The packages each request asked for, with the token it carried.
  readonly requests: Array<string>;
  // Publishes a version held back, as `name@version`.
  readonly release: (version: string) => void;
  readonly stop: () => Promise<void>;
};

export const startFakeRegistry = (): FakeRegistry => {
  const requests: Array<string> = [];
  const held = new Set(UNRELEASED);

  let port = 0;

  const server = Bun.serve({
    port: 0,
    fetch: (request): Response => {
      const url = new URL(request.url);
      const path = decodeURIComponent(url.pathname.slice(1));

      const token = Option.getOrElse(
        Option.fromNullishOr(request.headers.get("authorization")),
        () => "",
      );

      requests.push(`${path} ${token}`);

      const tarballMatch = Option.fromNullishOr(/^tarballs\/(.+)\/([^/]+)\.tgz$/.exec(path));

      const name = Option.getOrElse(
        Option.map(tarballMatch, (match) => match[1]),
        () => path,
      );

      const found = Record.get(REGISTRY, name);

      if (Option.isNone(found)) {
        return new Response("{}", { status: 404 });
      }

      const versions: Readonly<Record<string, Release>> = Record.filter(
        found.value,
        (_, version) => !held.has(`${name}@${version}`),
      );

      if (name.startsWith("@acme/") && token !== `Bearer ${ACME_TOKEN}`) {
        return new Response("{}", { status: 401 });
      }

      if (Option.isSome(tarballMatch)) {
        const version = tarballMatch.value[2];

        return Option.match(Record.get(versions, version), {
          onNone: () => new Response("", { status: 404 }),
          onSome: (release) => new Response(new Blob([packedOf(name, version, release)])),
        });
      }

      const base = `http://localhost:${String(port)}`;
      const latest = Object.keys(versions).toSorted(Bun.semver.order).at(-1) ?? "";

      return Response.json({
        name,
        "dist-tags": { latest },
        versions: Object.fromEntries(
          Object.entries(versions).map(([version, release]) => {
            const tgz = packedOf(name, version, release);

            return [
              version,
              {
                ...release.manifest,
                name,
                version,
                dist: {
                  tarball: `${base}/tarballs/${name}/${version}.tgz`,
                  integrity: `sha512-${createHash("sha512").update(tgz).digest("base64")}`,
                  shasum: createHash("sha1").update(tgz).digest("hex"),
                },
              },
            ];
          }),
        ),
      });
    },
  });

  port = server.port ?? 0;

  return {
    url: `http://localhost:${String(port)}/`,
    requests,
    release: (version) => {
      held.delete(version);
    },
    stop: () => server.stop(true),
  };
};
