---
paths:
  - "src/main/chat/**"
  - "src/renderer/chat/**"
  - "src/shared/chat/**"
  - "src/renderer/i18n/chat.ts"
  - "native/atelier-line.c"
  - "tests/claude/**"
  - "tests/e2e/chat*"
  - "tests/support/chat-*"
---

# The chat: its parts and their pitfalls

A Claude session shown as a conversation instead of its terminal, which runs on behind it. Off by default (the setting
`chatView`, with no row in Settings yet), and then nothing of it is read, written, started or asked: main's parts are put
together in `start.ts`, whose test holds that. Not offered in the live demo.

- **What was said** comes from the session's transcript. A thread of main reads it (`src/main/chat/worker.ts`: `file.ts`
  a page at a time from the end, `aside.ts` the agents' own files), a pure model makes turns out of its lines
  (`src/shared/chat/model.ts`), and `hub.ts` tells each window what changes.
- **What is being said** comes from the bridge: a plugin of Claude Code's (`plugin.ts`, `plugin/register.js`) that the
  sessions Atelier starts are given with `--plugin-dir` (`loading.ts`, `book.ts`). It speaks on a line of its own to
  `bridge.ts`, through macOS's `nc` or, on Windows, `native/atelier-line.c`; it starts neither before it has seen that
  somebody listens (`sock.ts`: the socket itself, a file beside a pipe). `src/shared/chat/live.ts` puts the two together:
  a live piece stays until its row comes from the transcript, which always wins, and at most ten seconds past its end. What
  Claude is at is read from `atHand(live)`, never from all the pieces still waiting; `changesAt` says when time alone
  changes what is drawn.
- **Who said it**: a line's `origin` says whether a person typed it (`src/shared/conversation/typed.ts`, the phone's and
  the Recap's too). Its words don't: people write tags and quote Claude Code's own messages.
- **The page** (`src/renderer/chat/`) loads when the chat is on. Only `slice.ts` and `mount.tsx` are in the app's first
  bundle, and the live demo has stand-ins for them (`src/demo/stubs/`).

## Checks

- `npm run check:claude`: the bridge beside the real Claude Code, in a made-up home with a scripted model. After a change
  to `plugin/`, and for each new Claude Code (`CLAUDE_BIN` names another).
- `tests/e2e/chat-real.manual.ts`: the whole app with the real Claude Code, on the Mac and on Windows. The other specs
  have a fake one, and run on the Mac only.
- `ATELIER_CHAT_BUDGET=1` holds `chat-speed.spec.ts` to its real limits, on a computer with nothing else to do.

## The text

- Claude's Markdown is read a piece at a time (`markdown/blocks.ts`): what is over is read and drawn once, down to each item
  of a list and row of a table, and only the last piece again at each word. A text cut anywhere has to read as the whole one
  does: `tests/fixtures/chat/markdown/` is tried at every place.
- A link or a note named before it is said stays as it is written until its address comes (`defs.ts`).
- micromark takes a time that grows with the square of the signs in one paragraph: past two thousand of them they stay as
  written (`isBearable` in `parse.ts`).
- A page begins anywhere in a long turn: a turn read in parts must say what the same turn read at once does (`file.test.ts`
  tries every size).

## Claude Code

- It loads no part of a module that names an event it doesn't know, or that calls `on(…)` through anything else: every
  call is written out, and what `register.js` may use is a closed list (`register.test.ts`).
- The modules of all its plugins run in one thread. When one of them stops it, Claude Code starts it again some twenty
  seconds later: a module is a fresh copy then, `session.start` runs again, and only what it put in `$.state` is left
  (which `/clear` empties). What the bridge needs to be known again is there.
- When the connection drops before a block is finished, the answer begins again: the same blocks from the first, with no
  new step. After a finished block it doesn't try again: the answer ends there.
- It writes type declarations into a plugin's folder that it may write in. macOS's is read only; Windows' can't be, and
  holds them besides ours.
- With a menu of its own open at its start (a new default it proposes), no hook says so: only the bridge does
  (`dialog open`), and a prompt sent then would answer the menu.
- Between two conversations of one Claude (`/clear`) there is no session for a moment, with no new process.

## The page

- A turn's rows are direct children of its `article`: what keeps the reading place looks for them there.
- Nothing of the turns already there may change in the frame in which others come above them: the browser's scroll
  anchoring lets go of the place when the style of what it holds on to changes, or of anything it is in.
- When the page gets shorter the browser moves the scroll by itself, and its `scroll` event may come before the
  `ResizeObserver`'s call of the same frame: `follow.ts` leaves that move to the look at the size.
- `useStick()` gives `isFollowing()` for what runs later: the state of the same name is of the last render.
- The chat takes the keyboard only from its own terminal, or from nobody: a side that comes in front by itself asks
  `mayFaceFocus`, and `coverTerminal` is what sends the terminal's focus to the chat in front of it.
- `--text-4` is for marks and for the time beside a message, never for words: too faint to read in the light themes
  (`tests/integration/chat-reads.test.ts` holds the list).
- Turns out of view keep the size they had (`content-visibility: auto`): a layout check draws them all first.
- Code is colored, and files are looked up, only near the view (`near.ts`): a test on them scrolls there first.
