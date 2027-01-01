// A session at work, played by the test: what its bridge tells on the line it calls, and the lines Claude Code writes in
// the transcript, each when the test wants it.
import { expect } from '@playwright/test';
import { appendFileSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { chatSock } from '../../src/main/chat/sock';
import type { AtelierApi } from '../../src/shared/api';
import type { FromBridge, ToBridge } from '../../src/shared/chat/bridge';
import { ClaudeBox, keysOf } from '../support/chat-box';
import { AskingTerminal } from '../support/chat-dialogs';
import { Story } from '../support/chat-story';
import { chat, claudeSession, cwdOf, face, reading, say, transcript, type Launched } from './chat-app';

type Now = Extract<FromBridge, { t: 'now' }>;
type Obj = Record<string, unknown>;
/** What Claude Code's hook says of a request, past what it says of every one. */
export interface AskedFor { tool_name: string; tool_input: Obj; permission_suggestions?: Obj[]; permission_mode?: string }

export class Talk {
  /** The answer's number, its last block's, and the turn's. */
  private n = 0;
  private i = -1;
  private turns = 0;
  private turn = '';
  /** Lines of the story that are in the transcript. */
  private written: number;
  private line: Socket | null = null;
  private secret: string | undefined;
  /** Its prompt box, for a bridge that writes: what Atelier asks of it, and the keys it types in the terminal. */
  readonly box = new ClaudeBox((...m) => { this.tell(...m); });
  /** Where the fake Claude writes those keys. */
  private readonly keys: string | undefined;
  /** What is done before the next order of a kind reaches the box. */
  private readonly first = new Map<ToBridge['t'], () => Promise<unknown>>();
  /** What its terminal asks of the person by itself, and who hears what was pressed there. */
  private readonly there = new AskingTerminal((one, n, words) => { this.pressed.get(one.command)?.({ n, words }); });
  private readonly pressed = new Map<string, (key: { n: number; words: string | null }) => void>();
  private drawn = Promise.resolve();

  constructor(private readonly l: Launched, public story: Story, private file: string, private session: string) {
    this.written = story.lines.length;
    this.keys = l.env['ATELIER_FAKE_KEYS_FILE'];
    if (this.keys) this.types(this.keys);
    this.box.heard = (text) => { this.turn = this.box.has(text); this.tell({ t: 'state', status: 'busy' }); };
  }
  private types(file: string): void {
    let read = 0, left = Buffer.alloc(0);
    setInterval(() => {
      const all = existsSync(file) ? readFileSync(file, 'utf8') : '', end = all.lastIndexOf('\n') + 1;
      const come = Buffer.concat([left, Buffer.from(all.slice(read, end).replace(/\n/g, ''), 'hex')]);
      read = end;
      // A long paste comes in more than one read: it is typed once its end is there.
      const opened = come.lastIndexOf('\x1b[200~'), whole = opened < 0 || come.includes('\x1b[201~', opened) ? come.length : opened;
      const typed = come.subarray(0, whole).toString();
      left = come.subarray(whole);
      for (const key of keysOf(typed)) {
        this.box.key(key);
        if (this.there.all.length > 0) { this.there.type(key); this.draws(); }
      }
    }, 5).unref();
  }

  /** That is done while something is on its way: the next order of that kind waits for it, whatever it takes. */
  meanwhile(kind: ToBridge['t'], does: () => Promise<unknown>): this { this.first.set(kind, does); return this; }
  private order(m: ToBridge): void {
    const does = this.first.get(m.t);
    this.first.delete(m.t);
    if (does) void does().then(() => { this.box.order(m); }); else this.box.order(m);
  }

  /** The terminal it is in: the one in front. */
  private terminal(): Promise<string> {
    return chat(this.l.win).or(this.l.win.locator('.terminal-slot:visible')).first().evaluate((e: HTMLElement) => (e.dataset['chat'] ?? e.dataset['termSlot'])!);
  }
  /** Calls Atelier, which lets it in, and says how things stand. */
  async call(now: Partial<Now> = {}): Promise<this> {
    const terminal = await this.terminal(), line = connect(chatSock(this.l.home));
    const welcome = await new Promise<{ secret?: string }>((done, failed) => {
      let said = '';
      line.on('error', failed).on('close', () => { failed(new Error('Atelier hung up')); });
      line.setEncoding('utf8').on('data', (d) => {
        const all = (said + String(d)).split('\n');
        said = all.pop()!;
        for (const m of all.map((x) => JSON.parse(x) as ToBridge)) if (m.t === 'welcome') done(m); else this.order(m);
      });
      line.write(`${JSON.stringify({ t: 'hello', v: 1, terminal, session: this.session, version: '2.1.358', can: this.keys ? ['write'] : [], secret: this.secret } satisfies FromBridge)}\n`);
    });
    this.secret = welcome.secret ?? this.secret;
    this.line = line;
    return this.tell({ t: 'now', status: 'idle', mode: 'default', turn: null, step: null, ...now });
  }
  cut(): this { this.line?.destroy(); this.line = null; return this; }
  /** Its session is put to sleep: its Claude is gone, and nobody calls any more. */
  async sleeps(): Promise<this> {
    this.cut();
    const id = (await chat(this.l.win).getAttribute('data-chat'))!;
    await this.l.win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.sleep(id), id);
    await expect(this.l.win.locator(`[data-term-row="${id}"] .av-moon`)).toBeVisible();
    return this;
  }
  /** Another Claude is there for the same conversation: its bridge has everything to be told, the secret included. */
  async back(now: Partial<Now> = {}): Promise<this> {
    this.cut();
    this.secret = undefined;
    this.box.begins();
    return this.call(now);
  }
  tell(...all: FromBridge[]): this { this.line?.write(all.map((m) => `${JSON.stringify(m)}\n`).join('')); return this; }

  /**
   * Claude Code asks for something, or an agent does: its hook says so on a line of its own, which is held until it is
   * answered. What comes back on it, once it is closed: what the hook prints, '' where nobody here answers. That it waits is
   * told by its bridge, and drawn: `box.opens('permission prompt')`.
   */
  async asksFor(request: AskedFor, agent?: string): Promise<string> {
    const of = { session_id: this.session, transcript_path: this.file, cwd: cwdOf(this.l), permission_mode: 'default', hook_event_name: 'PermissionRequest', ...request, ...(agent === undefined ? {} : { agent_id: agent, agent_type: 'general-purpose' }) };
    const terminal = await this.terminal(), line = connect({ path: chatSock(this.l.home), allowHalfOpen: true });
    let printed = '';
    line.setEncoding('utf8').on('data', (d) => { printed += String(d); }).on('error', () => {});
    line.write(`{"ask":1,"terminal":"${terminal}"}\n`);
    line.end(`${JSON.stringify(of)}\n`);
    return new Promise((r) => { line.on('close', () => r(printed)); });
  }

  /**
   * An agent asks to run something: Claude Code's hook says so, is let go, and the terminal draws it behind what is drawn
   * there already. Which option was pressed for it, and what was written with a No.
   */
  async agentAsks(agent: string, command: string, description: string): Promise<{ n: number; words: string | null }> {
    const key = new Promise<{ n: number; words: string | null }>((r) => this.pressed.set(command, r));
    this.box.opens('permission prompt');
    expect(await this.asksFor({ tool_name: 'Bash', tool_input: { command, description } }, agent)).toBe('');
    this.there.asks({ command, words: description, who: 'general-purpose' });
    this.draws();
    return key;
  }
  /** Its terminal has on its screen what it asks, or its box again. */
  private draws(): void {
    if (this.there.all.length === 0) { this.box.over = false; this.box.is('busy'); }
    void this.draw(this.there.rows());
  }
  /** These rows are all that its terminal shows: from a file, one after the other. It isn't told to, which would be a person's typing there. */
  draw(rows: readonly string[]): Promise<void> {
    const file = this.l.env['ATELIER_FAKE_DRAW_FILE']!;
    return (this.drawn = this.drawn.then(async () => {
      await expect.poll(() => existsSync(file), { intervals: [5] }).toBe(false);
      writeFileSync(`${file}.new`, `\x1b[H\x1b[2J${rows.join('\r\n')}`);
      renameSync(`${file}.new`, file);
    }));
  }

  /** What the story has and the transcript hasn't, but its last `left` lines. */
  write(left = 0): this {
    const lines = this.story.lines.slice(this.written, this.story.lines.length - left);
    this.written += lines.length;
    if (lines.length > 0) appendFileSync(this.file, lines.map((x) => `${JSON.stringify(x)}\n`).join(''));
    return this;
  }

  /** What was sent to it has gone in, with as many pictures, and Claude goes to work. */
  async takes(text: string, ...pictures: string[]): Promise<this> {
    await expect.poll(() => this.box.went.at(-1), { intervals: [10] }).toBe(text);
    return this.works(text, pictures);
  }
  /** The person asks, and Claude goes to work. */
  async asks(text: string): Promise<this> {
    this.turn = this.keys ? this.box.has(text) : `t${++this.turns}`;
    return this.works(text);
  }
  private async works(text: string, pictures: string[] = []): Promise<this> {
    await say(this.l.win, 'ev:work');
    await expect(this.l.win.locator('.session-row.is-selected')).toHaveClass(/state-running/);
    if (pictures.length === 0) this.story.live().prompt(text);
    else this.story.live().prompt([{ type: 'text', text }, ...pictures.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }))], { imagePasteIds: pictures.map((_, i) => i + 1) });
    return this.write().tell({ t: 'state', status: 'busy' }, { t: 'turn', id: this.turn, line: this.story.last }).step();
  }
  /** What waits in Claude Code's line, once it is there. */
  async waits(...texts: string[]): Promise<this> {
    await expect.poll(() => this.box.line, { intervals: [10] }).toEqual(texts);
    return this;
  }
  /** All of it goes in, at a step's end: Claude reads it and goes on. */
  reads(): this {
    expect(this.box.line).not.toEqual([]);
    for (const prompt of this.box.line.splice(0)) {
      const at = new Date().toISOString();
      this.story.line({ type: 'queue-operation', operation: 'remove', content: prompt, reason: 'absorbed_mid_turn' })
        .line({ type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'human' }, timestamp: at } });
      this.write().tell({ t: 'turn', id: this.turn, line: this.story.last });
    }
    return this.step();
  }
  /** It was stopped, by the box: Claude Code writes that. */
  async stopped(): Promise<this> {
    await expect.poll(() => this.box.at, { intervals: [10] }).toBe(null);
    this.story.stopped();
    this.write();
    await say(this.l.win, 'ev:interrupt');
    await expect(this.l.win.locator('.session-row.is-selected')).not.toHaveClass(/state-running/);
    return this;
  }
  /** Its `/clear` has gone in: Claude Code begins another conversation, in a file of its own. */
  async clears(): Promise<this> {
    await expect.poll(() => this.box.went.at(-1), { intervals: [10] }).toBe('/clear');
    const folder = dirname(this.file), files = () => readdirSync(folder).filter((n) => n.endsWith('.jsonl')), were = files();
    const next = () => files().find((n) => !were.includes(n));
    this.tell({ t: 'state', status: 'busy' });
    await say(this.l.win, 'ev:clear');
    await expect.poll(() => next() && readFileSync(join(folder, next()!), 'utf8').endsWith('\n'), { intervals: [10] }).toBe(true);
    this.file = join(folder, next()!);
    this.session = next()!.slice(0, -'.jsonl'.length);
    // It goes on from what is in there already: the command.
    const last = JSON.parse(readFileSync(this.file, 'utf8').trimEnd().split('\n').at(-1)!) as { uuid: string };
    this.story = new Story({ cwd: cwdOf(this.l), session: this.session, name: 'cleared' }).backTo(last.uuid);
    this.written = 0;
    return this.tell({ t: 'state', status: 'idle' });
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
    this.box.rests();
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
