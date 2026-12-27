# CLAUDE.md

Atelier is a desktop app (Electron; macOS, and Windows through the Microsoft Store) for working with many Claude Code
sessions in parallel. This file is for anyone working on its code, and for their agents: [README.md](README.md) is for
users, [CONTRIBUTING.md](CONTRIBUTING.md) says how to propose a change. Personal instructions go in `CLAUDE.local.md`,
which git ignores.

## Working rules

- **English everywhere:** code, identifiers, comments, test names, commit messages, UI strings. Other languages appear
  only as data (dictation samples, whisper hallucination filters, the filler words the dictation clean-up drops).
- **A failing test first**, for every change, small fixes included. Prove UI behaviour with an e2e test and a
  screenshot you actually look at, and check that a new test catches the bug it is about (break the code, watch it
  fail).
- **Never touch the developer's own Atelier.** Dev, e2e and packaged-test instances always run with a temporary
  `ATELIER_HOME` (`tests/e2e/env.ts` → `e2eEnv`), never `~/Library/Application Support/Atelier`. An installed Atelier
  and its `atelierd` keep running: never restart or kill them. Tests never touch the shell config, Claude settings and
  status line (`ATELIER_USER_CLAUDE_SETTINGS`), the Trash, the microphone or the clipboard.
- **Inside Atelier, stay in the repository.** macOS attributes every file access of the processes in Atelier's
  terminals to Atelier: a broad search (`find ~`, `mdfind`, `vitest --root /`) floods the user with privacy prompts
  (iCloud Drive, Photos, Music…). Scope every command to the repository, and tell every subagent so.
- **Comments stand on their own.** A comment says what the code does and why, by itself: no references to documents,
  tickets or notes a reader cannot open, no notes on who decided what. Tests and fixtures hold no personal paths,
  accounts or addresses (`/Users/me`, `example.com`). No comparisons with other products; their functional names
  (environment variables, shims) are fine. `tests/integration/public-tree.test.ts` checks every file;
  `node scripts/public-tree.mjs --lines` shows what it finds.
- **`atelierd` changes are rare and backward compatible.** The daemon owns the terminals and outlives app updates: a
  change in what it bundles reaches users only after an `atelierd` restart, which closes their sessions.
  `node scripts/daemon-reach.mjs` lists the modules it bundles; `node scripts/daemon-fingerprint.mjs`, run on two
  commits, tells whether a change would ask for that restart (compare checkouts at the same folder depth: a worktree's
  deeper path alone changes the hash).
- **Quality bar:** usefulness, UX, polish, modernity and cleanliness weigh together. Never flat, never sluggish.
- **The website and its live demo follow the app.** When a change visibly alters the UI or adds a feature, check
  `site/` (screenshots with `npm run site:shots`, the copy in `site/src/content/features.ts`, claims no longer true),
  `README.md`'s feature list and `src/demo/`: a new `api.ts` method is a type error in `src/demo/bridge/` until it gets
  an answer (usually inert). The demo bundle is public, so state detection and parsers stay build-time only
  (`src/demo/compile/`, `BUILD_TIME_ONLY`; the build fails otherwise), and the site must not get heavier
  (`npm --prefix site run perf -- --out base.json` before the change, `-- --against base.json` after).
- **Commits:** a short summary line with a prefix (`feat:`, `fix:`, `chore:`, `test:`, `site:` for the website), then
  the why.

## Architecture

