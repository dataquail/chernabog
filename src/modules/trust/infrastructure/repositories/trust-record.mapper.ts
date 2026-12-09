// Trust records to and from trust.json's entries (storage/trust-file.schema.ts).

import { RepoSlug } from "../../../../kernel/repo-slug.id.ts";
import { TrustRecordRoot } from "../../domain/trust-record/trust-record.root.ts";
import { type TrustEntry } from "../../storage/trust-file.schema.ts";

export const toRoot = (slug: string, entry: TrustEntry) =>
  TrustRecordRoot.make({ ...entry, repo: RepoSlug.make(slug) });

export const toEntry = (record: TrustRecordRoot): TrustEntry => ({
  tree: record.tree,
  at: record.at,
  commit: record.commit,
  automatic: record.automatic,
});
