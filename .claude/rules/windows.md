---
paths:
  - "**/*.win32.test.ts"
  - "src/main/win-shell.ts"
  - "native/atelier-*.c"
  - "src/main/procs/**"
  - "src/main/remote/prompt.ts"
  - "src/main/transcript-lines.ts"
  - "scripts/win/**"
---

# Windows: pitfalls

- Node has no `O_NOFOLLOW` on Windows: an open with it follows links there. Transcripts open through `openNoFollow`
  (`src/main/transcript-lines.ts`), which checks the opened file is the named one and not a link.
- On Windows a rename over a file another handle holds open fails with EPERM (a poll or an antivirus scan is enough):
  tests swap a followed file by pointing at a new path, never by renaming over it.
- A folder can't be made read only, and neither it nor what is in it can go while a program runs from it: `rename` it out
  of the way first, all of it or nothing, instead of deleting it file by file.
- atelierd names a terminal's program from its session: `claude` while there is one, else the shell. Before a session's
  first hook, its trust question included, "the shell is in front" says nothing: what runs is in the process tree
  (`src/main/procs/exec.ts`). PowerShell doesn't say when it waits for a command either.
- From a row that fills the width the console goes on to the next with no line break, and xterm takes that one for the rest
  of the row above: a screen read in a terminal wider than its own holds both in one (`src/main/remote/prompt.ts` reads it
  as wide as it is).
- A named pipe has no end for one side alone: a request on it is whole at a newline. Any account can make one under a
  name first: whoever connects checks its owner (`native/atelier-line.c`).
- Playwright's `app.close()` waits for the app's output, which atelierd holds on to: wait for the app's process, end
  atelierd's tree, then wait for the close.
