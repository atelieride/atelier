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
  - "tests/support/pasted.ts"
---

# The chat: its parts and their pitfalls

A Claude session shown as a conversation instead of its terminal, which runs on behind it. Off by default (the setting
`chatView`, with no row in Settings yet), and then nothing of it is read, written, started or asked: main's parts are put
together in `start.ts`, whose test holds that. Not offered in the live demo.

- **What was said** comes from the session's transcript. A thread of main reads it (`src/main/chat/worker.ts`: `file.ts`
  a page at a time from the end, `aside.ts` the agents' own files), a pure model makes turns out of its lines
  (`src/shared/chat/model.ts`), and `hub.ts` tells each window what changes. A window takes nothing with a number it has
  had: what takes time to read gets its number once it is read.
- **What is being said** comes from the bridge: a plugin of Claude Code's (`plugin.ts`, `plugin/register.js`) that the
  sessions Atelier starts are given with `--plugin-dir` (`loading.ts`, `book.ts`). It speaks on a line of its own to
  `bridge.ts`, through macOS's `nc` or, on Windows, `native/atelier-line.c`; it starts neither before it has seen that
  somebody listens (`sock.ts`: the socket itself, a file beside a pipe). `src/shared/chat/live.ts` puts the two together:
  a live piece stays until its row comes from the transcript, which always wins, and at most ten seconds past its end. What
  Claude is at is read from `atHand(live)`, never from all the pieces still waiting; `changesAt` says when time alone
  changes what is drawn.
- **Who said it**: a line's `origin` says whether a person typed it (`src/shared/conversation/typed.ts`, the phone's and
  the Recap's too). Its words don't: people write tags and quote Claude Code's own messages.
- **What is sent** goes through Claude's own box, as a person would type it. `hand.ts` has the terminal to itself for that,
  under the lock phones and the voice type with, and has the bridge hold the session's permission checks meanwhile: no
  request opens under a key. `box.ts` puts what a person left in the box aside, the text in its place, reads it back, and
  puts the other back; `send.ts` tells the bridge what is to go in, presses one Enter and hears what came of it: anything
  else is stopped, and what isn't known to have gone in is never sent again by itself. `stop.ts` stops Claude with an Esc,
  once it has taken back what waits in line, and `mode.ts` goes from one mode to the next until Claude Code names the one
  wanted. Keys are typed by `Held.type` alone, which looks first whether something is open there; only an Esc that stops
  goes whatever is (`Held.escape`): it lets nothing happen. What the bridge may be asked is a closed list (`orders.ts`).
