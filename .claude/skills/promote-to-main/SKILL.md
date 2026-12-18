---
name: promote-to-main
description: Use when a feature was built and confirmed on a personal or experimental branch (one carrying commits that must never reach main, such as todo-plugin) and should now land on main, with the personal branch replayed on top of the new main afterwards. Triggers on "backport this to main", "put it on main instead", "move this feature to main and rebase my branch", "land it on main and replay my work".
---

# Promote a feature to main, then replay the personal branch

A personal branch carries commits that stay off main (marked `(personal)` or
`experiment` in their subject, or named so by the person). A feature built and
tested on top of them moves to main on its own; the personal commits are then
replayed on the new main, so the branch keeps both.

The person asking for this is asking to commit and push main. It is not a
request to push the personal branch: after the rebase it has diverged from its
remote, and only the person decides whether to force-push it.

## Steps

1. **Look before moving anything.**
   ```
   git fetch origin
   git status -sb                      # uncommitted feature work? behind its remote?
   git log --oneline main..HEAD        # the personal commits (and the feature, if committed)
   git log --oneline HEAD..@{upstream} # commits on the remote personal branch you don't have
   ```
   Commits on the remote personal branch that the local one lacks are the
   person's to explain: name them in the report, and leave them alone. Never
   pull them in or push over them.

2. **Commit the feature on the personal branch**, as one commit `F` holding
   only the feature's files, with the repo's usual message and version-bump
   conventions (CHANGELOG entry, plugin version). Note `F`'s sha and the sha of
   the last personal commit, `P`.

3. **Cherry-pick onto main.**
   ```
   git checkout main && git pull --ff-only
   git cherry-pick F
   ```
   On a conflict, keep main's side of every hunk the personal commits wrote and
   the feature's side of the rest: the feature, without the personal code.

4. **Prove main has no personal code and still works.** Grep the touched
   files for identifiers only the personal commits introduce (constants, state
   keys, README sections they added): every count must be 0. Then run the
   project's own checks on main: its tests, type-check and validators. Main
   runs fewer tests than the personal branch where the personal commits added
   some; say so rather than report it as a loss.

5. **Push main** (`git push origin main`), and record its new sha `M`.

6. **Replay the personal commits on the new main**, dropping the personal
   branch's own copy of the feature, which main now holds:
   ```
   git checkout <personal-branch>
   git reset --hard P        # F is safe: it is on main as M, and in the reflog
   git rebase main
   ```
   Rebasing with `F` still on the branch replays it a second time against its
   own copy, and that conflicts wherever the cherry-pick's context differed.

7. **Prove nothing was lost.** `git diff F HEAD --stat` must print nothing:
   the rebased branch's files are the same as before the move. Run the checks
   again on the personal branch.

8. **Report**: main's new commit and that it was pushed; the rebased branch
   and that it was not pushed (it now differs from its remote, so pushing it
   needs a force-push, which the person decides on); any commits found only on
   the remote personal branch in step 1; any check that could not run.

## Common mistakes

| Mistake | Effect |
| --- | --- |
| Cherry-picking with the feature still uncommitted, via stash | Conflicts mix stash and personal hunks with nothing to go back to |
| Rebasing the personal branch with `F` still on it | A second, conflicting copy of the feature |
| Trusting a clean cherry-pick | A clean apply can still carry a personal hunk the feature's context touched: grep for it |
| Force-pushing the personal branch "to finish the job" | Overwrites remote-only commits; not what was asked |
| Making a scratch branch or worktree for the move | Neither is needed; the person's rules forbid ones they didn't ask for |
