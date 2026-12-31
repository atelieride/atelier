# Claude Code 2.1.358 transcripts

The files Claude Code writes of a conversation (`~/.claude/projects/<folder>/<session>.jsonl`), one for each thing a
person or Claude can do in it. Recorded from the real Claude Code, with a scripted model in place of the real one: no
account, no network, made-up conversations. Tests of `src/shared/chat/` read them.

Never edit them by hand. Folders are made up (`/Users/me/shop`), ids are short and in order (`<file>-001`), and what no
reader looks at is left out: the lists of tools and skills, the system prompt's parts, token counts.

The transcripts of the agents a conversation sent stand where Claude Code puts them: `<session>/subagents/agent-<id>.jsonl`.

| File | What happens in it |
|---|---|
| `permissions` | a command allowed once, one allowed for the session, one refused with no words, one refused with words, an edit and a new file allowed |
| `watch` | a command that is watched, each of its lines told to Claude; a command allowed with words of the person's |
| `stops` | Esc while Claude writes, while a command runs and on a permission; two messages sent while Claude works; a prompt taken back before any word |
| `answered` | a command allowed once and one from now on, one refused with words and one with none, a form left to Claude, a plan sent back and then approved: all of it on the lines of a hook, as the chat answers |
| `questions` | a form of two questions, one answered in the person's own words; one of several choices; one closed with Esc |
| `plan` | a plan sent back with words, then approved |
| `commands` | bash mode, `/effort`, `/context`, `/rename`, a command that doesn't exist, `/compact` with words |
| `cleared` | the new conversation after `/clear` |
| `pictures` | a pasted picture, one sent while Claude works, a long pasted text, a file named with `@` |
| `background` | a command left running that ends well, and one that fails |
| `agent` | an agent, and its report |
| `team` | an agent that reports while its own command still runs, then again when it is over; one written to once it was done; a command Claude stops |
| `tasks` | the list of things to do; a skill Claude reads, a command and a skill typed by the person; steps that fail |
| `errors` | the model broken, busy, and out of usage |
| `rewind` | back to an earlier prompt with `/rewind`, and on from there |
| `hooks` | hooks that refuse a prompt, a command, a result and a stop |
| `hookwords` | hooks that say something, fail, and stop Claude |
| `scheduled` | a prompt somebody scheduled goes off |
| `crash` | Claude Code killed in the middle of a command, the conversation taken up again |
| `peer` | a message from another session |
| `work` | a file edited, one changed by a command, an agent that writes tests and sends an agent of its own, then is written to again |

`asked.json` is something else: what a terminal shows while Claude Code asks for something, with what its hook said of the
same request. Recorded in the same way, from the versions it says; `src/main/chat/screen-asks.ts` tells the ones from the
others.

`markdown/` is something else too: texts as Claude writes them, one for each kind of format, made up by hand. The tests of
the reader (`src/renderer/chat/markdown/`) go through each of them a character at a time, and an e2e draws them all.