- **What waits** is one list in main (`pending.ts`), and nobody else sends anything. A message is in it from when a window
  hands it over until the turn or the row it became is read (`became.ts`), and both are told in one event: it is never there
  twice, nor nowhere. What Claude Code has in line is read from the transcript (`src/shared/chat/queue.ts`). What can't go
  in waits here and says for what (an answer, a menu, a scheduled prompt, Claude's rest), those written after it behind it;
  what somebody stopped, or didn't go in at its turn, is the person's again and never goes by itself. It is kept with its
  words for after a restart (`waiting.json`).
- **Claude Code's line ends with it.** `pending.bridge` hears of another process (its bridge has no secret to show), and
  `#ended` of none for five seconds: what was in line is the person's again, whatever the transcript still says. After a
  `/clear` or a `/resume` the same one goes on with its line, and some of it may have gone in with the conversation
  before: the hub reads that to its end first (`'before'`), for half a second at most while the command that led
  elsewhere is still said to be in line. A transcript read afresh doesn't tell of what left the line long ago; a rest of
  thirty seconds does (`HOOK_MS`: so long may a hook look at a prompt before any row has it).
- **What is kept on the disk** (`book.ts`, `pictures.ts`) is written in the background and a terminal at a time: main is
  never held. What can wait in one has its limits (`MOST_…` in `src/shared/chat/pending.ts`). What an earlier Atelier
  left is looked through once, when the terminals are known, with the chat off too.
- **Without a bridge**, or with one that only tells, `unseen.ts` types as for a phone (`src/main/session-control/`), by what
  the screen shows and behind what phones have waiting there. What it typed and couldn't send stays in the terminal's box.
- **What Claude asks** comes by a hook of the same plugin, each request on a line of its own (`asks.ts`), held until it is
  answered: what is said on that line is what the hook prints, and nothing but an answer is ever said there. A line let go
  leaves the request in the terminal, where it was all along: that is what is done with one that isn't understood, isn't
  waited for within a second, or is an agent's, and with all of them when Atelier quits. `request.ts` says what a card
  shows of one, all of it, and what each answer prints. It is over when Claude Code waits no more, when its call has its
  result, or with its line; who answered elsewhere is read from the phones' and the voice's own book (`AnswerBook.last`).
- **Who let a call go** is on its row. The transcript tells it of what is typed in the terminal; an answer on a request's
  line reads there as a hook's, so `answered.ts` keeps which call had which answer, from where and when, and no word of
  either (`answers.json`). The model puts the two together (`answers`), and what the transcript tells always counts more.
- **Its cards** (`src/renderer/chat/cards/`) are over the field, one at a time, in the terminal's order. A card takes a
  key only with the keyboard on it, which it never takes by itself, and nothing for half a second after it comes, says
  something else, was under the terminal's sheet or moves under the pointer: what counts is when a press began
  (`hearing.ts`). A key answers as it is let go, so one held down reaches neither the next card nor the terminal. Its
  figures are those of the terminal's dialogs, 3 for the no, and no more than those (`byFigure`). All of what is allowed
  is in its box, as it is run, with a mark for each character that hides (`shown.ts`): what isn't all there can't be
  allowed from here (`held`). What is written in a card and an answer on its way are kept in `answers.ts`, outside React:
  when a request is over elsewhere they stay behind, in a card that says where. One that loses its line while its card is
  open has the choices of the terminal's dialog from then on, which may be fewer (`wordless`, a plan's `then`): words it
  has no answer for any more stay in sight, for the field. A new button of a card is a `Press`, which hears by the same
  rules. What is marked on a question's page is what is sent (`picks.ts`). A plan is drawn as a document with all of it
  open (`whole`), unless a part of it would be out of sight even so (`hides.ts`): it is shown as it is written. Claude
  Code may go on in another mode than the one a plan was approved into, and says nothing of it: the two are compared a
  moment later. The usage limit's card (`pause.ts`) is about the wait of Claude Code itself (`session.limitPause`): turned
  off, its hooks tell of it late or never, so `answers.limits` keeps it, for that one limit.
- **What is written** is in the field (`src/renderer/chat/dock/`), and by terminal in `draft.ts`: outside React, so that a
  key draws the field and nothing else, saved, and the same in every window. The words of all are saved first, then how
  pictures look; one that has no room is told of as that, or the other windows would take it for sent. `sending.ts` hands it
  to main and brings back what didn't go in or is taken back; what it says over the field is of the draft that is there, and
  over for good once that is another. What Atelier adds to a session (`addToPrompt`: a selection, a review, a task, dictated
  words) lands there while the chat is in front (`adding.ts`), and is typed again by the field once that has the keyboard,
  for ⌘Z to take it away; whoever wants it sent asks where it went.
- **What is given to the field and is no text** (`given.ts`), pasted, dropped anywhere on the chat or chosen: a picture goes
  with the message, by its path; any other file is named in it, as that very file and not a worktree's copy of it. A picture
  with no path, or with one no message can carry, becomes a file of Atelier's first (`src/main/chat/pictures.ts`), and a
  message waits for that (`drafts.expects`). How it looks (`small.ts`) comes later still: `alike` says whether a draft is
  the same one. In a line for the shell each is a path, quoted as every shell that may run it reads it (`quoted.ts`).
