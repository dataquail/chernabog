// The dashboard's tests draw real documents' plans, but a dashboard file names
// only effect, React and the daemon's protocol, so it can't compile one. They
// read packages/dashboard/src/document-plans.ts instead, which this test holds
// to what Compose.plan compiles the review, implement and epic documents to,
// and the implement organism @chernabog/recipes ships, over its molecules.

import { printJson } from "@chernabog/core";
import { Compose, Molecules } from "@chernabog/sdk";
import { expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as YAML from "yaml";

import {
  documentOf,
  EPIC_DOCUMENT,
  IMPLEMENT_DOCUMENT,
  REVIEW_DOCUMENT,
} from "./compose-harness.ts";
import { effect } from "./effect-test.ts";

const PLANS = { review: REVIEW_DOCUMENT, implement: IMPLEMENT_DOCUMENT, epic: EPIC_DOCUMENT };

// The organism @chernabog/recipes ships, and its molecules, as read.
type Shipped = { readonly organism: string; readonly molecules: ReadonlyArray<string> };

const shipped = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const read = (file: string) =>
    Effect.flatMap(
      path.fromFileUrl(new URL(`../packages/recipes/${file}`, import.meta.url)),
      (found) => fs.readFileString(found),
    );

  return {
    organism: yield* read("documents/implement.yaml"),
    molecules: yield* Effect.forEach(
      [
        "molecules/implement.attempt.yaml",
        "molecules/change.publish.yaml",
        "molecules/change.check.yaml",
      ],
      read,
    ),
  };
});

// The organism's plan, with its molecules' plans.
const organismPlan = (sources: Shipped) => {
  const molecules = Result.getOrThrow(
    Molecules.compileMolecules(
      sources.molecules.map((source) => ({
        document: Schema.decodeUnknownSync(Molecules.MoleculeDocument)(YAML.parse(source)),
        scope: { kind: "package", package: "@chernabog/recipes", major: 0, version: "0.8.0" },
      })),
    ),
  );

  return Compose.plan(documentOf(sources.organism), Molecules.libraryOf(molecules));
};

// The file's text: each document's plan, a line each.
const renderDocumentPlans = (sources: Shipped) =>
  [
    "// Generated: the review, implement and epic documents' plans, as Compose.plan",
    "// compiles them, and the implement organism's over its molecules, for the",
    "// dashboard's tests to draw. test/dashboard-plans.test.ts holds this file to",
    "// it; when it fails, write what it expects here.",
    "export const DOCUMENT_PLANS = {",
    ...Object.entries(PLANS).map(
      ([name, source]) => `  ${name}: ${printJson(Compose.plan(documentOf(source)))},`,
    ),
    `  organism: ${printJson(organismPlan(sources))},`,
    "};",
    "",
  ].join("\n");

effect(
  "packages/dashboard/src/document-plans.ts is the review, implement and epic documents' plans, as Compose.plan compiles them",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const written = yield* fs.readFileString(
        yield* path.fromFileUrl(
          new URL("../packages/dashboard/src/document-plans.ts", import.meta.url),
        ),
      );

      expect(written).toBe(renderDocumentPlans(yield* shipped));
    }),
);
