// A session at work, played by the test: what its bridge tells on the line it calls, and the lines Claude Code writes in
// the transcript, each when the test wants it.
import { expect } from '@playwright/test';
import { appendFileSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { chatSock } from '../../src/main/chat/sock';
import type { FromBridge } from '../../src/shared/chat/bridge';
import { Story } from '../support/chat-story';
import { chat, claudeSession, face, reading, say, transcript, type Launched } from './chat-app';

type Now = Extract<FromBridge, { t: 'now' }>;
type Obj = Record<string, unknown>;

export class Talk {
  /** The answer's number, its last block's, and the turn's. */
  private n = 0;
  private i = -1;
  private turns = 0;
  /** Lines of the story that are in the transcript. */
  private written: number;
  private line: Socket | null = null;
  private secret: string | undefined;

  constructor(private readonly l: Launched, readonly story: Story, private readonly file: string, private readonly session: string) { this.written = story.lines.length; }

  /** Calls Atelier, which lets it in, and says how things stand. */
  async call(now: Partial<Now> = {}): Promise<this> {
    const terminal = (await chat(this.l.win).or(this.l.win.locator('.terminal-slot:visible')).first().evaluate((e: HTMLElement) => e.dataset['chat'] ?? e.dataset['termSlot']))!;
    const line = connect(chatSock(this.l.home));
    const welcome = await new Promise<{ secret?: string }>((done, failed) => {
      let said = '';
      line.on('error', failed).on('close', () => { failed(new Error('Atelier hung up')); });
      line.on('data', (d) => { said += String(d); const end = said.indexOf('\n'); if (end >= 0) done(JSON.parse(said.slice(0, end)) as { secret?: string }); });
      line.write(`${JSON.stringify({ t: 'hello', v: 1, terminal, session: this.session, version: '2.1.358', can: [], secret: this.secret } satisfies FromBridge)}\n`);
    });
    this.secret = welcome.secret ?? this.secret;
    this.line = line;
    return this.tell({ t: 'now', status: 'idle', mode: 'default', turn: null, step: null, ...now });
  }
  cut(): this { this.line?.destroy(); this.line = null; return this; }
  tell(...all: FromBridge[]): this { this.line?.write(all.map((m) => `${JSON.stringify(m)}\n`).join('')); return this; }

  /** What the story has and the transcript hasn't, but its last `left` lines. */
  write(left = 0): this {
    const lines = this.story.lines.slice(this.written, this.story.lines.length - left);
    this.written += lines.length;
    if (lines.length > 0) appendFileSync(this.file, lines.map((x) => `${JSON.stringify(x)}\n`).join(''));
    return this;
  }

  /** The person asks, and Claude goes to work. */
  async asks(text: string): Promise<this> {
    await say(this.l.win, 'ev:work');
    await expect(this.l.win.locator('.session-row.is-selected')).toHaveClass(/state-running/);
    this.story.live().prompt(text);
    return this.write().tell({ t: 'state', status: 'busy' }, { t: 'turn', id: `t${++this.turns}`, line: this.story.last }).step();
  }
  /** The API is asked for an answer. */
  step(): this { this.i = -1; return this.tell({ t: 'step', n: ++this.n }); }

  /** A block of words, in as many pieces; `more` of it; and `said`, all of it: it is finished, and in the transcript. */
  text(...pieces: string[]): this { return this.tell({ t: 'block', i: ++this.i, kind: 'text' }).more(...pieces); }
  more(...pieces: string[]): this { return this.tell(...pieces.map((s): FromBridge => ({ t: 'text', i: this.i, s }))); }
  said(all: string): this { this.story.says(all); return this.row().write(); }
  thinking(): this { return this.tell({ t: 'block', i: ++this.i, kind: 'thinking' }); }
  thought(seconds: number, text = ''): this { this.story.thinks(seconds, text); return this.row().write(); }
  /** The last block has its line. */
  row(): this { return this.tell({ t: 'row', n: this.n, i: this.i, id: this.story.last }); }

  /** A call being written: so much of what it is given. */
  calling(tool: string, input = '{'): this { return this.tell({ t: 'block', i: ++this.i, kind: 'tool', tool, id: `toolu_${Number(this.story.call.slice(6)) + 1}` }, { t: 'text', i: this.i, s: input }); }
  /** A call, whole: Claude Code carries it out. */
  calls(tool: string, input: Obj): this {
    this.story.begins(tool, input);
    return this.tell({ t: 'block', i: ++this.i, kind: 'tool', tool, id: this.story.call }, { t: 'text', i: this.i, s: JSON.stringify(input) }).row().write();
  }
  /** The call being written is whole. */
  called(tool: string, input: Obj): this { this.story.begins(tool, input); return this.row().write(); }
  /** What came of it. */
  got(content: unknown, toolUseResult: unknown, o: Obj = {}): this {
    this.story.ends(content, toolUseResult, 0, o);
    return this.tell({ t: 'done', id: (o['of'] as string | undefined) ?? this.story.call }).write();
  }

  /** An agent that goes on by itself, by its number: Claude doesn't wait for it. */
  sends(agent: string, description: string): this {
    return this.calls('Agent', { description, subagent_type: 'Explore', prompt: 'Look.', run_in_background: true })
      .got([{ type: 'text', text: 'Async agent launched successfully.' }], { isAsync: true, status: 'async_launched', agentId: agent, description, prompt: 'Look.' });
  }
  /** What it came back with, told to Claude while it is at work. */
  reports(agent: string, text: string): this {
    const prompt = `<task-notification>\n<task-id>${agent}</task-id>\n<status>completed</status>\n<summary>Agent finished</summary>\n<result>${text}</result>\n</task-notification>`;
    this.story.line({ type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'task-notification', origin: { kind: 'task-notification' } } });
    return this.write();
  }

  /** The turn is over, after so many seconds. */
  async over(seconds: number, how: 'answer' | 'aborted' = 'answer'): Promise<this> {
    if (how === 'aborted') this.story.stopped(); else this.story.over(seconds);
    this.write().tell({ t: 'end', how, ms: seconds * 1000 }, { t: 'state', status: 'idle' });
    await say(this.l.win, how === 'aborted' ? 'ev:interrupt' : 'ev:stop');
    await expect(this.l.win.locator('.session-row.is-selected')).not.toHaveClass(/state-running/);
    return this;
  }
}

/** A session in front, on its chat, with the conversation `write` gives and, unless it has none, its bridge there. */
export async function talking(l: Launched, name: string, write: (o: { cwd: string; session: string; from: number }) => Story, bridge = true): Promise<Talk> {
  let story!: Story;
  await reading(l, name, (o) => (story = write({ ...o, from: Date.now() - 2 * 3_600_000 })).toString());
  const t = transcript(l), talk = new Talk(l, story, t.file, t.session);
  return bridge ? talk.call() : talk;
}

/** A session in front, on its chat, where nothing was said yet: Claude Code makes its transcript with the first line. */
export async function silent(l: Launched, name: string): Promise<Talk> {
  await claudeSession(l.win, name);
  const t = transcript(l);
  rmSync(t.file);
  await face(l.win, 'Chat').click();
  return new Talk(l, new Story(t), t.file, t.session).call();
}
