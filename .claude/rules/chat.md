---
paths:
  - "src/main/chat/**"
  - "src/renderer/chat/**"
  - "src/shared/chat/**"
  - "src/renderer/i18n/chat.ts"
  - "native/atelier-line.c"
  - "src/demo/**/chat*"
  - "tests/claude/**"
  - "tests/e2e/chat*"
  - "tests/support/chat-*"
  - "tests/support/pasted.ts"
---

# The chat: its parts and their pitfalls

A Claude session shown as a conversation instead of its terminal, which runs on behind it. A beta, off by default (the
setting `chatView`, in Settings › Chat), and then nothing of it is read, written, started or asked: main's parts are put
together in `start.ts`, whose test holds that. The live demo has it on: see its bullet below.

- **What was said** comes from the session's transcript. A thread of main reads it (`src/main/chat/worker.ts`: `file.ts`
  a page at a time from the end, `aside.ts` the agents' own files), a pure model makes turns out of its lines
  (`src/shared/chat/model.ts`), and `hub.ts` tells each window what changes. A window takes nothing with a number it has
  had: what takes time to read gets its number once it is read.
- **A turn far from the end** is read with a page around it, not with all that is between (`file.ts` keeps pages with gaps;
  `contents.ts` looks once through what is before the last one for where each turn begins and for what later turns say of
  it). A window has it as `apart`, beside the last turns, which go on being the ones its session is at (`feed.reach`,
  `onPage`); going down it meets them, and is the end again. Nothing on the page may change when turns come at either end.
- **Words are found** in the whole conversation, closed rows too (`src/renderer/chat/find/`). A window looks through the turns
  it has, main's thread through all that came before (`src/main/chat/find.ts`), and both count what `parts.ts` says is in a
  row. Each part has a name, which is its element's `data-part`: words that get a new place on the page need their part
  there, and in `way.ts` what they are behind, or they are counted and never reached. `chat-find.spec.ts` goes to each word
  of every format; `Finder` (`finder.ts`) puts the two counts in one order and knows which one was gone to.
- **The marks beside the page** (`Rail.tsx`, `ticks.ts`) are a conversation's prompts, all of them, on a page or not. A
  window asks for them only while they are drawn, or when a key needs them (`src/renderer/chat/marks.ts`), and drives the
  reading: main tells which prompts changed files a little at a time (`src/main/chat/changes.ts`), each answer with the
  word for the next question. One is green for what the line at the end of a turn says (`stripOf`), far from the end too.
  What a window has of a turn goes before what it was told. `way.ts` is the way from one to the other, and the keys'.
- **What it mentions** (setting `chatMentioned`, on with the chat; `mentionedOn`) is a side view, `mentioned`, and in a
  pop-out a popover behind a button of its bar: the same `MentionedList`. Main's thread reads the whole conversation for it
  (`src/main/chat/mentions.ts`, by what `uses.ts` says each part names) and tells a window only what changed, while
  somebody looks at the list or at its number. The window decides what of it is there (`list.ts`): a name is a file once
  the project has it, those written in many ways are one row, and one from elsewhere is taken at its word. Nothing in the
  list moves by itself: what is new waits behind "N new", but for what comes to an empty list, which comes together; a row
  keeps its place, and its id, though its name stands for another file by then (one not written yet, a name two files have);
  under an open one are the mentions it was opened with. A new part that names things needs its case in `uses.ts`, and its
  place there is the one `data-part` gives it. Going to one (`there.ts`, for whoever comes from outside the chat) waits until
  that chat is on screen, then opens what it is behind as the search does (`find/show.ts`) and marks it for a moment
  (`find/glow.ts`).
- **What is new** since somebody looked (`looks.ts`, `Since.tsx`) is kept by terminal, in the window's storage. The line
  comes while nobody looks (the window without the focus, the chat off the screen, ten minutes with nothing touched), never
  in front of them. The way to the Recap is in the room there is over a line in any case, and nothing is read before a click.
