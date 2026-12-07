---
title: review
description: The review recipe, which reviews a pull request whose review is requested of the persona.
---

```bash
chernabog recipes add review
```

An [organism](/chernabog/flows/documents/): copying it writes `.chernabog/documents/review.yaml`, which `chernabog recipes compile` turns into `.chernabog/flows/review.ts` and the modules of the [molecules](/chernabog/flows/documents/#molecules) it uses. It also copies its prompt, `.chernabog/prompts/review.md`.

**Picks up** an open pull request whose review is requested of the persona this runs as, and whose [phase](/chernabog/operate/progress/) says it waits for its first review: `review-asked`, which `implement`'s hand-off records, or `draft` or `ready-for-person` when the persona hasn't reviewed it yet (`Review.requestedFirst`). It leaves alone one another flow's run owns. One whose record says `review-asked` though the persona has reviewed it already, such as a pull request adopted after its review, is `re-review`'s. A pull request with no record, one a person opened or one handed off before chernabog recorded phases, is reviewed when the persona hasn't reviewed it yet. Its trigger checks the persona's own login, so it needs no `reviewRequested` setting.

**As the reviewer App** (`app:reviewer` in `reviewers:`), which no pull request can ask, it picks up an open pull request whose CI is green and whose head has no `chernabog review` check from the App, or one a person labelled `chernabog:review`, by the same phases. It never picks up a pull request the App opened. Its review sets the check in progress, takes the label off, and completes the check `success` or `action_required` once the review is recorded and posted; see [GitHub Apps](/chernabog/reference/configuration/#github-apps). It doesn't merge (#794).

**Runs as** a persona with a seat in the [reviewer pool](/chernabog/work/flows/#the-reviewer-pool): a login under `github:` in machine config that the repo's `reviewers:` list. Run as the implicit account, or as a login outside the pool, it starts nothing, and `chernabog status` shows `NotInReviewerPool` with the fix.

**Ends with** an approval, which merges an `auto:ship` pull request when that's safe, or changes requested, which the author's [`address-review`](/chernabog/recipes/address-review/) answers.

## Its steps

1. `PullRequest.specGuard` — a pull request that changes a behavior spec (a `.feature` file under `test/features/`) goes to a person, labelled `auto:needs-human` and unreviewed, unless a person approved a head with the same feature files: a trusted login that isn't one of the repo's `personas:`. The trigger leaves alone a pull request labelled `auto:needs-human`; one whose label is removed without that approval is handed over again. `PullRequest.merge` checks again before it merges.
1. `Review.round(pr, 1, { role: "reviewer" })` — reviews the head in a read-only checkout, in a fresh session of the reviewer role: `flows.review.agents`, or the persona's `roles` pick, so a different agent from the one that wrote the code can review it. It posts a real GitHub review, approving or requesting changes, and a comment saying so, both for people. GitHub won't let an account approve its own pull request; such a review is posted as a comment. It records the pull request's phase as `approved` or `changes-asked`, with the review in the record's data: the head it saw, the reviewer, the round and the session. That record, not the comment, is what `PullRequest.merge`, a re-review and `address-review` read, and it stays in the pull request's record until the next review.
2. `Review.doneReviewing` — removes the checkout.
3. On an approval, `PullRequest.shipping` reads whether the pull request carries `auto:ship`. If it does, `PullRequest.merge(pr, { method: "squash" })` merges it when that is safe, and otherwise `PullRequest.handToPerson` labels it `auto:needs-human` with the reason. When GitHub refuses the merge because the pull request conflicts with its base (`conflicts-pr-<n>` reads its `mergeable_state`), it is left for [`resolve-conflicts`](/chernabog/recipes/resolve-conflicts/), which merges the base in and asks this reviewer again; any other refusal still goes to a person. Any other pull request, a `hybrid` one included, is left for a person to merge.

A repo that baked `review` before this keeps handing a conflicting approval to a person until it brings the change over: `chernabog recipes diff review` shows it.

A request for changes moves no label. The author's `address-review` picks the pull request up by its phase, `changes-asked`. A person answering a review on their own pull request pushes and asks the reviewer again.

## Holding merges on a red base

With `holdMergesOnBrokenBase: true` in `config.yaml`'s `settings:`, an approved `auto:ship` pull request whose base branch's CI is red is held rather than merged or handed to a person. `PullRequest.mergeHolding` holds the merge: `PullRequest.holdWhileBaseRed` comments on the pull request, with a marker naming the run, records the pull request's phase as `merge-held`, and parks, which ends the run; its step shows `holding merge: CI failing on main`. The trigger offers the pull request again from its record (`PullRequest.heldMerges`) once the newest completed push runs on the base are no longer red, and a new run takes the merge up, looks again and merges with `PullRequest.merge`'s usual checks. The fix for a [`post-merge`](/chernabog/recipes/post-merge/) follow-up is never held. If the base turns red again between that look and the merge, the merge holds again rather than going to a person. The hold comes before the merge's other checks, so a pull request that would be refused anyway, for red checks on its head or a review that no longer stands, waits out the red base first and goes to a person once the base is green. `mergeHoldTimeout` caps the wait; past it, the pull request goes to a person. A repo that baked this recipe before brings the change over with `chernabog recipes update`.
