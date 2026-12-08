// A repo waiting on trust, rendered in each state: reading, the change with
// its Trust button, already trusted, a refusal, and once trusted.

import { describe, expect, test } from "bun:test";
import * as Option from "effect/Option";
import { renderToStaticMarkup } from "react-dom/server";

import type { PendingTrust } from "#daemon/protocol";

import { type Review, type TrustOutcome } from "./trust.ts";
import { TrustReviewView } from "./trust-review.tsx";

const TREE = "aaaa1111bbbb2222cccc3333dddd4444eeee5555";

const shown = (fields: Partial<PendingTrust>): Review => ({
  kind: "shown",
  pending: {
    repo: "acme/api",
    tree: TREE,
    trusted: Option.some("0000ffff9999"),
    changes: Option.some("diff --git a/flows/x.ts b/flows/x.ts\n+<script>"),
    ...fields,
  },
});

const render = (
  review: Review,
  outcome: Option.Option<TrustOutcome> = Option.none(),
  pending = false,
) =>
  renderToStaticMarkup(
    <TrustReviewView
      name="api"
      review={review}
      pending={pending}
      outcome={outcome}
      onTrust={() => {}}
    />,
  );

describe("a repo waiting on trust", () => {
  test("shows what changed since the tree trusted before, and a Trust button for the tree shown", () => {
    const page = render(shown({}));

    expect(page).toContain('aria-label="Review api&#x27;s .chernabog/"');
    expect(page).toContain("<code>aaaa1111</code>");
    expect(page).toContain("the tree trusted before is <code>0000ffff</code>");
    // The change as text, escaped, never as markup.
    expect(page).toContain(
      '<pre class="trust-changes" aria-label="What changed">diff --git a/flows/x.ts b/flows/x.ts\n+&lt;script&gt;</pre>',
    );
    expect(page).toContain('<button type="button" class="danger">Trust aaaa1111</button>');
  });

  test("before a first trust, says it has never been trusted", () => {
    expect(render(shown({ trusted: Option.none() }))).toContain("it has never been trusted.");
  });

  test("offers no button while a Trust is in flight", () => {
    expect(render(shown({}), Option.none(), true)).toContain(
      '<button type="button" class="danger" disabled="">Trust aaaa1111</button>',
    );
  });

  test("offers no button for a tree trusted already", () => {
    const page = render(shown({ changes: Option.none() }));

    expect(page).toContain("It&#x27;s trusted already");
    expect(page).not.toContain("<button");
  });

  test("says it's reading, or why it couldn't, with no button", () => {
    expect(render({ kind: "loading" })).toContain("Reading what changed…");

    const failed = render({ kind: "failed", message: "no enrolled repo named api" });
    expect(failed).toContain("couldn&#x27;t read what changed: no enrolled repo named api");
    expect(failed).not.toContain("<button");
  });

  test("shows a refusal beside the change it read again", () => {
    const page = render(
      shown({}),
      Option.some({ kind: "refused", message: "nothing was trusted", moved: true }),
    );

    expect(page).toContain('<p class="outcome refused" role="alert">nothing was trusted</p>');
    expect(page).toContain("Trust aaaa1111");
  });

  test("once trusted, says so and offers nothing more", () => {
    const page = render(
      shown({}),
      Option.some({ kind: "done", message: "trusted aaaa1111", moved: false }),
    );

    expect(page).toContain('<p class="outcome" role="status">trusted aaaa1111</p>');
    expect(page).not.toContain("<button");
  });
});