- **What was pasted** is told to Claude as pasted, as from the terminal, and what the person wrote as that: `pastes.ts` knows
  which words were, for as long as nobody changes them, and `box.ts` puts those between the others as a paste (`partsOf`):
  only what Claude Code would fold (`folds`), it takes any other for words. In the transcript it is between tags, which
  `pastedIn` (`src/shared/prompt-text.ts`) takes off again, and says where. A long one is a word that opens, everywhere.
  Copied out of a field it is whole on the clipboard, and stands in another field as it stood in that one: `copies.ts`
  remembers how that was. The clipboard doesn't say it: a web page could write that as well, for the person's own words.
- **What the field offers** (`dock/Menu.tsx`) after a slash is what the session can be told to do, as its bridge lists it;
  with no bridge, Claude Code's own commands and those in the person's and the project's files, a list that isn't `whole`
  (`src/main/chat/commands.ts`). After an @, the project's files and folders, named from where the session is (`places.ts`).
  `known.ts` asks main, `suggest.ts` says what is being written and ranks. The files are named and ranked a bit at a time,
  once the letter is drawn (`bits.ts`), or a letter would wait for all of them; main's list of them comes in one go, so a
  newer one is asked for between the letters. Only a name the session has is typed as a command, and as the session writes
  it: main asks again right before.
- **The mode** in the field (`dock/ModePill.tsx`, `dock/modes.ts`) is the one Claude Code says it is in; without a bridge the
  one of Claude's last step, which can't be changed there. A window hears of the modes on the way a little after main's
  answer: none of those is shown (`sending.changing`). What is sent meanwhile goes once the chosen one is there, or stays in
  the field; a change that stops half way says by name where it left the session.
- **The terminal over the chat** (`PeekSheet.tsx`) is for what only Claude Code draws: its panels and menus, and what it asks
  with every choice. It is the terminal itself, in its own slot and at its own size, moved and cut to the rows where that is
  drawn (`panel.ts`): atelierd is told nothing, and nothing is drawn at another width. `peek.ts` says when it comes by itself
  (only for what was just done in the chat, with nobody writing on), what it is up for and when it goes; for anything else
  the line over the field has a button. Meanwhile the chat is `inert` and the keyboard the terminal's: what gives the chat
  the keyboard asks `toPeek` first. Closed, it closes the panel too, with an Esc of main's (`close.ts`), each after a look at
  the screen: never what Claude asks. While the keyboard changes hands a key was meant for who had it, and does nothing
  (`stray.ts`): any for half a second as the terminal comes up, Enter and Esc as it goes. A test that presses one waits for
  that (`settled` in `chat-peek.spec.ts`).
- **What is done to a session from around its chat** (the Session panel's commands and its next mode, Restart, Continue on
  Phone) goes through the chat while that is in front: `throughChat` (`mount.tsx`) gives it to `around.ts`, which sends a
  command as the field does, and the chat stays. Restart has main end Claude (`leave.ts`): now or not at all, it never waits
  in line. With the terminal in front all of it is typed there, with no look, as it always was.
- **The page** (`src/renderer/chat/`) loads when the chat is on. Of it the app's first bundle has `faces.ts`, `mount.tsx`
  and `slice.ts` alone (`tests/integration/first-bundle.test.ts`); the live demo has stand-ins for the last two
  (`src/demo/stubs/`).

## Checks

- `npm run check:claude`: the bridge, and what is sent, with the real Claude Code, in a made-up home with a scripted model.
  After a change to `plugin/` or to what types in the terminal, and for each new Claude Code (`CLAUDE_BIN` names another).
  The unit tests' box (`tests/support/chat-box.ts`) does what was seen there: what it is taught is proved there first. The
  e2e that write have the same one, behind the app's own line (`launch({ box: true })`, `t.box`).
  `tests/claude/chat.ts` puts main's parts together as the app does; `claude.ts` has the single ones.
- `tests/e2e/chat-real.manual.ts`: the whole app with the real Claude Code, on the Mac and on Windows. The other specs
  have a fake one, and run on the Mac only. A hidden window of a computer nobody is at draws a frame only for a picture:
  the first shows every animation at its beginning.