- **What is being said** comes from the bridge: a plugin of Claude Code's (`plugin.ts`, `plugin/register.js`) that the
  sessions Atelier starts are given with `--plugin-dir` (`loading.ts`, `book.ts`). It speaks on a line of its own to
  `bridge.ts`, through macOS's `nc` or, on Windows, `native/atelier-line.c`; it starts neither before it has seen that
  somebody listens (`sock.ts`: the socket itself, a file beside a pipe). A line is let in where the hooks tell the same
  session, and its Claude was started with the whole bridge: by Atelier, or by its person, as its processes show
  (`startedWith`). One that comes back shows the secret it was given. `src/shared/chat/live.ts` puts the two together: a
  live piece stays until its row comes from the transcript, which always wins, and at most ten seconds past its end. What
  Claude is at is read from `atHand(live)`, never from all the pieces still waiting; `changesAt` says when time alone
  changes what is drawn.
- **What Claude writes is seen while it is written** (`LiveWindow.tsx`, `Writing.tsx`): a call's input comes as pieces of
  JSON, of which `telling.ts` tells each text of the first level as it grows (`part`, by field; joined again in `lives.ts`),
  and `written.ts` says which of them is a file, a change or a command. The window is one line until there is something to
  see in it, grows up to a height and keeps what it had while the next step has nothing yet. A call that comes all at once
  (where the API doesn't stream its words) has no parts: its row is all there is.
- **The bridge that goes and comes back**: its line may end in the middle of a session (Claude Code runs all plugins in one
  thread, and ends it if any of them blocks it). A message waits a second for it, then goes in by keys; what is drawn says
  so only after twenty; the log says when a line went, why, and after how long it was back (`bridge.ts`, never a word of
  what it carried).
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
  pictures look; one that has no room is told of as that, or the other windows would take it for sent. `sending.ts` hands
  it to main and brings back what didn't go in or is taken back; what it says over the field is of the draft that is
  there, and over for good once that is another. What Atelier adds to a session (`addToPrompt`: a selection, a review, a
  task, dictated words) lands there while the chat is in front (`adding.ts`), and is typed again by the field once that
  has the keyboard, for ⌘Z to take it away; whoever wants it sent asks where it went. A message that was sent and can't go
  yet is still in the field: it goes as it was at its Enter, or not at all, and what is written behind it is of the next
  one (`leaving.ts`).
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
- **The mode** in the field (`dock/ModePill.tsx`, `dock/modes.ts`) is the one Claude Code says it is in; without a bridge
  the one of Claude's last step, which can't be changed there. A window hears of the modes on the way a little after
  main's answer: none of those is shown (`sending.changing`). What is sent meanwhile goes once the chosen one is there, or
  stays in the field; a change that stops half way says by name where it left the session, and what was held meanwhile is
  asked, even what that mode would let by (`Held.midway`).
- **The terminal over the chat** (`PeekSheet.tsx`) is for what only Claude Code draws: its panels and menus, and what it
  asks with every choice. It is the terminal itself, in its own slot and at its own size, moved and cut to the rows where
  that is drawn (`panel.ts`): atelierd is told nothing, and nothing is drawn at another width. `peek.ts` says when it
  comes by itself (only for what was just done in the chat, with nobody writing on), what it is up for and when it goes;
  for anything else the line over the field has a button. Meanwhile the chat is `inert` and the keyboard the terminal's:
  what gives the chat the keyboard asks `toPeek` first. Closed, it closes the panel too, with an Esc of main's
  (`close.ts`), each after a look at the screen: never what Claude asks. While the keyboard changes hands a key was meant
  for who had it, and does nothing (`stray.ts`): any for half a second as the terminal comes up, and for as long as
  someone writes on, Enter and Esc as it goes. A test that presses one waits for that (`settled` in `chat-app.ts`).
- **What is done to a session from around its chat** (the Session panel's commands and its next mode, Restart, Continue on
  Phone) goes through the chat while that is in front: `throughChat` (`mount.tsx`) gives it to `around.ts`, which sends a
  command as the field does, and the chat stays. Restart has main end Claude (`leave.ts`): now or not at all, it never waits
  in line. With the terminal in front all of it is typed there, with no look, as it always was.
- **A session that is over** keeps its conversation in front, above the shell its Claude left. `last.ts` knows the last
  session of each terminal, tells the windows of it (`TerminalInfo.over`) and how far one that is started again has come.
  Over is only what is sure to be: while a Claude is still in front (on Windows, while one runs from the shell:
  `below.ts`) another session of its own may come. Its bar is the chat's own (`Over.tsx`). `Resume` (`resume.ts`) types
  the command in that shell, as Restart does, where main saw that Claude leave, nothing is written on the line and the
  shell isn't in the middle of a command; anywhere else it goes on in a new terminal, which takes what was the old one's.
  Written to one that is over, a message waits in the same list and resumes it. A turn that nothing closed reads as cut
  short once nobody can be at work on it (`rests.ts`).
- **A new session with its chat in front** (setting `newSessionsIn`) has it before its Claude is there: `last.ts` tells of
  a terminal made for one as of a session that comes, with none before it (`over.sessionId` null; read by the name
  `new:<terminal>`, which is no session's and no file's), and marks it `opens: 'chat'` until a window has shown it: from
  then on the face is the person's choice. What is written meanwhile waits as for any session that comes. What Claude Code
  asks before its session is there no hook tells: `firstLooks` (`panel.ts`) knows it on the screen, for a terminal whose
  Claude is to come and nowhere else, and the terminal comes up over the chat for it, once the field is empty and a second
  has gone by since the last message: who writes the next one would answer with it. `loading.ts` says when a start came to
  nothing: then the terminal has its place back, what waited goes to nobody else there (`pending.ts`), and `lost.ts`
  offers it to be copied. While a worktree is set up its terminal is in front.
- **A past conversation** is read in a sheet over the window (`Past.tsx`), with no terminal and no Claude: `readSide` and
  `readItems` (`mount.tsx`) lead to it from wherever the history is listed. Main finds it with the history's own checks and
  gives it a name that is no terminal's (`src/main/chat/past.ts`), one for each window: the hub reads it by that name as it
  reads a session's, and whatever acts on a terminal finds none. What needs a session isn't offered there (`past` in
  `context.ts`), a file opened from it closes the sheet, and so does what comes in front in the window meanwhile.
- **The page** (`src/renderer/chat/`) loads when the chat is on. Of it the app's first bundle has `faces.ts`, `mount.tsx`
  and `slice.ts` alone (`tests/integration/first-bundle.test.ts`).
- **In the live demo** a script has two faces: each step of a beat says what the terminal prints and, in `chat`, what the
  conversation shows of it (`src/demo/world/beats.ts`, `world/chat.ts`). Main's model makes the rows when the demo is built
  (`compile/chat.ts`), a player puts them in the chat at their steps (`engine/chat.ts`), and what a visitor writes or answers
  there is typed in the scripted terminal. A `ChatApi` method is answered in `bridge/chat.ts`. The player and its rows load
  when a chat is first opened, never before (`demo-isolation.test.ts`).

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
- A name in code is a file once the project is found to have it. One from elsewhere, that says by itself where it is
  (`file:///…`, `~/…`, `/Users/…`: `awayFrom`), is one at its word, and is looked for only when it is clicked: looking in
  the person's folders can have the system ask them for a permission.
- What a person writes is no Markdown: its links are found by `mentioned/plain-links.ts`, and the words stay as typed, or
  what is found, copied and gone to would be somewhere else. A link the cut of "Show all" goes through isn't one.
- micromark takes a time that grows with the square of the signs in a paragraph, of the lists and quotes that begin in one
  line, of the lines of a quote or an item that go on without its sign, of the titles with a line under them: a few
  thousand would hold the window for minutes. `allowance.ts` has each look back or ahead paid for, inside the parser: once
  a text has spent more than any that somebody wrote does, the signs left are only signs. What is added to the parser has
  to be paid for too; `parse.test.ts` has the shapes that were slow.
- A pattern that reads Claude's text, a prompt or what a command printed reads each sign in one way only: in two (an
  optional `!` before a bracket that any sign may stand before) each link of a list doubled the time, and twenty held the
  window for a second. One for the end of a text begins where a run does (`/(?<!\n)\n+$/`), or a run in the middle is gone
  over from each of its signs. A test of it has thousands of them, and nothing that ends them.
