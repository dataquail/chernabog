// A Progress that holds its writes (#809): an advance is checked and kept in
// memory, never written, and reads see it over the records the adapter
// beneath reads. A CI plan job whose token may not write the threads (it is
// the workflow's GITHUB_TOKEN when config names apps:) plans with it, so a
// trigger that reconciles a fact plans from the record it would write; the
// run job's trigger, as the flow's App, then writes it.

import { createHash } from "node:crypto";

import {
  blobBytes,
  type BlobHash,
  PhaseMoved,
  type PhaseRecord,
  type PhaseTransition,
  Progress,
} from "@chernabog/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";

// A transition's blobs by their names.
const named = (blobs: ReadonlyArray<Uint8Array | string>): ReadonlyMap<BlobHash, Uint8Array> =>
  new Map(
    blobs.map((blob) => {
      const bytes = blobBytes(blob);

      return [createHash("sha256").update(bytes).digest("hex"), Uint8Array.from(bytes)];
    }),
  );

const fromPhase = (transition: PhaseTransition) =>
  Option.map(transition.from, (read) => read.phase);

// The record is this transition, by this writer: a retry of a write held
// already. A writer that read this very record isn't retrying it.
const isOwn = (record: PhaseRecord, transition: PhaseTransition) =>
  record.by === transition.by &&
  record.phase === transition.to &&
  Equal.equals(record.from, fromPhase(transition)) &&
  !Option.exists(transition.from, (read) => read.version === record.version);

// A held record's version: never a commit's, which is hex.
const HELD = "held-";

// A work item's key the plan made from a held record (Phases.keyFor's
// <item>-<phase>-<version>, the version cut to 7): the part before the
// version, which the record the run job's trigger writes keeps.
const HELD_KEY = new RegExp(`^(.+-)${HELD}\\d+$`);

// Whether `found`, a key the run job's trigger reports, is the work the plan
// reported as `planned`: the same key, or, for a key the plan made from a
// record it held, the same item and phase under the version the run job's
// own write gave it.
export const samePlannedWork = (found: string, planned: string) =>
  found === planned ||
  Option.exists(
    Option.fromNullishOr(HELD_KEY.exec(planned)?.[1]),
    (prefix) => /^[0-9a-f]{7}$/.test(found.slice(prefix.length)) && found.startsWith(prefix),
  );

export const holdingWrites = (beneath: Progress["Service"]): Progress["Service"] => {
  const held = new Map<string, PhaseRecord>();
  const heldBlobs = new Map<string, ReadonlyMap<BlobHash, Uint8Array>>();
  let written = 0;

  const read = (item: string) =>
    Option.match(Option.fromUndefinedOr(held.get(item)), {
      onNone: () => beneath.read(item),
      onSome: (record) => Effect.succeedSome(record),
    });

  const advance = (item: string, transition: PhaseTransition) =>
    Effect.gen(function* () {
      const current = yield* read(item);

      const own = Option.filter(current, (record) => isOwn(record, transition));

      if (Option.isSome(own)) {
        return own.value;
      }

      const versions = (found: Option.Option<{ readonly version: string }>) =>
        Option.map(found, (record) => record.version);

      if (!Equal.equals(versions(current), versions(transition.from))) {
        return yield* new PhaseMoved({
          item,
          expected: fromPhase(transition),
          found: Option.map(current, (record) => record.phase),
        });
      }

      written += 1;
      const blobs = named(transition.blobs ?? []);

      const record: PhaseRecord = {
        phase: transition.to,
        from: fromPhase(transition),
        by: transition.by,
        version: `${HELD}${written}`,
        at: yield* DateTime.now,
        data: Option.fromUndefinedOr(transition.data),
        blobs: [...blobs.keys()],
      };

      held.set(item, record);
      heldBlobs.set(record.version, blobs);

      return record;
    });

  return Progress.of({
    read,
    readAll: Effect.map(
      beneath.readAll,
      (records): ReadonlyMap<string, PhaseRecord> => new Map([...records, ...held]),
    ),
    advance,
    blob: (item, hash) =>
      Option.match(Option.fromUndefinedOr(held.get(item)), {
        onNone: () => beneath.blob(item, hash),
        onSome: (record) =>
          Effect.succeed(
            Option.map(
              Option.filter(Option.fromUndefinedOr(heldBlobs.get(record.version)?.get(hash)), () =>
                record.blobs.includes(hash),
              ),
              (bytes) => Uint8Array.from(bytes),
            ),
          ),
      }),
  });
};
