// The flow-documents page's whole documents, each a flow a reader may copy:
// what the page shows must be what the compiler takes.

import { Compose } from "@chernabog/sdk";
import { expect } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { documentOf } from "./compose-harness.ts";
import { effect } from "./effect-test.ts";

// Each YAML example on the page that is a whole document: one that names its flow.
const documentsIn = (page: string) =>
  [...page.matchAll(/```yaml\n(flow: [\s\S]*?)```/g)].map((match) => match[1]);

effect("the flow-documents page's documents compile", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const page = yield* fs.readFileString(
      yield* path.fromFileUrl(
        new URL("../website/src/content/docs/flows/documents.md", import.meta.url),
      ),
    );

    const documents = documentsIn(page);

    expect(documents.map((source) => documentOf(source).flow)).toEqual([
      "review",
      "human-initiated",
    ]);

    for (const source of documents) {
      expect(Compose.check(documentOf(source))).toEqual([]);
    }
  }),
);
