---
paths:
  - "src/daemon/**"
  - "src/renderer/terminal/**"
  - "src/main/terminal-*.ts"
  - "src/main/typed-ahead.ts"
  - "src/main/sleep.ts"
  - "src/shared/sleep.ts"
  - "native/atelier-pty-host.c"
---

# Terminals and atelierd: pitfalls

- A Dock/⌥⌘Esc force quit ends the app's whole **coalition**, and a process inherits its parent's: everything started
  from a terminal shared one with atelierd, so force-quitting a Chrome started there killed every session. Only
  launchd makes coalitions: atelierd and each terminal are launchd jobs. Their plists need `ProcessType Interactive`
  (left out, launchd throttles CPU/IO: priority 20 instead of 31), and a session job must **start as Atelier's
  executable** (pty-host.js, then execve to the native host): a job's first image is its TCC responsible process, and
  a bare binary loses Atelier's grants (Documents denied silently).
- Claude Code (full-screen) scrolls one line per wheel event; xterm.js sent one event per gesture → we emit one per
  line (`terminal/wheel.ts`). On Windows it takes an event for three lines and speeds up as they come closer (a
  touchpad's scroll went 25 lines an event): atelierd starts it there with `CLAUDE_CODE_SCROLL_SPEED=1` and the
  acceleration off, unless the user's settings say otherwise, and a mouse's notch is worth Windows' own lines.
- Shift+Enter → `ESC CR` only when Claude is in front (not in vim/editors); F1 and Enter-to-transcribe are captured at
  window level before xterm.
- xterm's cells are not one size. The WebGL renderer draws them on whole device pixels (a 7.8 px character takes 7 px
  at 1×, 7.5 px at 2×); the DOM renderer, which takes over for good once a lost WebGL context is not back in 3 s, at
  the character's own width. A terminal fitted before such a change ran past its pane, under the Second sidebar:
  `TerminalView` fits it again when xterm's screen changes size with the same columns and rows. Never "until a fit
  changes nothing": the DOM renderer rounds the columns' whole width to a px, so a cell's width depends on how many
  there are, and at some pane widths (14 px font, 496 px of room) each fit undoes the one before. e2e pages get the DOM renderer
  (`navigator.webdriver`): a spec about the WebGL one says it is no automated page before its terminal is made
  (`terminal-cells.spec.ts`).
- A terminal's WebGL renderer holds ~50 MB of GPU memory, hidden or not, and Chromium keeps 16 of their contexts in a
  page: only the terminals on screen have one, and the one just left (`terminal/webgl-pool.ts`). `addon.dispose()` alone
  frees nothing for minutes: the context is lost on purpose (`WEBGL_lose_context`). Read that memory with `top`'s MEM on
  the GPU process; `getAppMetrics()` doesn't count it.
- A sleeping session has no process: atelierd drops what is written to it, so whatever types into a session goes through
  the hub, which wakes it and keeps the text until a read of the screen shows Claude's empty prompt (`typed-ahead.ts`).
  An Enter sent earlier would answer whatever dialog the resume opened. Code that reads `foreground` or `pid` to tell
  whether a session is alive must look at `asleep` first.
- The shell of a session being woken may ask something before its Claude is there (zsh's own update, a passphrase), and
  nothing reaches it but what goes through `asleep.asking`. The shell in front says neither that it asks nor that it is
  slow: a question leaves its line open, news of what its startup files do ends it; and only a shell that says when it is at
  its prompt (`marksPrompt`) can be told from one that waits there: Atelier's zsh and PowerShell. Any other (bash or fish on
  a Mac; Git Bash, cmd, WSL) is typed its command once it is quiet, which a question there takes for its answer. ⌃C at a
  question may end all of the startup files, the integration with them: `.zshenv` itself has to say then that the prompt is
  there (`_atelier_stopped`); where not even that is left, the marking of pastes tells it (`atItsPrompt`). A prompt drawn
  before the startup files are over (an instant one) leaves a line open too: three seconds of quiet behind it read as a
  question. The list of hooks is the person's: change it with `add-zsh-hook`, as `${precmd_functions:#…}` is its first
  element alone under `ksh_arrays`.
- What is typed to wake a session may still be coming when something is asked there: those keys aren't the answer
  (`MID_WORD_MS` in `sleep.ts`).
- A scheduled prompt is a paste, then an Enter up to 2 s later: a request drawn in between would be answered by that Enter
  (`ScheduleBook.pump` looks for one right before it, and holds the Enter until the answer).
- atelierd only resumes a session with a UUID session id: e2e that resume need `ATELIER_FAKE_UUID_SESSIONS=1`.
- A hook event a Claude Code doesn't know opens a warning dialog at every start. The newer ones go in a settings file of
  their own (`claude-settings-newer.json`), which the `claude` function picks by the version in the binary's path: any
  event added later goes the same way.