- In code a sign that turns the letters around is seen, and turns nothing (`straight.tsx`, wherever a code is drawn): what
  is read is what is copied. In a card each character that hides has its mark (`shown.ts`).
- A page begins anywhere in a long turn: a turn read in parts must say what the same turn read at once does (`file.test.ts`
  tries every size).

## Claude Code

- It loads no part of a module that names an event it doesn't know, or that calls `on(…)` through anything else: every
  call is written out, and what `register.js` may use is a closed list (`register.test.ts`).
- In an organization's account (Team, Enterprise) a plugin of its own comes before all others and keeps some events from
  them, such as what a hook of the settings gives Claude. A plugin that asks for an event and is passed over is said to be,
  to Claude, in the conversation: ask for `session.append` by its `door`, never for all of it. `signedIn: 'team'` in
  `tests/claude/` is such an account.
- The modules of all its plugins run in one thread. When one of them stops it, Claude Code starts it again some twenty
  seconds later: a module is a fresh copy then, `session.start` runs again, and only what it put in `$.state` is left
  (which `/clear` empties). What the bridge needs to be known again is there.
- It reads a module before it runs it, and wants `$` given only to functions called by their name: one call through a table
  and it refuses the whole module.
- It takes some words for commands: `exit`, `quit`, `:q`, `:wq` alone, and any text that begins with the name of a command it
  has, whatever blanks come first. At rest the bridge stops them; in line, behind Claude's work, nobody would when their
  turn comes.
