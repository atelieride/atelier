---
paths:
  - "**/*.win32.test.ts"
  - "src/main/win-shell.ts"
  - "native/atelier-bridge.c"
  - "src/main/transcript-lines.ts"
  - "scripts/win/**"
---

# Windows: pitfalls

- Node has no `O_NOFOLLOW` on Windows: an open with it follows links there. Transcripts open through `openNoFollow`
  (`src/main/transcript-lines.ts`), which checks the opened file is the named one and not a link.
- On Windows a rename over a file another handle holds open fails with EPERM (a poll or an antivirus scan is enough):
  tests swap a followed file by pointing at a new path, never by renaming over it.
