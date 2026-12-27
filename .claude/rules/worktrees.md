---
paths:
  - "src/main/git/land.ts"
  - "src/main/git/try-merge.ts"
  - "src/main/git-ops.ts"
  - "src/shared/own-worktree.ts"
  - "src/shared/shell.ts"
  - "src/renderer/land.ts"
  - "src/renderer/git/LandSheet.tsx"
  - "src/renderer/session-worktree.ts"
---

# Worktrees and Land: pitfalls

- `git merge-tree` runs the merge drivers configured, which are programs free to write where they like: a merge tried
  apart (`git/try-merge.ts`) makes each one fail through `GIT_CONFIG_*`, and its file reads as a conflict.
- git replaces a file it ignores without a word, where a merge puts its own: what is on the disk there is looked at
  before a merge, not only what `git status` lists.
- `git merge --abort` takes away whatever is staged, in the merge's own files too: only while the index still holds
  exactly what the trial said it would (path, mode and blob).
- `git worktree remove` deletes the files git ignores, and those changed under `--skip-worktree` or
  `--assume-unchanged`, without a word: they are named first. It refuses a worktree with submodules checked out only once
  asked, so that is read before a session is closed for it.
- On Windows `git worktree remove` goes through a junction and empties the other side (git before 2.54), or stops at it
  and leaves the folder there, with exit 0 (2.54 and later): a link that leads out of the worktree keeps it.
- A test on real folders calls `useMachinePlatform()` at its top: without it the app writes paths the macOS way on
  Windows too, and git's never match them.
- In a submodule `git worktree list` names the repository's folder inside the superproject's `.git` as the main checkout:
  `listWorktrees` (`git/history.ts`) asks for the real one.
- Shells ignore `set -e` in whatever stands before `&&`: a worktree's set-up that uses it runs in a subshell, its result
  read after it (`afterSetUp`, `src/shared/shell.ts`). `tests/integration/set-up-shell.test.ts` runs the forms in zsh and
  bash.