- Told to leave (`/exit`, by any of its names) it writes no row of that: a session that isn't there any more is all that
  tells that it went in.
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
- Words, pictures and notices in line go in after the next step of a turn; commands and lines for the shell at its
  end, one at a time. The transcript has a row for what enters the line and one for what leaves it, in one write with
  what became of it; of what is still said to be there when Claude rests, nothing ever goes in. What tells of a task
  that ended goes in after all the others, whenever it came. A command comes without its words, and so does what an
  agent or another session says, which leaves with them: only the time of its `queued_command` tells which it was.
  Nobody typed that one: no Enter in the terminal came right before it (`others` in `pending.ts`).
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
- The mode's key goes through the modes in order, also the one that allows everything: the checks are held until it is
  over. In Code Mode (`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE`) nobody has seen that the calls its code makes are held too:
  there the mode is changed only at rest (`mode.ts`).
- Killed, it never takes back what it asked of the terminal, such as to mark what is pasted: the shell under it may type
  the marks (PowerShell does). A command for that shell goes with none where it doesn't ask for them itself.
- What the bridge has it ask (`tool.check` says `ask`) is told to the hook first, and drawn in the terminal only once that
  has let its line go: after a second here, and the chat's card says to answer it there.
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
- Between two conversations of one Claude (`/clear`) there is no session, with no new process, for as long as what the
  person has run at the end of one takes: 0.1 to 0.3 s with nothing of theirs, seconds with a slow hook. The new one is
  told a little after the command went in: what is typed before that is refused, its session being another halfway. The
  chat in front of it stays there meanwhile (`holdChats` in `slice.ts`), until main says what comes of it.
