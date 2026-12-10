import { describe, expect, test } from "bun:test";
import * as Result from "effect/Result";

import {
  AutoTrust,
  type AutoTrustChange,
  type MergedPullRequest,
} from "./auto-trust.domain-service.ts";

const personas = ["alice", "bob"];

const merged = (overrides: Partial<MergedPullRequest> = {}): MergedPullRequest => ({
  number: 7,
  mergeCommit: "c1",
  mergedBy: "alice",
  labels: ["auto:ship"],
  approvedBy: ["bob"],
  ...overrides,
});

const change = (overrides: Partial<AutoTrustChange> = {}): AutoTrustChange => ({
  enabled: true,
  personas,
  shipLabel: "auto:ship",
  packagePaths: ["packages/sdk"],
  changedPaths: ["packages/sdk/src/a.ts", "packages/sdk/package.json"],
  commits: [{ commit: "c1", pullRequests: [merged()] }],
  ...overrides,
});

const refusal = (given: AutoTrustChange) => {
  const result = AutoTrust.decide(given);

  return Result.match(result, { onFailure: (error) => error.kind, onSuccess: () => "trusted" });
};

describe("AutoTrust.decide", () => {
  test("trusts a change to a fromRepo package whose commits a persona approved and merged", () => {
    const result = AutoTrust.decide(change());

    expect(Result.isSuccess(result)).toBe(true);
    expect(Result.getOrElse(result, () => "")).toContain("packages/sdk");
  });

  test("refuses when the repo hasn't opted in", () => {
    expect(refusal(change({ enabled: false }))).toBe("not-enabled");
  });

  test("refuses when the trusted tree reads no package from the repo", () => {
    expect(refusal(change({ packagePaths: [] }))).toBe("no-packages");
  });

  test("refuses when nothing changed or no commit is known", () => {
    expect(refusal(change({ changedPaths: [] }))).toBe("nothing-changed");
    expect(refusal(change({ commits: [] }))).toBe("nothing-changed");
  });

  test("refuses a change to .chernabog/ itself", () => {
    expect(refusal(change({ changedPaths: ["packages/sdk/a.ts", ".chernabog/config.yaml"] }))).toBe(
      "outside-packages",
    );
  });

  test("refuses a change outside every package, a sibling by name included", () => {
    expect(refusal(change({ changedPaths: ["src/a.ts"] }))).toBe("outside-packages");
    expect(refusal(change({ changedPaths: ["packages/sdk-extra/a.ts"] }))).toBe("outside-packages");
  });

  test("a package path that is the repo or .chernabog/ covers nothing", () => {
    expect(refusal(change({ packagePaths: ["."], changedPaths: ["src/a.ts"] }))).toBe(
      "outside-packages",
    );
    expect(
      refusal(change({ packagePaths: [".chernabog/x"], changedPaths: [".chernabog/x/a.ts"] })),
    ).toBe("outside-packages");
  });

  test("accepts a package path written with a ./ or trailing slash", () => {
    expect(refusal(change({ packagePaths: ["./packages/sdk/"] }))).toBe("trusted");
  });

  test("refuses a commit no pull request merged: a direct push", () => {
    expect(refusal(change({ commits: [{ commit: "c1", pullRequests: [] }] }))).toBe(
      "not-merged-by-pull-request",
    );
    expect(
      refusal(
        change({ commits: [{ commit: "c1", pullRequests: [merged({ mergeCommit: "other" })] }] }),
      ),
    ).toBe("not-merged-by-pull-request");
  });

  test("refuses a merge no persona made", () => {
    expect(
      refusal(
        change({ commits: [{ commit: "c1", pullRequests: [merged({ mergedBy: "carol" })] }] }),
      ),
    ).toBe("merged-by-other");
  });

  test("refuses a pull request without the label PullRequest.merge needs", () => {
    expect(
      refusal(change({ commits: [{ commit: "c1", pullRequests: [merged({ labels: [] })] }] })),
    ).toBe("not-shipped");
  });

  test("refuses a pull request no persona approved", () => {
    expect(
      refusal(
        change({ commits: [{ commit: "c1", pullRequests: [merged({ approvedBy: ["carol"] })] }] }),
      ),
    ).toBe("not-approved");
    expect(
      refusal(change({ commits: [{ commit: "c1", pullRequests: [merged({ approvedBy: [] })] }] })),
    ).toBe("not-approved");
  });

  test("one commit that fails refuses them all", () => {
    expect(
      refusal(
        change({
          commits: [
            { commit: "c1", pullRequests: [merged()] },
            { commit: "c2", pullRequests: [] },
          ],
        }),
      ),
    ).toBe("not-merged-by-pull-request");
  });

  test("compares logins without regard to case", () => {
    expect(
      refusal(
        change({
          commits: [
            { commit: "c1", pullRequests: [merged({ mergedBy: "Alice", approvedBy: ["BOB"] })] },
          ],
        }),
      ),
    ).toBe("trusted");
  });
});
