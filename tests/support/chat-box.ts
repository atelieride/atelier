// Claude Code's prompt box and what its bridge tells of it, as the real one does (tests/claude proves the same there): for
// the tests of what Atelier puts in the box and of the keys it types. Its times are the real one's, more or less.
import type { BridgeStatus, FromBridge, Hello, Order, ToBridge } from '@shared/chat/bridge';
import type { SendAs } from '@shared/chat/text';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { Hand } from '../../src/main/chat/hand';
import { Lives } from '../../src/main/chat/lives';
import { Orders } from '../../src/main/chat/orders';
import { AnswerBook } from '../../src/main/session-control/answers';

const RULE = '─'.repeat(40);
/** Commands that run at once whatever Claude does, and the names Claude Code calls some by. */
const AT_ONCE = new Set(['status', 'model', 'effort', 'help', 'usage']), CALLED: Record<string, string> = { cost: 'usage', settings: 'config', quit: 'exit' };
/** Words it takes for a command, when there is nothing else. */
const LEAVES = new Set(['exit', 'quit', ':q', ':wq']);
const COMMANDS = new Set(['clear', 'compact', 'config', 'context', 'effort', 'exit', 'help', 'model', 'status', 'tidy', 'usage']);
type Kind = Order['t'] | 'enter' | 'paste';
type Expected = Extract<Order, { t: 'expect' }>;
type Answer = { why?: string; text?: string };
const GOES_ON: Answer = {};

export class ClaudeBox {
  text = '';
  shell = false;
  /** Something is drawn over the box, which has the keys. */
  over = false;
  /** Permission checks wait. */
  held = false;
  /** Everything asked of it and typed there, in order. */
  readonly got: string[] = [];
  /** Keys that reached what is open over the box. */
  readonly answered: string[] = [];
  /** What went in, and what waits in line. */
  readonly went: string[] = [];
  readonly line: string[] = [];
  #status: BridgeStatus = 'idle';
  #expected: Expected | null = null;
  #pictures = 0;
  #holds = 0;
  readonly #instead = new Map<Kind, (() => Answer | void)[]>();

  constructor(private readonly says: (...m: FromBridge[]) => void) {}