- What is in front in a terminal is told up to a second late: right after a Claude began it is still the shell, and a
  command just typed there doesn't run yet, as far as it is told (`last.ts`). A shell that waits for the rest of a command
  (a quote that isn't closed) is in front like any other: only its prompt tells (`below.ts`), and fish's doesn't.
- One that is killed says nothing: no `SessionEnd`, and no end of its turn in the transcript, which gets none at a resume
  either: what became of its last step is written with the next prompt. A turn that ends by itself always has its
  `turn_duration`, however short it was.
- A session in which nothing was said has no transcript. `--resume` fails there, and `--session-id` with its own id begins
  it again; where there is a transcript it is the other way round.

## The page

- A turn's rows are direct children of its `article`: what keeps the reading place looks for them there.
- Nothing of the turns already there may change in the frame in which others come above them: the browser's scroll
  anchoring lets go of the place when the style of what it holds on to changes, or of anything it is in.
- When the page gets shorter the browser moves the scroll by itself, and its `scroll` event may come before the
  `ResizeObserver`'s call of the same frame: `follow.ts` leaves that move to the look at the size. So it does when the view
  itself gets smaller or larger (a card comes over the field, the window changes), and in one with no height nobody scrolled.
- A script's scroll undoes the browser's own smooth one, or moves where it ends: a page that a key or the wheel has just set
  going isn't held at its end for a moment (`goes` and `stay` in `follow.ts`).
- A smooth scroll that takes the place of another hears the `scrollend` of that one, a few milliseconds after it began,
  and a page put somewhere at once while it was on its way is moved a last time by what is left of that: `way.ts` takes no
  end that soon for its own, and puts the page right again. Nor does the browser always say that a page has stopped: a
  moment without a `scroll` is an end too.
- A page put near its end hasn't come down to it: `keep` (`follow.ts`) says so at once, or its own `scroll` event takes it
  for one that did, and the next thing that changes its size takes the page to the end.
- `useStick()` gives `isFollowing()` for what runs later: the state of the same name is of the last render.
- The chat takes the keyboard only from its own terminal, or from nobody: a side that comes in front by itself asks
  `mayFaceFocus`, and `coverTerminal` is what sends the terminal's focus to the chat in front of it.
- A session asleep whose chat is in front isn't woken by being chosen (`wakesWhenChosen` in `sleep.ts`): all of it is there
  to read. What is written there wakes it, and so does Wake. After a wake that failed the next one starts without the bridge.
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
- When the chat goes by itself with the keyboard in its field (its conversation goes on in another terminal, or the chat is
  turned off), the terminal doesn't take it: what is being typed isn't meant for a shell (`leaveKeyboard`).
- What stands beside the page and comes and goes needs a key of its own there: with the page's, React leaves another page
  behind each time. And a disk may not tell `Over.tsx` from `over.ts`: two files differ by more than a capital.
- What floats at the bottom of a session (the dictation's pill, a scheduled prompt's countdown) stands over the field by a
  CSS anchor: `overDock`. Toasts do too, over the chats at the window's bottom (`--chat-dock-0` and on, one for each pane).
- In a narrow pane a button is its icon alone, with its words in the tip: `Act` (`dock/Act.tsx`).
  `tests/e2e/chat-dock.spec.ts` looks at each of them there, and at the ring of whoever goes by the keyboard.
- `--text-4` is for marks, for the time beside a message and for a button that does nothing now, never for words: too faint to
  read in the light themes (`tests/integration/chat-reads.test.ts` holds the list).
- Turns out of view keep the size they had (`content-visibility: auto`): a layout check draws them all first.
- What is found is marked by a CSS highlight, and no element is added to what Claude wrote (`find/marks.ts`). The browser goes
  through all the marks at each change of the page: only those near the view are made, of `StaticRange`s, for a live range is
  dearer still. One that goes from a piece of a long text into the next isn't painted: `Drawn.on` gives one for each.
- What a conversation begins with has some room put above it while it would be behind the find box (`noRoom` in
  `find/sight.ts`): it goes with the box, or as one goes on to the next.
- Code is colored, and files are looked up, only near the view (`near.ts`): a test on them scrolls there first.
