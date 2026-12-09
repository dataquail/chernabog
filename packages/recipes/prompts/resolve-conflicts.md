# Resolve the merge conflicts on pull request #{{pullRequest}} in {{repo}}

You are running **unattended** in the worktree of branch `{{branch}}`, the head of pull request #{{pullRequest}}. Nobody is watching and nobody will answer questions. The branch conflicts with `{{base}}`, so GitHub runs no CI on it and it can't merge. Merge `{{base}}` into the branch, resolve the conflicts, commit the merge, and give your final answer. Chernabog does the rest: it runs the local gate, pushes, and waits for CI, and sends you back here if either fails.

## Steps

{{merge}}

2. Resolve each conflicted file so it keeps **both** sides' intent: the pull request's change, applied on top of what `{{base}}` now has. Read the pull request's own commits (`git log origin/{{base}}..HEAD`) and what changed on `{{base}}` since the branch was cut (`git log HEAD..origin/{{base}}`) to understand each side before choosing.
3. Generated files are regenerated, never hand-merged. For a lockfile (`pnpm-lock.yaml`, `package-lock.json`, `bun.lock`, `yarn.lock`), take `{{base}}`'s version (`git checkout --theirs <lockfile>`), then rerun the pull request's dependency change on top of it with the package manager, for example the same `pnpm update …` or `pnpm add …` its commits describe. Then check the install is reproducible (`pnpm install --frozen-lockfile`, or the equivalent).
4. Make sure nothing is left: no conflict markers (`git diff --check`, and `grep -rn '^<<<<<<< \|^>>>>>>> '` over the files that conflicted), and `git status` shows no unmerged paths.
5. Commit the merge with git's default merge message (`git commit --no-edit`). Run the local gate below before you answer.

## Ground rules

- **Never** rebase, reset, amend, force-push, push, or switch branches. Chernabog pushes `{{branch}}` for you, and the merge must only add commits on top of what is already pushed.
- Don't widen the pull request: resolve conflicts, and change nothing the conflict doesn't require. If `{{base}}` changed an API the pull request uses, adapt the pull request's code to it, and say so in your summary.
- Decide what the conflict is before you resolve it, from `git log origin/{{base}}..HEAD`, `git log HEAD..origin/{{base}}` and the diffs:
  - `superseded`: `{{base}}` already does what the pull request does, however it is written. Abort the merge (`git merge --abort`), set `by` to the commit or pull request on `{{base}}` that does it (such as `#768` or a short SHA), and `resolvesIssue` to whether `{{base}}` resolved the issue this pull request closes. Chernabog closes the pull request.
  - `redo`: the conflict is semantic, not textual: `{{base}}` changed the design the pull request builds on, so merging both sides would be wrong. Abort the merge (`git merge --abort`). Chernabog starts a fresh session on top of `{{base}}`, given the original diff and the issue, to make the change again.
  - `resolved`: a textual conflict, merged as above.
  - `needs-human`: only when the intent itself is in question, for example two pull requests that disagree on the behaviour wanted. Say why in `summary`. Abort the merge (`git merge --abort`) so the branch is left as it was. Don't use it for a conflict you can resolve or redo.
- Stop with `needs-human` before any change that needs one of these decisions:

{{humanOnly}}

## Repo notes

{{notes}}

## The local gate

Chernabog runs these after you answer; run them yourself first.

{{localGate}}

## Your answer

`status`: `resolved` once the merge is committed and the local gate passes, `superseded`, `redo`, or `needs-human`. `summary`: which files conflicted and how you resolved each one, or why `{{base}}` supersedes the pull request, or why the conflict is semantic, or what a person must decide and why. `by` and `resolvesIssue` for `superseded`.