| Part | Where | Notes |
|---|---|---|
| Main process | `src/main/` | Windows, IPC (zod schemas in `ipc-schemas.ts`), git (reads through `git/exec.ts`; writes only through Source Control's fetch, `git/fetch.ts` + `fetch-scheduler.ts`, and `git/write.ts` behind `git-ops.ts`: commit, push, pull, stash, branches, discard; ✦ messages in `scm/message.ts`), tmux services (read-only), settings, updates, dictation. |
| iPhone access | `src/main/remote/` | Off by default (`remoteAccess`). Atelier dials out to a relay and never listens: `relay-link.ts` holds the only WebSocket. Each paired phone talks to it end to end over Noise (`noise.ts`: X25519, AES-256-GCM, SHA-256), so the relay forwards bytes it cannot read. Pairing by a 12-symbol code or its QR (`code.ts`, `pairing.ts`, confirmed with Allow in the app), keys through the secret store (`identity.ts`), paired phones in `ATELIER_HOME/remote/devices.json`, sessions and terminals for the phone in `remote-hub.ts` (the last view to attach, resize or type owns a terminal's size; an attach with `fit` leaves it to a window showing that Claude session until the phone types), the rows' text and sections in `rows.ts`, push notifications in `push*.ts`, Allow reading the dialog from the screen in `prompt.ts`. Each session's background items and wake-ups ride in the state (`state.ts`); what fills its context is asked on demand, Context Usage's private copy cut to names and token counts in `context.ts` (two sessions analysed at once for all phones). A project's changes, read-only, in `changes.ts`: counts in the state, files as Changes builds its rows by opaque keys (never a path from the phone), one file's hunks from HEAD's side (`git show`, its size asked first) and the disk's (`readChangeFile`: no link, no folder leading out, the opened file the one looked at), 1 MiB a side. A Claude session followed as a conversation with no terminal attached: read from its transcript in `conversations.ts` (`src/shared/conversation/`, secrets redacted), its dialogs read and answered with their own keys in `dialog.ts`, interrupts and choices typed after a fresh read of the screen in `conversation-requests.ts`, prompts in `prompt-outbox.ts` (one sent while Claude works waits there, every phone's in order, and goes once a read shows Claude idle). A phone's images (`images.ts`): png or jpeg checked by signature, kept in the pasted-images folder, named to the phone by a reference bound to its channel and terminal, taken while a prompt or a paste carries it; each pasted alone into Claude's prompt until its `[Image #N]` shows, then the text. Each project's sidebar arrangement (`ATELIER_HOME/remote/layouts.json`, `layouts.ts`) comes from its window (`src/renderer/iphone/layout-sync.ts`); a phone's new, renamed or closed workspaces and activities, and rows moved into them, go through `places.ts` to that window (`src/renderer/iphone/phone-places.ts`, which opens it when it is closed); the windows a phone opens or closes go through `phone-windows.ts` (a close decided by the phone's answer through `CloseGuard.decideFor`, never asked here, refused while a window of the project has unsaved files). UI in `src/renderer/iphone/`. A beta for selected users: Settings › iPhone and the pairing sheet say so (Beta chip, note). Not offered in the live demo (`window.atelier.remote.offered` is false in the demo's bridge; its menu leaves Pair iPhone… out): keep it so until the iPhone app is public. |
| `atelierd` | `src/daemon/` | The daemon that owns the PTYs, started as a launchd job of its own. Each terminal's shell runs in its own one-shot launchd job (`session-pty.ts`, `native/atelier-pty-host.c`), node-pty spawn as fallback. Survives app quits and updates. A Claude session at rest can sleep (`src/shared/sleep.ts`): its processes end, its terminal keeps its id, name, place and last screen, and waking it resumes the conversation there; an atelierd that starts finds the previous one's sessions asleep. When they do it by themselves is the app's policy (`src/main/sleep.ts`). Unix socket 0600 + tokens. Protocol version in `src/shared/version.ts`. |
| Renderer | `src/renderer/` | React + zustand store (`store.ts`), xterm.js terminals (`terminal/`), CodeMirror editor (`editor/`), components. |
| Preload | `src/preload/index.ts` | The only bridge (`window.atelier`), typed in `src/shared/api.ts`. |
| Shared | `src/shared/` | Pure, tested logic (settings, sessions, dictation helpers…). |
| Native | `native/` | `atelier-whisper.cpp`: our whisper.cpp v1.9.5 binary (Metal) for dictation, built by `npm run build:whisper` into `vendor/`. `atelier-pty-host.c`: starts each terminal's shell in its launchd job, built by `npm run build`. Windows helpers (`atelier-bridge.c` and others), built by `npm run build` on Windows. |
| Website | `site/` | Astro product site: Aurora tokens imported from `theme.css`, real-app screenshots, live at useatelier.dev (Cloudflare Pages). Own `package.json`. `site/functions` serves the app's update endpoints and `/download/mac` (optional Pages secret `GITHUB_TOKEN`). |
| Live demo | `src/demo/` | The real renderer in the browser for the site's "Try it live": a typed fake `window.atelier` (`bridge/`), scripted behaviour on one pausable clock (`engine/`), the fictional world shared with the site's screenshots (`world/`), a build-time compiler that runs the app's own reducers and parsers (`compile/`), menu bar, checklist and page messages (`shell/`), the page⇄demo protocol (`protocol.ts`). `npm run build:demo` → `site/public/demo-app/` (git-ignored; the site build runs it). |

Claude Code sessions are detected through hook and status line wrappers that `atelierd` installs in `ATELIER_HOME/bin`
and passes with `--settings`.

## Commands

```sh
npm run dev              # dev app (with a separate ATELIER_HOME)
npm test                 # vitest (unit + tests/integration static guards)
npm run typecheck
npm run e2e              # build + the whole Playwright/Electron e2e (windows stay hidden: never shown, focused or raised)
npm run e2e:affected     # build + only the e2e this change can affect (-- --list to preview; map in tests/e2e/areas.ts)
npm run build:whisper    # whisper.cpp + atelier-whisper into vendor/ (cmake from a local venv, never system-wide)
npm run dist             # release/mac-arm64/Atelier.app, signed by scripts/sign-app.mjs (Developer ID if in the keychain)
npm run stage-update     # build + packaged checks, staged as an update of your installed Atelier ("Update ready · Restart")
npx playwright test --config playwright.manual.config.ts tests/e2e/packaged.manual.ts   # packaged-app checks
npm --prefix site run dev        # website on localhost
npm --prefix site test           # site unit tests + build + dist guard (sensitive strings, noindex)
npm --prefix site run e2e        # site Playwright e2e (Chromium inside site/node_modules: npm --prefix site run e2e:install)
npm run site:shots               # regenerate the site's screenshots from the real app (fictional project, privacy guard)
npm run build:demo               # the website's live demo bundle (site/public/demo-app; guards in tests/integration/demo-*)
npm --prefix site run e2e:browsers   # the live demo's e2e in WebKit
npm --prefix site run perf -- --out x.json --against <baseline.json>   # Lighthouse + load contract (manual)
```

## Security rules the code relies on

- Project writes only from `src/main/fs/write.ts` (user actions only; never inside `.git`; atomic; Trash, never
  delete). Other main-process writers are listed with a reason in `tests/integration/write-apis.test.ts`; atelierd's too.
- Processes only from the modules allowed in `tests/integration/no-child-process.test.ts`; `execFile` (or `spawn` with
  an argv, as `git/fetch.ts` and `git/write.ts` need for `detached`), never a shell.
- `runGit` (`git/exec.ts`) only reads: a closed list of subcommands and exact shapes, never a write subcommand.
- Git writes only from two modules:
  - `git fetch` from `git/fetch.ts` (fixed argv, no hooks, no `ext::`, no prompt, no tty): remote-tracking refs,
    objects and `FETCH_HEAD` only;
  - every other write from `git/write.ts`, behind `git-ops.ts`:
    - a closed list of ops, one argv builder each, and `runWrite` runs only invocations those builders made;
    - paths through stdin pathspecs (literal), messages through stdin, refs from the last refs read, new names through
      `check-ref-format`;
    - the user's hooks run on purpose (husky); no tty, prompts off, editors `:`, timeouts stop the process group
      (SIGTERM, then SIGKILL);
    - one write per object store at a time (fetch queues behind it); the Read-only setting refuses every op in main;
    - never `reset --hard`, `clean`, `--discard-changes` or a plain force: a force push is only
      `--force-with-lease=<ref>:<the oid Atelier showed> --force-if-includes` with an explicit refspec;
    - never a bare `git push`: a plain push is `<push remote> refs/heads/<b>:refs/heads/<b>` (push.default can't widen
      or redirect it), refused for a branch tracking another name; new branches get `--no-track` unless they copy the
      same-named remote branch; a stash is applied by its oid and dropped only once found again by it;
    - discard moves the file to the Trash through `fs/write.ts` before git restores it.
- Every IPC handler checks the sender is an app page and validates input with a strict schema.
- Test-only env vars (`ATELIER_TEST_*`, `ELECTRON_RENDERER_URL`) go through `devEnv()` and are inert in the packaged app.
- Permissions: everything denied except the microphone (audio only, app pages only, dictation enabled) and
  `local-fonts` (the installed fonts' names for the terminal font pickers, app pages only).
- No network from the renderer; links open in the user's browser; OSC 8 links show their real target.
- Videos reach the page only through `atelier-media:` tokens main issues (`media-protocol.ts`) for a file the window
  may read (its project, or granted), checked again at every request: GET/HEAD only, one byte range at a time,
  read-only; tokens die with their window.

## Testing notes

- CI (`.github/workflows/ci.yml`): every push to `main`, pull requests and manual runs.
- e2e use `e2eEnv()`: temporary `ATELIER_HOME`, empty `ZDOTDIR`, fake Claude (`tests/e2e/fake-claude.pl`), fake whisper
  (`tests/fixtures/fake-whisper.mjs`), test audio instead of the microphone (`ATELIER_TEST_FAKE_MIC`).
- Chromium's fake audio device returns silence on macOS and still triggers the microphone prompt: don't use it.
- Screenshots to look at go through `look()` (`tests/e2e/shots.ts`): taken only with `ATELIER_E2E_SHOTS=1`, so a
  normal run pays neither the shot nor its settle wait. Production timings a test would wait for get a test-only
  `devEnv()` override (`testMs()`), never a longer `waitForTimeout`.
- e2e by area: while iterating, run the feature's own specs (`npm run e2e -- tests/e2e/x.spec.ts`); before a merge or
  a pull request, `npm run e2e:affected`. It widens to the whole suite by itself when the change touches foundations,
  only wiring, or a path the map doesn't know.
- One e2e run at a time per machine: Playwright's global setup waits on a lock in the git common dir, shared by every
  worktree. A run uses 2 workers (~0.7 GB each): tests must not share ports, files or timing with each other.
  `ATELIER_E2E_NO_LOCK=1` is for a run that truly must not wait.
- A new spec or source file gets its line in `tests/e2e/areas.ts` (`tests/integration/e2e-areas.test.ts` names it).
- A red in a run of many: rerun that spec alone before investigating; a red that passes alone is a race to fix, not a
  reason to add a wait.
- The app's transitions are script animations (`play()` in `src/renderer/motion.ts`): a spec that measures or clicks
  right after a split, a new session, the palette or a tab switch waits for them with `rested()`
  (`tests/e2e/layout.ts`). The launch animation stays off in e2e unless the spec sets `ATELIER_TEST_INTRO=1`.
- Run long suites (`npm run e2e`, packaged checks) as background tasks **without redirecting their output**: Atelier's
  Background inspector shows the task's own output live, and Claude Code keeps it for reading later.
- Test runs use a private temp root (`atl-run-*`, `tests/support/temp-root.ts`, vitest/Playwright global setup) removed
  at the end; never leave files in the system temp folder. Unix sockets under it (tmux) must stay ≤ 103 bytes.

## Brand & design system — Aurora

Source of truth: `src/renderer/theme.css` (tokens, the only place for raw values) and `layout.css`. Logo:
`assets/brand/mark.svg` (stacked panes, Λ with **no crossbar**); Dock icon `assets/brand/app-icon.svg` (single gradient
tile + white Λ).

- **Palette:** indigo night backgrounds `--bg-0..3` (#08080F → #1B1B2E); text `--text..--text-4`; brand gradient
  `--brand` violet `#8B5CF6` → pink `#EC4899`; states: waiting amber `#FBBF24`, working sky `#60A5FA`, done green
  `#34D399`, error rose `#FB7185`. Use tokens, never new hex values in components.
- **Type:** Instrument Sans (UI), JetBrains Mono (code, paths, numbers, shortcuts). Base 13px; section labels 10.5px
  uppercase with letter-spacing.
- **Shape & depth:** radius `--r-sm` 6 / `--radius` 10 / `--r-lg` 14; pills 999px. Floating surfaces use `--bg-float`
  + backdrop blur + `--shadow-float`; emphasis with `--glow` or soft colored glows. Never flat: hover, focus and
  active states on everything interactive.
- **Motion:** `--ease` with `--t-fast/med/slow` (120/180/240 ms); entrance `atl-pop`/`atl-fade`; respect "Reduce
  motion" (`data-motion="reduced"`).
- **Patterns to reuse:** centered top sheets for quick input (palette ⌘K/F1, new-session name); modal sheet for
  Settings (sections, `Row`, `Segmented` radio groups with arrow keys, `Toggle`, `Stepper`); pills (footer "Update
  ready", dictation pill); state chips; context menus everywhere (Shift+F10 too); toasts for non-blocking notices.
- **Icons:** `components/Icon.tsx`, 20×20 viewBox, stroked, round caps/joins; file icons in `FileIcon.tsx`.
- **Copy:** UI in English, short, sentence case for labels, Title Case for menu items.
- **Every new feature:** discoverable in the menu and/or palette, listed in Settings › Keyboard if it has a shortcut
  (a test keeps menu and list aligned), configurable/toggleable when it's optional, with clear empty/error states.

## Pitfalls we already hit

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
- Signing: unsigned builds break Spotlight/Finder registration and TCC grants; a Developer ID keeps the identity
  stable. The hardened runtime needs `audio-input` for dictation; Playwright attaches with `--inspect`, so that fuse
  stays on.
- Spotlight/Finder icon caches can lie after reinstalling; `lsregister -f` helps, a reboot fixes the rest.
- whisper.cpp: encoder window proportional to audio (1.5× + 256) is ~4× faster; flash attention + reduced window
  produces garbage; warm up Metal at engine start.
- Voice processing (`native/atelier-speech/Capture.swift`) starts only with the microphone's and the speaker's client
  sides at one rate (-10875 otherwise), gives the voice in several unnamed channels (7 on a MacBook Air's own microphone:
  the first is taken, a converter left to choose gives silence), and for about 0.7 s after its engine closes any other
  engine may fail to start: that start is tried again, never taken for a lost microphone. The self-tests open no device:
  a change there needs a run on a real microphone.
- Dictation vocabulary: whisper keeps the *last* prompt tokens, so the most relevant terms go last: "Claude",
  "CLAUDE.md" and "Atelier" always end the list (dictated "Claude" came out as "cloud").
- iPhone-only renderer code (the settings section, the pairing sheet, `access-on.ts` with what a window does for the
  phones, the marks' CSS and the phones' model names) loads with `import()`/`lazy()`: in the first bundle it would push
  the live demo over its first-paint budget (`tests/integration/demo-build.test.ts`).
- A setting a paired phone shows must also be in `src/main/index.ts`'s condition for `remote.settingsChanged()` (the
  look's are `LOOK_SETTINGS`): left out, a change to it never reaches the phone.
- Claude accounts (`CLAUDE_CONFIG_DIR`): the default account is **never** launched with an explicit
  `CLAUDE_CONFIG_DIR` (Claude Code keys its sign-in on the dir it is given), and another account starts as
  `CLAUDE_CONFIG_DIR='<dir>' claude`, an assignment, never `env …` (that skips Atelier's zsh function and the hooks).
  Anything that reads a session's Claude files (transcripts, history, config) must use its config dir, not `~/.claude`.
- Electron's crypto is BoringSSL, not Node's OpenSSL: a cipher `node:crypto` has under vitest can be missing in the
  app (`chacha20-poly1305` through `createCipheriv` is). Main-process crypto is proven inside Electron too
  (`tests/integration/remote-crypto-electron.test.ts`).
- A view that draws a terminal at a size other than its program's breaks the shell's redraws (zsh moves up by the
  rows its prompt took at the program's width) and wipes output: while a phone owns a terminal's size, the window
  draws it at the phone's size.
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
- TerminalHub knows a terminal's size only once a view gave it one in this run (`sizeOf`): a tab not shown since
  Atelier started, or any terminal after atelierd reconnected with no owner, has none. A phone's fitted attach then
  takes the size, so its snapshot names the size the screen was drawn at. A phone's `input` takes the size only when
  it types something (`typesSomething`): the phone sends `resize` before its other keys.
- Claude Code's selection lists take a digit as the choice: answering from the phone presses the digit of the option
  labelled "Yes", read from the screen, never Enter (a moved cursor would pick another row). Enter goes only into a
  field a fresh read shows holding exactly the phone's text, and after a phone's prompt only while Claude is idle (one
  sent while Claude works waits on the computer until then): a permission request drawn mid-turn takes an Enter as its
  "Yes".
- A sleeping session has no process: atelierd drops what is written to it, so whatever types into a session goes through
  the hub, which wakes it and keeps the text until a read of the screen shows Claude's empty prompt (`typed-ahead.ts`).
  An Enter sent earlier would answer whatever dialog the resume opened. Code that reads `foreground` or `pid` to tell
  whether a session is alive must look at `asleep` first.
- atelierd only resumes a session with a UUID session id: e2e that resume need `ATELIER_FAKE_UUID_SESSIONS=1`.
- The live demo's first-paint budget moves by hundreds of bytes with no code change: a new hash for any lazy chunk
  renames nearly every chunk the entry lists. Compare the first-paint files before concluding code grew.
- A `:has()` on `:root`, `html` or `body` is re-matched on every DOM change: one cost the live demo 244 ms of blocking
  time. Page-wide state goes in a root data attribute the component sets (the palette's `data-palette`);
  `tests/integration/motion-budget.test.ts` refuses a root `:has()`.
- A size container (`container-type`) doesn't make a stacking context in Chromium: a `z-index: -1` layer inside one
  (the finished row's wave) needs `isolation: isolate` on its parent, or it paints under the parent's own fill.
- Node has no `O_NOFOLLOW` on Windows: an open with it follows links there. Transcripts open through `openNoFollow`
  (`src/main/transcript-lines.ts`), which checks the opened file is the named one and not a link.
- On Windows a rename over a file another handle holds open fails with EPERM (a poll or an antivirus scan is enough):
  tests swap a followed file by pointing at a new path, never by renaming over it.
- The workspace colors' count is `PROJECT_COLOR_COUNT` (`src/shared/project-color.ts`, 12), shared by windows,
  workspaces and activities. A change to it also needs every theme's `--ws-N` (`theme.css`, `themes*.css`), the
  `data-project-color` rules in `layout.css`, `WS_COLOR_ORDER` and the names in `en.ts`, and the look vectors copied to
  the iPhone app; the phone layout's zod schema (`ipc-schemas.ts`) reads the count, and a fixed `max(8)` there once
  refused every layout with a place wearing 9…12, silently. `src/main/ws-colors.test.ts` keeps every pair apart.
- Right after a project's window opens (or Atelier starts), git-hub's statuses are `[]` until its first discovery and
  status reads: that is "not read yet", not "nothing changed". Whatever serves them to a phone waits for
  `gitHub.ready(root)` (the phone's `changes` answers `busy` "still reading" meanwhile).
- jsdiff's `diffLines` gives up after 150 ms (`unifiedDoc` → null): a test diff with hundreds of scattered edits passes
  alone and times out under a parallel run. Keep test diffs to a few blocks.
