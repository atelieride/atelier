---
paths:
  - "src/main/remote/**"
  - "src/renderer/iphone/**"
  - "src/shared/conversation/**"
  - "src/shared/remote.ts"
  - "tests/e2e/iphone*"
---

# iPhone access

- Off by default (`remoteAccess`). Atelier dials out to a relay and never listens: `relay-link.ts` holds the only
  WebSocket. Each paired phone talks to it end to end over Noise (`noise.ts`: X25519, AES-256-GCM, SHA-256), so the
  relay forwards bytes it cannot read.
- Pairing by a 12-symbol code or its QR (`code.ts`, `pairing.ts`, confirmed with Allow in the app), keys through the
  secret store (`identity.ts`), paired phones in `ATELIER_HOME/remote/devices.json`, sessions and terminals for the
  phone in `remote-hub.ts` (the last view to attach, resize or type owns a terminal's size; an attach with `fit`
  leaves it to a window showing that Claude session until the phone types), the rows' text and sections in `rows.ts`,
  push notifications in `push*.ts`, Allow reading the dialog from the screen in `prompt.ts`.
- Each session's background items and wake-ups ride in the state (`state.ts`); what fills its context is asked on
  demand, Context Usage's private copy cut to names and token counts in `context.ts` (two sessions analysed at once
  for all phones).
- A project's changes, read-only, in `changes.ts`: counts in the state, files as Changes builds its rows by opaque
  keys (never a path from the phone), one file's hunks from HEAD's side (`git show`, its size asked first) and the
  disk's (`readChangeFile`: no link, no folder leading out, the opened file the one looked at), 1 MiB a side.
- A Claude session followed as a conversation with no terminal attached: read from its transcript in
  `conversations.ts` (`src/shared/conversation/`, secrets redacted), its dialogs read and answered with their own keys
  in `dialog.ts`, interrupts and choices typed after a fresh read of the screen in `conversation-requests.ts`, prompts
  in `prompt-outbox.ts` (one sent while Claude works waits there, every phone's in order, and goes once a read shows
  Claude idle).
- A phone's images (`images.ts`): png or jpeg checked by signature, kept in the pasted-images folder, named to the
  phone by a reference bound to its channel and terminal, taken while a prompt or a paste carries it; each pasted
  alone into Claude's prompt until its `[Image #N]` shows, then the text.
- Each project's sidebar arrangement (`ATELIER_HOME/remote/layouts.json`, `layouts.ts`) comes from its window
  (`src/renderer/iphone/layout-sync.ts`); a phone's new, renamed or closed workspaces and activities, and rows moved
  into them, go through `places.ts` to that window (`src/renderer/iphone/phone-places.ts`, which opens it when it is
  closed); the windows a phone opens or closes go through `phone-windows.ts` (a close decided by the phone's answer
  through `CloseGuard.decideFor`, never asked here, refused while a window of the project has unsaved files).
- UI in `src/renderer/iphone/`.
- A beta for selected users: Settings › iPhone and the pairing sheet say so (Beta chip, note). Not offered in the live
  demo (`window.atelier.remote.offered` is false in the demo's bridge; its menu leaves Pair iPhone… out): keep it so
  until the iPhone app is public.

## Pitfalls

- iPhone-only renderer code (the settings section, the pairing sheet, `access-on.ts` with what a window does for the
  phones, the marks' CSS and the phones' model names) loads with `import()`/`lazy()`: in the first bundle it would push
  the live demo over its first-paint budget (`tests/integration/demo-build.test.ts`).
- A setting a paired phone shows must also be in `src/main/index.ts`'s condition for `remote.settingsChanged()` (the
  look's are `LOOK_SETTINGS`): left out, a change to it never reaches the phone.
- Electron's crypto is BoringSSL, not Node's OpenSSL: a cipher `node:crypto` has under vitest can be missing in the
  app (`chacha20-poly1305` through `createCipheriv` is). Main-process crypto is proven inside Electron too
  (`tests/integration/remote-crypto-electron.test.ts`).
- A view that draws a terminal at a size other than its program's breaks the shell's redraws (zsh moves up by the
  rows its prompt took at the program's width) and wipes output: while a phone owns a terminal's size, the window
  draws it at the phone's size.
- TerminalHub knows a terminal's size only once a view gave it one in this run (`sizeOf`): a tab not shown since
  Atelier started, or any terminal after atelierd reconnected with no owner, has none. A phone's fitted attach then
  takes the size, so its snapshot names the size the screen was drawn at. A phone's `input` takes the size only when
  it types something (`typesSomething`): the phone sends `resize` before its other keys.
- Claude Code's selection lists take a digit as the choice: answering from the phone presses the digit of the option
  labelled "Yes", read from the screen, never Enter (a moved cursor would pick another row). Enter goes only into a
  field a fresh read shows holding exactly the phone's text, and after a phone's prompt only while Claude is idle (one
  sent while Claude works waits on the computer until then): a permission request drawn mid-turn takes an Enter as its
  "Yes".
- Claude Code draws in its prompt box and in its fields words nobody typed: a placeholder, a prompt it suggests, the
  arguments a slash command may take. They are dim in its dark themes and a grey in the light ones, their first letter
  under the cursor inverse and neither; what is typed has the terminal's own colour, whatever the theme
  (`undimmed` in `screenView`). An Enter is proven by all the box shows (`promptHolds`): a hint taken for nothing could
  be a draft.
- Claude Code changes how it draws its dialogs from one version to the next: `tests/fixtures/claude-<version>/` keeps
  its own screens, each version's beside the others', and their README says what changed. Record the new ones
  (`scripts/claude-capture-fixtures.mjs`) before touching the readers.
