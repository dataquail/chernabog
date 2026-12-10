import { EventBus } from "@effect-server-utils/cqrs";
import { withUnitOfWork } from "@effect-server-utils/unit-of-work";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import {
  AutoTrust,
  type CommitEvidence,
} from "../domain/domain-services/auto-trust.domain-service.ts";
import { ConfigTreeClient } from "../domain/ports/clients/config-tree.client.ts";
import { MergeEvidenceClient } from "../domain/ports/clients/merge-evidence.client.ts";
import { TrustEvents } from "../domain/trust-record/trust-record.events.ts";
import { TrustRecordRootOps } from "../domain/trust-record/trust-record.root-ops.ts";
import { TrustRecordSpecifications } from "../domain/trust-record/trust-record.specification.ts";
import { TrustRecordsRepository } from "../domain/trust-record/trust-records.repository.ts";
import { AutoTrustOutcome, type AutoTrustRepoPayload } from "./auto-trust-repo.command.ts";

// What the checks found, with the tree and the evidence they read: the grounds
// to trust it, or why it waits for a person.
const waiting = (cmd: AutoTrustRepoPayload, tree: string, reason: string) =>
  AutoTrustOutcome.make({ repo: cmd.repo, tree, trusted: false, reason: Option.some(reason) });

export const autoTrustRepoHandler = Effect.fn("autoTrustRepoHandler")(
  function* (cmd: AutoTrustRepoPayload) {
    const records = yield* TrustRecordsRepository;
    const trees = yield* ConfigTreeClient;
    const merges = yield* MergeEvidenceClient;

    const found = yield* Effect.result(trees.treeOf(cmd.path));

    if (Result.isFailure(found)) {
      return AutoTrustOutcome.make({
        repo: cmd.repo,
        tree: "",
        trusted: false,
        reason: Option.some(found.failure.message),
      });
    }

    const tree = found.success;
    const record = yield* records.findOne(TrustRecordSpecifications.forRepo(cmd.repo));

    if (TrustRecordRootOps.trusts(record, tree)) {
      return AutoTrustOutcome.make({ repo: cmd.repo, tree, trusted: false, reason: Option.none() });
    }

    // What the default branch has gained since the commit a person trusted.
    const since = Option.flatMap(record, (each) => each.commit);

    if (Option.isNone(since)) {
      return waiting(
        cmd,
        tree,
        "the trusted tree has no recorded commit to compare with; trust it once by hand",
      );
    }

    const history = yield* Effect.result(trees.historySince(cmd.path, since.value, tree));

    if (Result.isFailure(history)) {
      return waiting(cmd, tree, history.failure.message);
    }

    const change = {
      enabled: cmd.enabled,
      personas: cmd.personas,
      shipLabel: cmd.shipLabel,
      packagePaths: history.success.packagePaths,
      changedPaths: history.success.changedPaths,
    };

    // The paths first: GitHub is asked about commits only when they could pass.
    const pathsOnly = AutoTrust.decide({ ...change, commits: [] });

    if (Result.isFailure(pathsOnly) && pathsOnly.failure.kind !== "nothing-changed") {
      return waiting(cmd, tree, pathsOnly.failure.message);
    }

    const evidence: Array<CommitEvidence> = [];

    for (const commit of history.success.commits) {
      const pulls = yield* Effect.result(merges.pullRequestsOf(cmd.repo, commit));

      if (Result.isFailure(pulls)) {
        return waiting(cmd, tree, pulls.failure.message);
      }

      evidence.push({ commit, pullRequests: pulls.success });
    }

    const decided = AutoTrust.decide({ ...change, commits: evidence });

    if (Result.isFailure(decided)) {
      return waiting(cmd, tree, decided.failure.message);
    }

    // The head the tree was read at, which a person's trust of it later starts from.
    const commit = yield* trees.commitOf(cmd.path, tree).pipe(Effect.orElseSucceed(Option.none));

    const approved = TrustRecordRootOps.approve(
      record,
      cmd.repo,
      tree,
      DateTime.formatIso(yield* DateTime.now),
      { commit, automatic: Option.some(decided.success) },
    );

    if (Option.isNone(approved)) {
      return AutoTrustOutcome.make({ repo: cmd.repo, tree, trusted: false, reason: Option.none() });
    }

    yield* records.upsertOne(approved.value);
    yield* (yield* EventBus).dispatch([
      TrustEvents.trusted(
        approved.value,
        Option.map(record, (each) => each.tree),
      ),
    ]);

    return AutoTrustOutcome.make({
      repo: cmd.repo,
      tree,
      trusted: true,
      reason: Option.some(decided.success),
    });
  },
  withUnitOfWork,
  // Its stores are files on this machine: they have no outage to wait out.
  Effect.catchTag("PersistenceUnavailable", Effect.die),
);
