// Claude Code's prompt box and what its bridge tells of it, as the real one does (tests/claude proves the same there): for
// the tests of what Atelier puts in the box and of the keys it types. Its times are the real one's, more or less.
import type { BridgeCommand, BridgeStatus, FromBridge, Hello, Order, ToBridge } from '@shared/chat/bridge';
import type { BridgeState } from '@shared/chat/live';
import type { SendAs } from '@shared/chat/text';
import { DraftTracker } from '@shared/drafts';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { Hand } from '../../src/main/chat/hand';
import { Lives } from '../../src/main/chat/lives';
import { Orders } from '../../src/main/chat/orders';
import { AnswerBook } from '../../src/main/session-control/answers';

const RULE = '─'.repeat(40);
/** Up is the keypad's: the arrow's own would count as a draft for whoever follows the keys. */
export const ESC = '\x1b', UP = '\x1b[57419u', SHIFT_TAB = '\x1b[Z';
/** The keys that show whether what is typed gets to the box; and those that make what is in it count as a draft. */
const SIGN = '\x1b[8203u', SIGNS = '\x1b[105u\x1b[8288u', MARK = '\u200b\x7f';
/** What was typed, key by key, from a terminal that isn't a raw one: a paste is one, and so are the two signs, and the mark. An Enter is a line feed there. */
export const keysOf = (typed: string): string[] => (typed.match(/\x1b\[200~[\s\S]*?\x1b\[201~|\x1b\[105u\x1b\[8288u|\x1b\[\d+u|\x1b\[[A-Z]|\x1b|\n|\u200b\x7f|[^\x1b\n\u200b]+|\u200b/g) ?? []).map((key) => (key === '\n' ? '\r' : key));
/** So long after its Esc a panel still has the box. */
const SHUTS = 70;
/** Commands that run at once whatever Claude does, and the names Claude Code calls some by. */
const AT_ONCE = new Set(['status', 'model', 'effort', 'help', 'usage']), CALLED: Record<string, string> = { cost: 'usage', new: 'clear', settings: 'config', quit: 'exit' };
/** Words it takes for a command, when there is nothing else. */
const LEAVES = new Set(['exit', 'quit', ':q', ':wq']);
const ABOUT: Record<string, string> = {
  clear: 'Start a new conversation', compact: 'Free up context, keep a summary', config: 'Open settings', context: 'See what fills the context', effort: 'Set how much Claude thinks', exit: 'Exit the CLI',
  help: 'Show help and available commands', model: 'Set the model', status: 'Show the version, the model and the account', tidy: 'Put the imports in order', usage: 'Show the plan’s limits'
};
const COMMANDS = new Set(Object.keys(ABOUT));
/** What the chat does there: 'empty' is a fill with nothing, 'sign' and 'signs' the first and the second of those that show whether they get there. */
type Kind = Order['t'] | 'empty' | 'sign' | 'signs' | 'mark' | 'enter' | 'paste' | 'mode';
type Expected = Extract<Order, { t: 'expect' }>;
type Answer = { why?: string; text?: string; commands?: BridgeCommand[] };
const GOES_ON: Answer = {};
/** A paste that it folds, and one after which the first Enter only asks for another. */
const FOLDED = (text: string) => text.length > 800 || text.split('\n').length > 3, DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, LABEL = /(\[Pasted text #\d+(?: \+\d+ lines?)?\])/;
/** What it tells Claude of a pasted text, between words: the breaks are its own. */
export const block = (text: string): string => `\n\n<pasted_content id="3c1f">\n${text.replace(/<(?=\/?pasted_content)/g, '<\\')}${text.endsWith('\n') ? '' : '\n'}</pasted_content id="3c1f">\n`;
/** How the bridge looks at a text: as it is, or where something was pasted as it reads. */
const bare = (s: string) => s.trim().replace(/<\\(?=\/?pasted_content)/g, '<');
const reads = (s: string) => bare(s).replace(/<\/?pasted_content id="[^"]*">/g, '').replace(/[\s\p{Default_Ignorable_Code_Point}]+/gu, '');
/** What it has again of a piece it had cut in the middle of a sign: half of one is none, and what joins two is gone. */
const kept = (piece: string): string => piece.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '\ufffd').replace(/^[\u200d\ufe0f]|\u200d$/g, '');

export class ClaudeBox {
  text = '';
  shell = false;
  /** Its mark for the shell is drawn a moment after the box is the shell's. */
  #drawn = true;
  /** Something is drawn over the box, which has the keys. */
  over = false;
  /** So many Esc close it: one that goes back a level each time. */
  levels = 1;
  /** What its `/` offers. */
  commands: BridgeCommand[] = Object.entries(ABOUT).map(([name, about]) => ({ name, about, from: name === 'tidy' ? 'user' : 'builtin' }));
  /** A view of its own has them, which nothing tells of: its transcript, the list of old prompts. What is put in the box gets there all the same. Esc closes it, or `stays`. */
  view: 'shut' | 'open' | 'stays' = 'shut';
  /** The mode of its own editor, for who has vim's: what is typed is words in the first alone. */
  vim: 'insert' | 'normal' | 'visual' | null = null;
  /** Permission checks wait. */
  held = false;
  /** Everything asked of it and typed there, in order. */
  readonly got: string[] = [];
  /** The pictures it was given, by their paths. */
  readonly pasted: string[] = [];
  /** Keys that reached what is open over the box. */
  readonly answered: string[] = [];
  /** Its `/exit` ends it, with not a word: so. Null: something is asked first. */
  exits: (() => void) | null = null;
  /** Told of words that go in while it rests, at once. */
  heard: (words: string) => void = () => {};
  /** What went in, and what waits in line. */
  readonly went: string[] = [];
  readonly line: string[] = [];
  /** The modes its ⇧Tab goes through, the one it is in, and those it was in while no check waited. */
  modes = ['default', 'acceptEdits', 'plan'];
  mode = 'default';
  readonly free: string[] = [];
  /** How long after it is there a long text is shown by its beginning and its end alone; null: it never is. */
  shortens: number | null = 0;
  /** A picture that comes behind anything but a letter has a blank of its own before it, as in older versions. */
  spaced = false;
  /** One Up gives back all the words and the commands in line, as in older versions; else what came after each command by itself. */
  atOnce = false;
  /** Agents of its own go on behind: it never says that it rests. */
  agents = false;
  /** How long a hook of the person's looks at a prompt before its turn begins. */
  hook = 0;
  /** An Esc is taken by something else this many times before it stops Claude: vim's own mode, a list over a draft. */
  escapes = 0;
  /** A stopped turn is said to be over this long after Claude rests: a hook of the person's that doesn't end when it is told to. */
  ends = 0;
  /** That it rests is the last thing it says of a stop: after the turn that is over, and the prompt that is back in the box. */
  last = false;
  /** It does nothing until then: neither what is asked of it nor what is typed. */
  #stalled = -Infinity;
  #turn: { id: string; prompt: string; rows: number } | null = null;
  #turns = 0;
  /** What runs with no turn: a command for the shell, a context being compacted, the prompt a hook looks at. It comes back in the box this long after it is stopped. */
  #task: { text: string; shell: boolean; ms: number } | null = null;
  #escaped = -Infinity;
  /** What it was at is being stopped: one more Esc is one with nothing to stop. */
  #stopping = false;
  #older = 0;
  #status: BridgeStatus = 'idle';
  #expected: Expected | null = null;
  /** An Enter emptied the box while something was expected: whatever comes once it rests was in line. */
  #gone = false;
  /** What it told of when it went in line. */
  readonly #told = new Set<string>();
  #labels = 0;
  /** What was pasted, by its label; and of what went in with one, the box as it was. */
  readonly #pastes = new Map<string, string>();
  readonly #was = new Map<string, string>();
  #asks = false;
  /** What it left out of the long texts it shows. */
  readonly #out: string[] = [];
  #holds = 0;
  readonly #instead = new Map<Kind, (() => Answer | void)[]>();

  constructor(private readonly says: (...m: FromBridge[]) => void) {}

  /** The next time that is asked of it, or typed there, this happens in its place; what it gives back is the answer. */
  instead(of: Kind, does: () => Answer | void): void { this.#instead.set(of, [...this.#instead.get(of) ?? [], does]); }
  /** The next time this comes first. */
  before(of: Kind, does: () => unknown): void { this.instead(of, () => { does(); return GOES_ON; }); }

  /** For so long it doesn't get to anything, as on a computer with too much to do. */
  stalls(ms: number): void { this.#stalled = Date.now() + ms; }
  /** Another Claude, in the same terminal. */
  begins(): void {
    this.#turn = this.#task = null;
    this.#status = 'idle';
    this.over = this.shell = this.held = false;
    this.text = '';
    this.line.length = 0;
  }
  is(status: BridgeStatus, what?: string): void {
    this.#status = status;
    if (status === 'idle') this.#passed();
    this.says({ t: 'state', status, for: what });
  }
  /** What Claude was at is over: what goes in from here on was in line, and none of it is Atelier's own Enter. */
  #passed(): void { if (this.#gone) this.#expected = null; }
  starts(mode: string): void {
    this.mode = mode;
    this.says({ t: 'mode', mode });
  }
  /** A turn runs; Claude has said so many things in it already. */
  works(prompt: string, rows = 1): void {
    const id = this.has(prompt, rows);
    this.is('busy');
    this.says({ t: 'turn', id, line: null }, { t: 'step', n: this.#turns });
  }
  /** The same, for a test that tells it itself: the turn's name. */
  has(prompt: string, rows = 1): string {
    this.#status = 'busy';
    this.#turn = { id: `turn ${++this.#turns}`, prompt, rows };
    return this.#turn.id;
  }
  /** And its turn is over. */
  rests(): void { this.#turn = null; this.#status = 'idle'; }
  /** What it was at is over, and what is in line goes in: nobody presses Enter for it. */
  drains(): void {
    this.rests();
    this.#task = null;
    this.is('idle');
    for (const text of this.line.splice(0)) if (text.startsWith('!') || this.#told.delete(text)) this.went.push(text); else this.#judge(text, text.startsWith('/') ? 'command' : 'words', this.went, false);
  }
  /** Something of the box's runs, and no turn does. */
  runs(text: string, ms = 12, shell = false): void {
    this.#task = { text, shell, ms };
    this.is('busy');
  }
  /** What it is at, if something may be stopped. */
  get at(): string | null { return this.#turn?.prompt ?? this.#task?.text ?? null; }
  /** A text of more than ten thousand characters is shown by its beginning and its end; its pictures are kept in sight. */
  #shorten(then = () => {}): void {
    if (this.shortens === null) return;
    setTimeout(() => {
      const { text } = this;
      if (text.length <= 10_000) return;
      // Something pasted that is out of sight is words like the others from then on.
      const out = text.slice(500, -500).split(LABEL).map((p) => this.#pastes.get(p) ?? p).join('');
      this.text = `${text.slice(0, 500)}${(out.match(/\[Image #\d+\]/g) ?? []).join('')}[...Truncated text #${this.#out.push(out)} +${out.split('\n').length - 1} lines...]${text.slice(-500)}`;
      then();
    }, this.shortens);
  }
  /** All of it goes in, what was pasted between tags. */
  #whole(): string {
    const pieces = this.text.trim().split(/((?:\[Image #\d+\])*\[\.\.\.Truncated text #\d+ \+\d+ lines\.\.\.\])/), out = (mark: string) => this.#out[Number(/text #(\d+)/.exec(mark)![1]) - 1];
    const text = pieces.length < 3 ? pieces.join('') : pieces.map((p, i) => (i % 2 === 1 ? kept(out(p) ?? p) : kept(p))).join('');
    // Behind a slash, command or not, what was pasted is words like the others.
    const plain = text.startsWith('/');
    let told = '', after = false;
    for (const part of text.split(LABEL)) {
      const its = this.#pastes.get(part);
      if (its !== undefined) told += plain ? its : block(its); else told += `${after && !plain && part !== '' && !part.startsWith('\n') ? '\n' : ''}${part}`;
      after = its !== undefined || (after && part === '');
    }
    this.#was.set(told, this.text.trim());
    return told;
  }
  /** Something that waited in line is in the box again, as it was there. */
  #again(told: string): string { return this.#was.get(told) ?? told; }
  /** A prompt it puts back by itself is made of what it told Claude: a break at the end of something pasted is gone, and one right behind it. */
  #rebuilt(told: string): string {
    return told.replace(/\n\n<pasted_content id="[^"]*">\n([\s\S]*?)\n?<\/pasted_content id="[^"]*">\n\n?/g, (_, its: string) => this.#label(its.replace(/<\\(?=\/?pasted_content)/g, '<')));
  }
  #label(its: string): string {
    const breaks = its.split('\n').length - 1, mark = `[Pasted text #${++this.#labels}${breaks > 0 ? ` +${breaks} line${breaks > 1 ? 's' : ''}` : ''}]`;
    this.#pastes.set(mark, its);
    return mark;
  }
  /** A request or a menu is there: told first, drawn after a moment. */
  opens(what: string): void {
    this.is('waiting', what);
    setTimeout(() => { this.over = true; }, what === 'dialog open' ? 0 : 430);
  }

  order(m: ToBridge): void {
    const kind = m.t === 'fill' && m.text === '' ? 'empty' : m.t === 'free' && m.late ? 'late' : m.t;
    this.got.push(kind);
    if (m.t === 'free') { this.held = false; this.#expected = null; return; }
    if (m.t === 'welcome') return;
    setTimeout(() => {
      const odd = this.#instead.get(kind as Kind)?.shift(), answer = odd ? odd() : GOES_ON;
      if (!answer) return;
      const { why, ...more } = answer === GOES_ON ? this.#does(m) : answer;
      this.says({ t: 'did', n: m.n, ok: why === undefined, ...(why === undefined ? {} : { why }), ...more });
    }, Math.max(this.#stalled - Date.now(), 0) + 1);
  }
  #does(m: Order): Answer {
    if (m.t === 'hold') {
      const mine = ++this.#holds;
      this.held = true;
      setTimeout(() => { if (mine === this.#holds) { this.held = false; this.#expected = null; } }, 5000);
      return {};
    }
    if (m.t === 'commands') return { commands: this.commands };
    if (this.over) return { why: 'dialog' };
    if (m.t === 'read') return { text: this.text };
    if (m.t === 'fill') {
      if (!m.add) this.shell = false;
      this.text = (m.add ? this.text : '') + m.text;
      this.#shorten();
      return { text: this.text };
    }
    if (this.text !== m.text) return { why: 'changed', text: this.text };
    if (!this.held) return { why: 'free' };
    this.#expected = m;
    this.#gone = false;
    return {};
  }

  key(data: string): void {
    const pasted = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data)?.[1];
    const what: Kind | null = pasted !== undefined ? 'paste' : ({ [SIGN]: 'sign', [SIGNS]: 'signs', [MARK]: 'mark', '\r': 'enter', [SHIFT_TAB]: 'mode' } as const)[data] ?? null;
    this.got.push(what === 'enter' ? 'Enter' : what === 'sign' || what === 'signs' || what === 'mark' ? what : data);
    if (this.#stalled > Date.now()) setTimeout(() => this.#key(data, pasted, what), this.#stalled - Date.now()); else this.#key(data, pasted, what);
  }
  #key(data: string, pasted: string | undefined, what: Kind | null): void {
    if (this.over) {
      this.answered.push(data);
      if (data !== ESC || --this.levels !== 0) return;
      // It is there for a moment still.
      setTimeout(() => { this.over = false; this.levels = 1; }, SHUTS);
      // A request is declined, and the turn is over with it. A menu is only closed.
      if (this.#status === 'waiting') { if (this.#turn) this.#stops(); else this.is('idle'); }
      return;
    }
    const odd = what && this.#instead.get(what)?.shift();
    if (odd && odd() !== GOES_ON) return;
    if (this.view !== 'shut') { if (data === ESC && this.view === 'open') this.view = 'shut'; return; }
    if (data === UP) { this.#up(); return; }
    if (data === ESC) { this.#esc(); return; }
    if (data === SHIFT_TAB) { this.#turnsMode(); return; }
    if (pasted !== undefined) this.#paste(pasted.replace(/\r/g, '\n')); else if (data === '\r') this.#enter(); else this.#letters(data.replace(/\x1b\[(\d+)u/g, (_, n) => String.fromCodePoint(Number(n))));
  }
  #letters(all: string): void {
    for (const x of all) {
      if (this.vim === null || this.vim === 'insert') this.text = x === '\x7f' ? this.text.slice(0, -1) : this.text + x;
      else if (this.vim === 'normal' && x === 'i') this.vim = 'insert';
    }
  }
  #turnsMode(): void {
    this.mode = this.modes[(this.modes.indexOf(this.mode) + 1) % this.modes.length]!;
    if (!this.held) this.free.push(this.mode);
    setTimeout(() => this.says({ t: 'mode', mode: this.mode }), 5);
  }
  #esc(): void {
    if (this.escapes > 0) { this.escapes--; return; }
    if (this.vim === 'insert' || this.vim === 'visual') { this.vim = 'normal'; return; }
    if (this.at !== null && !this.#stopping) { this.#stops(); return; }
    // Twice in a moment with nothing to stop: a draft is gone, or the prompts to go back to are there.
    if (Date.now() - this.#escaped >= 800) this.#escaped = Date.now(); else if (this.text !== '') this.text = ''; else this.opens('dialog open');
  }
  /** What is in line goes in; else a prompt Claude had said nothing to is back in the box, if that is empty. */
  #stops(): void {
    const turn = this.#turn, task = this.#task, back = task ?? (turn?.rows === 0 ? { text: turn.prompt, shell: false, ms: 12 } : null);
    this.#stopping = true;
    setTimeout(() => {
      this.#turn = this.#task = null;
      this.#stopping = false;
      if (this.last && back && turn) { this.text = this.#rebuilt(back.text); this.says({ t: 'end', how: 'aborted', ms: 10 }, { t: 'box', by: 'engine' }); this.is('idle'); return; }
      if (!this.agents) this.is('idle');
      const over = () => { if (turn && !this.#turn) { this.#passed(); this.says({ t: 'end', how: 'aborted', ms: 10 }); } };
      if (this.ends > 0) setTimeout(over, this.ends); else over();
      if (this.line.length > 0) {
        const next = this.line.splice(0).join('\n'), its = { text: next, shell: false, ms: 315 };
        this.went.push(next);
        if (!this.agents) this.is('busy');
        this.#task = its;
        setTimeout(() => { if (this.#task === its) { this.#task = null; this.works(next, 0); } }, Math.max(this.ends, this.hook || 5));
        return;
      }
      if (back && this.text === '') setTimeout(() => { this.text = this.#rebuilt(back.text); if (back.shell) this.#turnsToShell(); this.says({ t: 'box', by: 'engine' }); this.#shorten(() => this.says({ t: 'box', by: 'engine' })); }, back.ms);
    }, 60);
  }
  /** What is in line, back in the box: words, as far as a command, which is the last of its own; commands for the shell alone, when nothing else is there. */
  #up(): void {
    const words = this.line.filter((x) => !x.startsWith('!')), before = this.atOnce ? -1 : words.slice(0, -1).findLastIndex((x) => x.startsWith('/'));
    if (words.length > 0) {
      const back = words.slice(before + 1);
      for (const x of back) this.line.splice(this.line.lastIndexOf(x), 1);
      this.text = [...back.map((x) => this.#again(x)), ...(this.text ? [this.text] : [])].join('\n');
    } else if (this.text !== '') return;
    else if (this.line.length > 0) { this.text = this.line.pop()!.slice(1); this.#turnsToShell(); } else this.text = ['An older prompt', 'One before it'][this.#older++] ?? '';
    const by = words.length > 0 || this.shell ? 'engine' : 'history';
    setTimeout(() => { this.says({ t: 'box', by }); this.#shorten(() => this.says({ t: 'box', by })); }, 3);
  }
  #turnsToShell(): void {
    this.shell = true;
    this.#drawn = false;
    setTimeout(() => { this.#drawn = true; }, 50);
  }
  #paste(text: string): void {
    if (this.text === '' && !this.shell && text.startsWith('!')) { this.shell = true; this.text = text.slice(1); return; }
    if (/^(?:\/|[A-Z]:[\\/]).*\.(?:png|jpg)$/.test(text)) { this.pasted.push(text); setTimeout(() => { this.text += `${this.text.endsWith(']') || (this.spaced && /[^\p{L}\p{N}]$/u.test(this.text)) ? ' ' : ''}[Image #${++this.#labels}]`; }, 20); return; }
    // In a paste a tab is four blanks. The same one again opens the first.
    const typed = text.replace(/\t/g, '    '), its = typed.replace(DIRECTION, ''), same = [...this.#pastes].find(([mark, was]) => was === its && this.text.includes(mark));
    this.#asks ||= its !== typed;
    if (!FOLDED(typed)) { this.text += its; return; }
    setTimeout(() => {
      if (same) { this.text = this.text.replace(same[0], () => its); return; }
      this.text += this.#label(its);
    }, 8);
  }
  #enter(): void {
    if (this.#asks) { this.#asks = false; return; }
    if (this.vim === 'visual') return;
    const { shell } = this, leaves = !shell && LEAVES.has(this.text.trim()), text = leaves ? '/exit' : this.#whole();
    // Of a name it knows it is a command whatever comes before it; else a blank there makes it words.
    const name = /^\/([^\s/]+)(?=\s|$)/.exec(text)?.[1], command = name !== undefined && (this.text.startsWith('/') || this.#knows(CALLED[name] ?? name));
    if (text === '') return;
    this.text = '';
    this.shell = false;
    setTimeout(() => { this.#gone = true; this.says({ t: 'box', by: 'clear' }); setTimeout(() => this.goesIn(shell ? `!${text}` : text, shell ? 'shell' : command ? 'command' : 'words'), 3); }, 10);
  }

  /** Its own, whatever its list says, and those added to the list. */
  #knows(name: string): boolean { return COMMANDS.has(name) || this.commands.some((c) => c.name === name); }
  /** Something from its box goes in; or from its line, where nobody pressed Enter just now. */
  goesIn(text: string, as: SendAs = 'words'): void {
    const working = this.#status !== 'idle', command = as === 'command' ? /^\/([^\s/]+)\s*([\s\S]*)$/.exec(text) : null;
    if (as === 'shell') { (working ? this.line : this.went).push(text); return; }
    // Without a word goes in line what begins with a slash, and all that comes while something but a turn runs.
    if (!command && working && (text.startsWith('/') || this.#task)) { this.line.push(text); return; }
    if (!command) {
      this.#judge(text, 'words', working ? this.line : this.went, working);
      if (working) this.#told.add(text); else if (this.went.at(-1) === text) this.heard(text);
      return;
    }
    // With words after it, a name in another case is nobody's.
    const asked = command[2]!.trim() === '' ? command[1]!.toLowerCase() : command[1]!, name = CALLED[asked] ?? asked;
    if (!this.#knows(name)) return;
    if (working && !AT_ONCE.has(name)) { this.line.push(text); return; }
    this.#judge(`/${name} ${command[2]}`.trim(), 'command', this.went, false);
  }
  #judge(text: string, as: SendAs, to: string[], waits: boolean): void {
    if (as === 'words') { this.#judged(text, (w) => { const its = w.pasted ? reads : bare; return w.as === 'words' && its(w.whole ?? w.text) === its(text); }, to, waits); return; }
    const [, name, args] = /^\/([^\s/]+)\s*([\s\S]*)$/.exec(text)!;
    this.#judged(text, (w) => w.as === 'command' && w.name === name && w.args === args, to, waits, true);
  }
  #judged(text: string, fits: (w: Expected) => boolean, to: string[], waits: boolean, command = false): void {
    const w = this.#expected;
    if (w && !fits(w)) {
      if (this.text === w.text) { to.push(text); return; }
      this.#expected = null;
      this.says({ t: 'stray', text });
      // A prompt it stops comes back in the box.
      if (!command) setTimeout(() => { this.text = this.#again(text); this.says({ t: 'box', by: 'engine' }); this.#shorten(() => this.says({ t: 'box', by: 'engine' })); }, 15);
      return;
    }
    this.#expected = null;
    to.push(text);
    if (command && text === '/exit' && this.exits) { this.exits(); return; }
    if (w) this.says(waits ? { t: 'heard', waits: true } : { t: 'heard' });
  }

  screen(): string[] { return this.view !== 'shut' ? ['❯ An older prompt', '', RULE, '  Showing detailed transcript · ctrl+o to toggle'] : ['❯ An older prompt', '', RULE, ...`${this.shell && this.#drawn ? '!' : '❯'} ${this.text}`.split('\n'), RULE, this.shell && this.#drawn ? '  ! for shell mode' : '  ? for shortcuts']; }
}

export const T = 't1';
const HELLO: Hello = { t: 'hello', v: 1, terminal: T, session: 's1', version: '2.1.358', can: ['write'] };

/** A terminal with a Claude session, whose bridge takes orders, and the chat's hand on it. */
export function chatBox() {
  const there = { is: true, session: 's1' as string | null, told: () => {}, without: 'away' as Exclude<BridgeState, 'on'>, typedAt: 0, screen: true };
  const orders: Orders = new Orders((_, m) => { if (there.is) claude.order(m); return there.is; });
  const lives = new Lives({ without: () => there.without, screen: () => Promise.resolve(claude.screen()), told: () => there.told() });
  const said = (...m: FromBridge[]) => { if (!there.is) return; lives.said(T, m); orders.said(T, m); };
  const claude = new ClaudeBox(said);
  const lock = new AnswerBook(), schedules: ScheduledPrompt[] = [], drafts = new DraftTracker();
  const key = (data: string) => { drafts.note(T, data, lives.of(T).status === 'waiting'); claude.key(data); };
  const hand = new Hand({
    orders, lock, live: (id) => lives.of(id), session: () => there.session, key: (_, data) => key(data),
    screen: () => (there.screen ? Promise.resolve({ lines: claude.screen() }) : Promise.reject(new Error('no screen'))), schedules: () => schedules, typed: () => there.typedAt
  });
  lives.said(T, [{ t: 'now', status: 'idle', mode: 'default', turn: null, step: null }]);
  orders.bridge(T, HELLO);
  /** Its line is cut; or it never had one. */
  const cut = (why: Exclude<BridgeState, 'on'> = 'away') => { there.is = false; there.without = why; orders.bridge(T, null); lives.gone(T); };
  claude.exits = () => { there.session = null; cut(); };
  return {
    claude, hand, orders, lives, lock, schedules, said, cut,
    /** Called whenever its bridge told something. */
    hear: (told: () => void) => { there.told = told; },
    /** A key of a person's, in a window that shows the terminal. */
    types: (data: string) => { there.typedAt = Date.now(); key(data); },
    /** Whether something is taken to be in its box by who follows all that is typed there, and sees nothing of the box: atelierd, which types no scheduled prompt behind a draft. */
    counts: () => drafts.has(T),
    /** Its screen can't be read, or can again. */
    unreadable: (is = true) => { there.screen = !is; },
    /** Its terminal has another session now, or none. */
    session: (s: string | null) => { there.session = s; },
    /** Its bridge is that of an older Atelier: it only tells. */
    older: () => { orders.bridge(T, { ...HELLO, can: [] }); },
    /** What its Claude calls comes from code it writes. */
    code: () => { orders.bridge(T, { ...HELLO, code: true }); },
    /** One is there: that of a Claude that has just begun. */
    back: () => { there.is = true; claude.begins(); orders.bridge(T, HELLO); said({ t: 'now', status: 'idle', mode: 'default', turn: null, step: null }); }
  };
}