- A file in an e2e comes from `hand` (`chat-app.ts`): one made by the page has no path.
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
- It reads a module before it runs it, and wants `$` given only to functions called by their name: one call through a table
  and it refuses the whole module.
- It takes some words for commands: `exit`, `quit`, `:q`, `:wq` alone, and any text that begins with the name of a command it
  has, whatever blanks come first. At rest the bridge stops them; in line, behind Claude's work, nobody would when their
  turn comes.
- A command with words after it is known by its exact name only: in another case, or by another name it goes by, it is
  unknown. Of several with one name the first it lists runs (a skill before a command, the person's before the project's and
  its own).
- A file's name is attached with its `@` as it is when it has no blank and ends in a letter or a digit; any other only in
  quotes, one with a quote mark in it only without. What isn't there stays words, and nothing says so.
- A picture is taken by its path, whatever that is, but for one with a backslash on macOS. Behind a command's name it goes
  along with a command that has a prompt for Claude (the person's own, a skill, `/init`); any other loses it without a word
  (`alone`), and with the picture first none of it is a command.
- A paste of more than two breaks or eight hundred letters is folded, and told to the model as pasted, between tags; what
  the bridge puts in the box is typed. What follows the tags begins on a line of its own, and a break at the end of a paste
  isn't told. Behind a slash nothing is told as pasted, and the same text pasted again opens the first. After one with a
  mark of direction in it the first Enter only asks for another: those marks are taken out before.
- A `!` typed or pasted first turns the box to the shell, and is taken off; put there by the bridge it is a word like any
  other. Claude Code runs that line itself: on Windows in Git Bash, in PowerShell where it is set to or finds no Git Bash,
  and never in the shell the terminal has.
- A prompt that the bridge stops comes back in the box by itself; a command doesn't.
- Of a text over ten thousand characters the box shows the two ends, and all of it goes in. An emoji the cut falls in comes
  out broken (one made of several; up to 2.1.345, any): `uncut` in `box.ts` moves the place.
- The box takes what the bridge puts there even while something else has the keys and nothing tells of it: the transcript's
  own view, the search of old prompts, the list under the box, vim's other modes. A sign nobody sees, typed there and read
  back, proves who has them.
- What a terminal has unsent is guessed from the keys it is sent (`src/shared/drafts.ts`), by an atelierd of any age:
  a letter, a paste or an Up begins a draft, only an Enter ends it, and a scheduled prompt or sleep waits for that. Typed as
  the key of its number (`CSI n u`) none of them is one; and a draft the bridge puts back after an Enter counts again only
  with a key of its own (`marks` in `hand.ts`).
- It is stopped by an Esc: what its own interface has for it leaves a running command alive. Suggestions over a draft, vim's
  insert mode or a panel take the first one; two in a moment with no turn to stop open a menu.
- Words, pictures and notices in line go in after the next step of a turn; commands and lines for the shell at its end, one
  at a time. The transcript has a row for what enters the line and one for what leaves it, in one write with what became of
  it; of what is still said to be there when Claude rests, nothing ever goes in.
- At a stop, what is in line goes in at once, in a turn of its own; with none, a prompt Claude had said nothing to comes back
  in the box, if that is empty. A hook that looks at prompts makes both come later, and while agents go on behind it never
  says that it rests.
- A hook that looks at prompts runs before any row is written: what is in line behind a turn is nowhere in the
  transcript until it is over, and between the turn's end and the hook's Claude says that it rests. It has thirty
  seconds, or what its settings say.
- `/exit` ends it at once, also at work: no row says that what was in line never went in, and the transcript still names
  it when the conversation is gone on with. `--resume` keeps the id and the file.
- The transcript is written in pieces, up to a tenth of a second after what they tell of: the last of a conversation
  comes after another has begun, and with it that the command which led there left the line.
- Words behind a `/resume` in line go in before it, with the next step of the turn under way; up to 2.1.351 those behind
  a `/clear` too. With no step to come they go in where it leads, one at a time, and no row there says that they wait.
- Up gives back what is in line: all but the shell's lines at once up to 2.1.351, then one command at a time with the words
  before it, and the shell's last. The transcript tells of a command in line only that there is one.
- The mode's key goes through the modes in order, also the one that allows everything: the checks are held until it is over.
- What it asks is open in its terminal and on the hook's line at once, and the first answer counts. Answered in the terminal,
  or with its turn stopped, nothing closes the line: whoever has it does.
- Reads and fetches made together are asked all at once, each on its line, the lines in any order; the terminal shows them
  one by one, in the order of the calls. When one leaves its place to the next only the end of its call says so.
- An agent's request is neither drawn nor gone on from while its line is held.
- What it suggests to allow from now on isn't always the second choice of its own dialog: for a command that writes outside
  the project the suggestion turns Accept edits on as well, and that choice doesn't. An offer says all that it does, in words
  and by the mode's name (`offersOf`), and an answer names it by that, never by its place. Leave for a folder, or to read
  one, goes with the session, though its dialog says "from this project": nothing of it is written down.
- A plan is approved with what it was given sent back as it came and the mode to go on in: without them a yes does nothing.
  Questions likewise. A no with words goes on by them; one with none stops the turn (`interrupt`). Those words go behind the
  sentence the terminal itself puts before them (`REFUSED`): it is how a No of the person's is told from one of a hook's.
- A dialog is drawn half a second after the last key at the soonest, and takes no key in its own first half second.
- An agent's request is answered by the key of its option, and so is every one where no plugin is loaded: only once the
  dialog in front is found to be that one by what it shows of the call (`screen-asks.ts`), read again just before the key.
  That look comes after what may be there is known, not before: Claude's calls may take long to read (`keyed.ts`).
  Its own rules begin at the first column, and what it is about further in: whatever is drawn in there isn't the dialog's.
  `tests/fixtures/chat/asked.json` has the dialogs as they are drawn: a new kind of them is recorded there first.
- A draft in its box holds a dialog of an agent's: it is drawn over the box, takes no key, and every key goes in the draft.
  Ctrl+S puts the draft aside where the dialog says so. Where it doesn't there is one aside already, and it would be lost.
  Pressed with nothing asked and the box empty, it gives it back.
- After an answer the same dialog may be there again at once, for another call: that the first is over its result says.
- It asks one thing at a time, in the order it came to them. Hooks come late, and in any order: of what they told of before
  the dialog in front, nothing is over while the title of that says that as many ask as are known (`1 of 3`).
- In Auto, and while it plans, not all it asks is told of. A dialog is taken for one that is known only if it can be no
  other: every call of Claude's own is compared, and of agents' no more may ask than are known (`#among` in `asks.ts`).
- Some of what it waits at no hook tells: a menu of Auto's when it can't check, a command in plan mode. That command's
  options have no numbers, and No is the first: a digit does nothing there, and Enter says No. It is the terminal's to
  answer. So is one with no line of its own while a menu of Claude Code's is open over it: that has the keys.
- At a usage limit, signed in to an account, it waits for the reset and goes on by itself. The turn is over by then: only
  the rows under its box say it. An Esc there calls it off, if the box is empty (`limit.ts`).
- When the connection drops before a block is finished, the answer begins again: the same blocks from the first, with no
  new step. After a finished block it doesn't try again: the answer ends there.
- It writes type declarations into a plugin's folder that it may write in. macOS's is read only; Windows' can't be, and
  holds them besides ours.
- With a menu of its own open at its start (a new default it proposes), no hook says so: only the bridge does
  (`dialog open`), and a prompt sent then would answer the menu.
- A panel or a menu is told of (`dialog open`) only at rest. While it works nothing says that one is open: the box doesn't
  answer (`read` → `dialog`), and the screen shows it, down from a line as wide as the terminal at its first column: `▔` in
  the full-screen renderer, in the box's place; `─` in the classic one, over the box while it works. What Claude writes never
  begins at the first column. `tests/fixtures/claude-panels.txt` has them as they were drawn; `check:claude` opens them
  again.
- What it asks while a panel is open is told of at once, but the panel is still what is drawn and what has the keys. By its
  words alone a request isn't known: `/help` has them too. What ends with `esc to close` is a panel (`isAsking`).
- An Esc closes a panel in 60 to 90 ms; the first one in `/config` only goes back a level.
- `/exit` tells nothing when it goes in: the box is cleared and the process ends, sometimes before even that is told. While
  it works it cuts the turn. With something of its own running behind (a shell, an agent) it opens a menu and asks first,
  and that is told of only with a shell.
- `/model` with a name, in a conversation, opens a menu that asks whether to switch: a command isn't one that opens
  something, or one that doesn't, by its name.
- ← in an empty box moves the session to the background, behind a view of all of them, and a daemon of Claude Code's stays
  after it: a check that presses it ends that daemon too.
- Between two conversations of one Claude (`/clear`) there is no session for a moment, with no new process. The new one is
  told a little after the command went in: what is typed before that is refused, its session being another halfway. The
  chat in front of it stays there meanwhile (`holdChats` in `slice.ts`).

## The page

- A turn's rows are direct children of its `article`: what keeps the reading place looks for them there.
- Nothing of the turns already there may change in the frame in which others come above them: the browser's scroll
  anchoring lets go of the place when the style of what it holds on to changes, or of anything it is in.
- When the page gets shorter the browser moves the scroll by itself, and its `scroll` event may come before the
  `ResizeObserver`'s call of the same frame: `follow.ts` leaves that move to the look at the size. So it does when the view
  itself gets smaller or larger (a card comes over the field, the window changes), and in one with no height nobody scrolled.
- A script's scroll undoes the browser's own smooth one, or moves where it ends: a page that a key or the wheel has just set
  going isn't held at its end for a moment (`goes` and `stay` in `follow.ts`).
- `useStick()` gives `isFollowing()` for what runs later: the state of the same name is of the last render.
- The chat takes the keyboard only from its own terminal, or from nobody: a side that comes in front by itself asks
  `mayFaceFocus`, and `coverTerminal` is what sends the terminal's focus to the chat in front of it.
- What is typed by code is undone with ⌘Z only through `document.execCommand`, in the field that has the keyboard: a value
  set any other way ends the undo there was. `insertText` takes a time that grows with the square of the lines (400: 56 ms),
  one more reason for a long paste to be one word there (`pastes.ts`). Inside the `input` event of one, another is refused.
  Its undo selects what it had replaced, and the next letter would take the place of that: `writing.ts` selects nothing.
- Where nothing else takes the keyboard from the field (a click on a row of a list), the page's selection stays in it, and
  takes the caret to the start when code changes the text: the field lets go of it as the keyboard leaves.
- A drag that leaves the window may say nothing of it: it is over the chat for as long as it says so (`drop.ts`).
- A window of one tab is closed by main with no word to its page, neither `pagehide` nor `unload`: what is saved a moment
  later hears `LEAVES` (`popout-move.ts`).
- What is `inert` can't be given the keyboard, and says nothing of it: it is nobody's then.
- When the chat goes by itself with the keyboard in its field (Claude ended), the terminal doesn't take it: what is being
  typed isn't meant for a shell (`leaveKeyboard`).
- What floats at the bottom of a session (the dictation's pill, a scheduled prompt's countdown) stands over the field by a
  CSS anchor: `overDock`. Toasts do too, over the chats at the window's bottom (`--chat-dock-0` and on, one for each pane).
- In a narrow pane a button is its icon alone, with its words in the tip: `Act` (`dock/Act.tsx`).
  `tests/e2e/chat-dock.spec.ts` looks at each of them there, and at the ring of whoever goes by the keyboard.
- `--text-4` is for marks, for the time beside a message and for a button that does nothing now, never for words: too faint to
  read in the light themes (`tests/integration/chat-reads.test.ts` holds the list).
- Turns out of view keep the size they had (`content-visibility: auto`): a layout check draws them all first.
- Code is colored, and files are looked up, only near the view (`near.ts`): a test on them scrolls there first.
