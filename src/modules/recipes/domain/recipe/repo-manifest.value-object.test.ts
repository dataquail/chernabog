import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  aliasesIn,
  decodeRepoManifest,
  dependencyKind,
  sdkVersionOf,
  withAliases,
  withCopied,
} from "./repo-manifest.value-object.ts";

const TEXT =
  '{ "private": true, "devDependencies": { "@chernabog/sdk": "0.6.0", "@acme/r": "1.0.0" }, "chernabog": { "other": 1 } }';

describe("a repo's .chernabog/package.json", () => {
  test("says which list declares a package, and the SDK its flows are written against", () => {
    const manifest = Result.getOrThrow(decodeRepoManifest(TEXT));

    expect(dependencyKind(manifest, "@acme/r")).toEqual(Option.some("devDependencies"));
    expect(dependencyKind(manifest, "@acme/x")).toEqual(Option.none());
    expect(sdkVersionOf(manifest)).toEqual(Option.some("0.6.0"));
  });

  test("records copies in path order, keeping the keys it doesn't name, and drops one removed", () => {
    const record = { from: "@acme/r/deploy", version: "1.0.0" };

    const written = Result.getOrThrow(
      withCopied(TEXT, {
        "prompts/deploy.md": Option.some(record),
        "flows/deploy.ts": Option.some(record),
      }),
    );

    expect(written).toBe(`{
  "private": true,
  "devDependencies": {
    "@chernabog/sdk": "0.6.0",
    "@acme/r": "1.0.0"
  },
  "chernabog": {
    "other": 1,
    "copied": {
      "flows/deploy.ts": {
        "from": "@acme/r/deploy",
        "version": "1.0.0"
      },
      "prompts/deploy.md": {
        "from": "@acme/r/deploy",
        "version": "1.0.0"
      }
    }
  }
}
`);

    const removed = Result.getOrThrow(
      withCopied(written, {
        "flows/deploy.ts": Option.none(),
        "prompts/deploy.md": Option.none(),
      }),
    );

    expect(removed).not.toContain("copied");
    expect(removed).toContain('"other": 1');
  });
});

describe("the aliases a repo installs its molecules' majors by", () => {
  const ManifestText = Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      dependencies: Schema.Record(Schema.String, Schema.String),
    }),
  );

  const manifest = (dependencies: Record<string, string>) =>
    `${Schema.encodeSync(ManifestText)({ name: "demo", dependencies })}\n`;

  test("are the dependencies named <package>@<major> on npm:<package>@^<major>", () => {
    const decoded = Result.getOrThrow(
      decodeRepoManifest(
        manifest({
          "@chernabog/sdk": "0.9.0",
          "acme-ci@2": "npm:acme-ci@^2.3.0",
          "@acme/ci@0": "npm:@acme/ci@^0",
          "other@3": "npm:acme-ci@^3",
          // Major 20, not 2.
          "acme-ci@2x": "npm:acme-ci@^20",
          "wide@2": "npm:wide@^20.1.0",
          "exact@1": "npm:exact@1.2.3",
        }),
      ),
    );

    expect(aliasesIn(decoded)).toEqual([
      { alias: "acme-ci@2", package: "acme-ci", major: 2 },
      { alias: "@acme/ci@0", package: "@acme/ci", major: 0 },
    ]);
  });

  test("add one a flow names, drop one nothing names, and widen a range bun narrowed", () => {
    const changed = Result.getOrThrow(
      withAliases(
        manifest({
          "@chernabog/sdk": "0.9.0",
          "acme-ci@2": "npm:acme-ci@^2.3.0",
          "old@1": "npm:old@^1",
        }),
        ["acme-ci@2", "acme-ci@3"],
      ),
    );

    expect(Option.map(changed, ({ added, removed }) => ({ added, removed }))).toEqual(
      Option.some({ added: ["acme-ci@3"], removed: ["old@1"] }),
    );
    expect(
      Option.map(changed, ({ text }) => Result.getOrThrow(decodeRepoManifest(text)).dependencies),
    ).toEqual(
      Option.some({
        "@chernabog/sdk": "0.9.0",
        "acme-ci@2": "npm:acme-ci@^2",
        "acme-ci@3": "npm:acme-ci@^3",
      }),
    );
  });

  test("widen a 0 major bun update narrowed to one minor, and drop none when not removing", () => {
    const changed = Result.getOrThrow(
      withAliases(
        manifest({ "@acme/ci@0": "npm:@acme/ci@^0.2.0", "old@1": "npm:old@^1" }),
        ["@acme/ci@0"],
        false,
      ),
    );

    expect(Option.map(changed, ({ added, removed }) => ({ added, removed }))).toEqual(
      Option.some({ added: [], removed: [] }),
    );
    expect(
      Option.map(changed, ({ text }) => Result.getOrThrow(decodeRepoManifest(text)).dependencies),
    ).toEqual(Option.some({ "@acme/ci@0": "npm:@acme/ci@^0", "old@1": "npm:old@^1" }));
  });

  test("change nothing when they are as the flows name them", () => {
    expect(
      Result.getOrThrow(withAliases(manifest({ "acme-ci@2": "npm:acme-ci@^2" }), ["acme-ci@2"])),
    ).toEqual(Option.none());
  });
});