  /** The next time that is asked of it, or typed there, this happens in its place; what it gives back is the answer. */
  instead(of: Kind, does: () => Answer | void): void { this.#instead.set(of, [...this.#instead.get(of) ?? [], does]); }
  /** The next time this comes first. */
  before(of: Kind, does: () => unknown): void { this.instead(of, () => { does(); return GOES_ON; }); }

  is(status: BridgeStatus, what?: string): void {
    this.#status = status;
    this.says({ t: 'state', status, for: what });
  }
  /** A request or a menu is there: told first, drawn after a moment. */
  opens(what: string): void {
    this.is('waiting', what);
    setTimeout(() => { this.over = true; }, what === 'dialog open' ? 0 : 430);
  }

  order(m: ToBridge): void {
    this.got.push(m.t);
    if (m.t === 'free') { this.held = false; this.#expected = null; return; }
    if (m.t === 'welcome') return;
    setTimeout(() => {
      const odd = this.#instead.get(m.t)?.shift(), answer = odd ? odd() : GOES_ON;
      if (!answer) return;
      const { why, ...more } = answer === GOES_ON ? this.#does(m) : answer;
      this.says({ t: 'did', n: m.n, ok: why === undefined, ...(why === undefined ? {} : { why }), ...more });
    }, 1);
  }
  #does(m: Order): Answer {
    if (m.t === 'hold') {
      const mine = ++this.#holds;
      this.held = true;
      setTimeout(() => { if (mine === this.#holds) { this.held = false; this.#expected = null; } }, 5000);
      return {};
    }
    if (m.t === 'commands' || m.t === 'stop') return {};
    if (this.over) return { why: 'dialog' };
    if (m.t === 'read') return { text: this.text };
    if (m.t === 'fill') {
      if (!m.add) this.shell = false;
      this.text = (m.add ? this.text : '') + m.text;
      return { text: this.text };
    }
    if (this.text !== m.text) return { why: 'changed', text: this.text };
    if (!this.held) return { why: 'free' };
    this.#expected = m;
    return {};
  }

  key(data: string): void {
    this.got.push(data === '\r' ? 'Enter' : data);
    const pasted = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data)?.[1];
    if (this.over) { this.answered.push(data); return; }
    const what = pasted !== undefined ? 'paste' : data === '\r' ? 'enter' : null, odd = what && this.#instead.get(what)?.shift();
    if (odd && odd() !== GOES_ON) return;
    if (pasted !== undefined) this.#paste(pasted.replace(/\r/g, '\n')); else if (data === '\r') this.#enter(); else this.text += data;
  }
  #paste(text: string): void {
    if (this.text === '' && !this.shell && text.startsWith('!')) { this.shell = true; this.text = text.slice(1); return; }
    if (/^(?:\/|[A-Z]:[\\/]).*\.(?:png|jpg)$/.test(text)) { setTimeout(() => { this.text += `[Image #${++this.#pictures}]`; }, 20); return; }
    const breaks = text.split('\n').length - 1;
    this.text += text.length > 800 || breaks > 2 ? `[Pasted text #1 +${breaks} lines]` : text;
  }
  #enter(): void {
    const { shell } = this, leaves = !shell && LEAVES.has(this.text.trim()), text = leaves ? '/exit' : this.text.trim();
    // Of a name it knows it is a command whatever comes before it; else a blank there makes it words.
    const name = /^\/([^\s/]+)(?=\s|$)/.exec(text)?.[1], command = name !== undefined && (this.text.startsWith('/') || COMMANDS.has(CALLED[name] ?? name));
    if (text === '') return;
    this.text = '';
    this.shell = false;
    setTimeout(() => { this.says({ t: 'box', by: 'clear' }); setTimeout(() => this.goesIn(shell ? `!${text}` : text, shell ? 'shell' : command ? 'command' : 'words'), 3); }, 10);
  }

  /** Something from its box goes in; or from its line, where nobody pressed Enter just now. */
  goesIn(text: string, as: SendAs = 'words'): void {
    const working = this.#status !== 'idle', command = as === 'command' ? /^\/([^\s/]+)\s*([\s\S]*)$/.exec(text) : null;
    if (as === 'shell') { (working ? this.line : this.went).push(text); return; }
    // What begins with a slash goes in line without a word.
    if (!command && working && text.startsWith('/')) { this.line.push(text); return; }
    if (!command) { this.#judged(text, (w) => w.as === 'words' && w.text.trim() === text, working ? this.line : this.went, working); return; }
    const name = CALLED[command[1]!] ?? command[1]!;
    if (!COMMANDS.has(name)) return;
    if (working && !AT_ONCE.has(name)) { this.line.push(text); return; }
    this.#judged(`/${name} ${command[2]}`.trim(), (w) => w.as === 'command' && w.names.includes(name) && w.args === command[2]!.trim(), this.went, false, true);
  }
  #judged(text: string, fits: (w: Expected) => boolean, to: string[], waits: boolean, command = false): void {
    const w = this.#expected;
    if (w && !fits(w)) {
      if (this.text === w.text) { to.push(text); return; }
      this.#expected = null;
      this.says({ t: 'stray', text });
      // A prompt it stops comes back in the box.
      if (!command) setTimeout(() => { this.text = text; this.says({ t: 'box', by: 'engine' }); }, 15);
      return;
    }
    this.#expected = null;
    to.push(text);
    if (w) this.says(waits ? { t: 'heard', waits: true } : { t: 'heard' });
  }

  screen(): string[] { return ['❯ An older prompt', '', RULE, ...`${this.shell ? '!' : '❯'} ${this.text}`.split('\n'), RULE, this.shell ? '  ! for shell mode' : '  ? for shortcuts']; }
}

export const T = 't1';
const HELLO: Hello = { t: 'hello', v: 1, terminal: T, session: 's1', version: '2.1.358', can: ['write'] };

/** A terminal with a Claude session, whose bridge takes orders, and the chat's hand on it. */
export function chatBox() {
  const there = { is: true, session: 's1' as string | null };
  const orders: Orders = new Orders((_, m) => { if (there.is) claude.order(m); return there.is; });
  const lives = new Lives({ without: () => 'away', screen: () => Promise.resolve(claude.screen()), told: () => {} });
  const said = (...m: FromBridge[]) => { if (!there.is) return; lives.said(T, m); orders.said(T, m); };
  const claude = new ClaudeBox(said);
  const lock = new AnswerBook(), schedules: ScheduledPrompt[] = [];
  const hand = new Hand({
    orders, lock, live: (id) => lives.of(id), session: () => there.session, key: (_, data) => claude.key(data),
    screen: () => Promise.resolve({ lines: claude.screen() }), schedules: () => schedules
  });
  lives.said(T, [{ t: 'now', status: 'idle', mode: 'default', turn: null, step: null }]);
  orders.bridge(T, HELLO);
  return {
    claude, hand, lock, schedules, said,
    /** Its terminal has another session now, or none. */
    session: (s: string | null) => { there.session = s; },
    /** Its line is cut. */
    cut: () => { there.is = false; orders.bridge(T, null); lives.gone(T); }
  };
}
