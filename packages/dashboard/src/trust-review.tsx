// A repo waiting on trust, on its card: what changed in its .chernabog/ since
// the tree trusted before, the text `chernabog trust` prints, and a Trust
// button that trusts exactly the tree shown. Until a person trusts it, the
// daemon starts no new runs in the repo.

import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import { useEffect, useState } from "react";

import { either, present, shownIf } from "./show.tsx";
import { readReview, type Review, trust, type TrustOutcome } from "./trust.ts";

const short = (tree: string) => tree.slice(0, 8);

const OutcomeView = ({ outcome }: { readonly outcome: Option.Option<TrustOutcome> }) =>
  present(outcome, (shown) =>
    either(
      shown.kind === "refused",
      () => (
        <p className="outcome refused" role="alert">
          {shown.message}
        </p>
      ),
      () => (
        <p className="outcome" role="status">
          {shown.message}
        </p>
      ),
    ),
  );

const ReviewBody = ({
  onTrust,
  pending,
  review,
}: {
  readonly review: Review;
  readonly pending: boolean;
  readonly onTrust: (tree: string) => void;
}) => {
  switch (review.kind) {
    case "loading":
      return <p className="muted">Reading what changed…</p>;
    case "failed":
      return (
        <p className="outcome refused" role="alert">
          couldn't read what changed: {review.message}
        </p>
      );
    case "shown": {
      const { pending: change } = review;

      return (
        <>
          <p>
            .chernabog/ on the default branch is <code>{short(change.tree)}</code>;{" "}
            {Option.match(change.trusted, {
              onNone: () => "it has never been trusted.",
              onSome: (before) => (
                <>
                  the tree trusted before is <code>{short(before)}</code>.
                </>
              ),
            })}
          </p>
          {Option.match(change.changes, {
            onNone: () => (
              <p className="muted">
                It's trusted already; the daemon picks it up once nothing is running.
              </p>
            ),
            onSome: (text) => (
              <>
                <pre className="trust-changes" aria-label="What changed">
                  {text}
                </pre>
                <p className="muted">
                  Trusting it lets the daemon run this code as your personas. Trust only what you've
                  read.
                </p>
                <button
                  type="button"
                  className="danger"
                  disabled={pending}
                  onClick={() => {
                    onTrust(change.tree);
                  }}
                >
                  Trust {short(change.tree)}
                </button>
              </>
            ),
          })}
        </>
      );
    }
  }
};

// What the section shows, given what it has read and how the last Trust came out.
export const TrustReviewView = ({
  name,
  onTrust,
  outcome,
  pending,
  review,
}: {
  readonly name: string;
  readonly review: Review;
  readonly pending: boolean;
  readonly outcome: Option.Option<TrustOutcome>;
  readonly onTrust: (tree: string) => void;
}) => (
  <section className="trust-review" aria-label={`Review ${name}'s .chernabog/`}>
    <h4>Waiting on your review</h4>
    <OutcomeView outcome={outcome} />
    {shownIf(!Option.exists(outcome, (came) => came.kind === "done"), () => (
      <ReviewBody review={review} pending={pending} onTrust={onTrust} />
    ))}
  </section>
);

const run = <A,>(effect: Effect.Effect<A, never, never>, then: (a: A) => void) => {
  Effect.runFork(
    effect.pipe(
      Effect.flatMap((a) =>
        Effect.sync(() => {
          then(a);
        }),
      ),
    ),
  );
};

// The section for one repo: reads what changed when it appears, and again
// once a Trust finds the default branch moved on.
export const TrustReview = ({ name }: { readonly name: string }) => {
  const [review, setReview] = useState<Review>({ kind: "loading" });
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Option.Option<TrustOutcome>>(Option.none());

  const load = () => {
    setReview({ kind: "loading" });
    run(readReview(location.origin, name).pipe(Effect.provide(FetchHttpClient.layer)), setReview);
  };

  useEffect(load, [name]);

  const onTrust = (tree: string) => {
    setPending(true);
    setOutcome(Option.none());

    run(trust(location.origin, name, tree).pipe(Effect.provide(FetchHttpClient.layer)), (came) => {
      setOutcome(Option.some(came));
      setPending(false);

      if (came.moved) {
        load();
      }
    });
  };

  return (
    <TrustReviewView
      name={name}
      review={review}
      pending={pending}
      outcome={outcome}
      onTrust={onTrust}
    />
  );
};
