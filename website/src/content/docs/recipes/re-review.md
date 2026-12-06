---
title: re-review
description: The re-review recipe, which reviews again when asked, resuming its own review session.
---

```bash
chernabog recipes add re-review
```

An [organism](/chernabog/flows/documents/): copying it writes `.chernabog/documents/re-review.yaml`, which `chernabog recipes compile` turns into `.chernabog/flows/re-review.ts` and the modules of the [molecules](/chernabog/flows/documents/#molecules) it uses. It also copies `.chernabog/prompts/review.md` for a first review when it has none of its own to resume.

**Picks up** an open pull request that asks the persona to review it again and whose [phase](/chernabog/operate/progress/) is `review-asked-again`, which `address-review` and `resolve-conflicts` record as they ask (`Review.requestedAgain`). One run per request: the work is keyed by the record, `pr-<n>-review-asked-again-<version>`, so another comment or review on the pull request doesn't make it new work. A request a person makes of a pull request at `changes-asked` or `approved`, such as after pushing a fix of their own, moves it to `review-asked-again` first, and so does one at `review-asked` that the persona has reviewed already, such as a pull request adopted after its review. It leaves alone a pull request labelled `auto:needs-human`, so asking again during a dispute doesn't restart the loop; a person removes the label to hand it back. A pull request with no record yet is read as before: one the persona has reviewed, keyed `pr-<n>-review-<count>`, until a later release drops that fallback.

**As the reviewer App** (`app:reviewer` in `reviewers:`), which GitHub can't ask, asking again records `review-asked-again` and requests no one. The App's new head asks it instead: green CI and no `chernabog review` check from the App on that head. The recheck reports on that head's own check, as the first review does. A person who adds `chernabog:review` to a head the App has reviewed asks for a review from scratch, which is `review`'s, not a recheck.

**Runs as** a persona with a seat in the [reviewer pool](/chernabog/work/flows/#the-reviewer-pool): a login under `github:` in machine config that the repo's `reviewers:` list. Run as the implicit account, or as a login outside the pool, it starts nothing, and `chernabog status` shows `NotInReviewerPool` with the fix.

**Ends with** an approval, which merges an `auto:ship` pull request the way [`review`](/chernabog/recipes/review/) does, or the pull request handed to a person with `auto:needs-human`.

## Its steps

1. `PullRequest.specGuard` — a pull request that changes a behavior spec goes to a person, unreviewed, as in [`review`](/chernabog/recipes/review/).
1. `Review.latestOwnReview` — the persona's latest review of the pull request, as the pull request's record keeps it: the head it saw, its round and its session. Without one to resume, such as when another reviewer reviewed it last, it reviews afresh, as `review` does. Editing or deleting the review's comment changes nothing here.
2. `reviewRounds` caps the re-reviews of one pull request, 1 by default: past it, `PullRequest.handToPerson` hands the pull request to a person without reviewing.
3. `Review.recheck` — resumes the session of its own review with the change since, and posts its review.
4. `Review.doneReviewing`, then `PullRequest.comment` — lists which findings are remediated and which are still open.
5. An approval merges on the automated path, as `review` does: a merge GitHub refuses because the pull request conflicts with its base is left for [`resolve-conflicts`](/chernabog/recipes/resolve-conflicts/), and any other refusal goes to a person. Changes requested again hand the pull request to a person.

A repo that baked `re-review` before this keeps handing a conflicting approval to a person until it brings the change over: `chernabog recipes diff re-review` shows it.

## Holding merges on a red base

With `holdMergesOnBrokenBase: true` in `config.yaml`'s `settings:`, an approved `auto:ship` pull request whose base branch's CI is red is held rather than merged or handed to a person. `PullRequest.mergeHolding` holds the merge: `PullRequest.holdWhileBaseRed` comments on the pull request, with a marker naming the run, records the pull request's phase as `merge-held`, and parks, which ends the run; its step shows `holding merge: CI failing on main`. The trigger offers the pull request again from its record (`PullRequest.heldMerges`) once the newest completed push runs on the base are no longer red, and a new run takes the merge up, looks again and merges with `PullRequest.merge`'s usual checks. The fix for a [`post-merge`](/chernabog/recipes/post-merge/) follow-up is never held. If the base turns red again between that look and the merge, the merge holds again rather than going to a person. The hold comes before the merge's other checks, so a pull request that would be refused anyway, for red checks on its head or a review that no longer stands, waits out the red base first and goes to a person once the base is green. `mergeHoldTimeout` caps the wait; past it, the pull request goes to a person. A repo that baked this recipe before brings the change over with `chernabog recipes update`.
