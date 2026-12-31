// What Claude Code asks the person, and their answers from the chat. The conversation's own requests come each on a line,
// held by the hook's program, and the answer goes back on that line and no other: what a card shows is what its answer is
// given to. Nothing is said on a line but that answer. One that closes with nothing said leaves the request where it was
// all along, in the terminal, which is why letting go is what is done whenever anything isn't as expected.
// A request with no line is an agent's, or one that no hook told of. It is answered where it is drawn, with the digit of
// an option, once the dialog in front is found to be its own.
import type { Answer, Answered, AnsweredIn, Ask, Given, Replied } from '@shared/chat/asks';
import type { LiveState } from '@shared/chat/live';
import { callRow } from '@shared/chat/tool';
import type { TerminalInfo } from '@shared/protocol';
import { waitKind } from '@shared/session-view';
import { readDialog } from '../remote/dialog';
import type { ScreenView } from '../remote/prompt';
import type { AnswerBook } from '../session-control/answers';
import type { Call } from './file';
import { not, pause, type Hand, type Held, type Not } from './hand';
import { answerThere, putBack, putBackUnseen, type Among, type KeysDeps } from './keyed';
import { Looks } from './looks';
import { answerTo, requestOf, requestOfCall, type Request, type Shown } from './request';
import { answers, asksThere, frontOf, whoAsks, type Front } from './screen-asks';

/** The line of a request: what is said at its other end is the request, and what is said here is what the hook prints. */
export interface AskLine {
  on(ev: 'data', cb: (text: string) => void): unknown;
  on(ev: 'end' | 'close', cb: () => void): unknown;
  end(text: string, said: () => void): unknown;
  destroy(): unknown;
}

/** One that is over: where it was answered. */
export interface Was { n: number; in: AnsweredIn }

export interface AsksDeps extends KeysDeps {
  /** What a terminal's bridge told so far. */
  live(id: string): LiveState;
  terminal(id: string): TerminalInfo | undefined;
  /** The session a terminal has now. */
  session(id: string): string | null;
  /** Who types in a terminal, one at a time, and who answered there from elsewhere. */
  answers(): Pick<AnswerBook, 'hold' | 'release' | 'end' | 'last'>;
  /** What those call the wait a terminal is in. */
  waitKey(t: TerminalInfo): string | null;
  /** Whether a window shows its conversation. */
  shows(id: string): boolean;
  /** Claude's calls that have no result yet, as they were made. */
  calls(id: string): Promise<readonly Call[]>;
  /** Runs with the terminal to itself, and no request opening meanwhile. */
  with: Hand['with'];
  /** One of a session's calls was answered from here. */
  keep(session: string, one: Answered): void;
  /** The requests of a terminal are others. `was`: one that isn't there any more. */
  changed(id: string, was?: Was): void;
}

/** A request says all of it within this time, in so many characters, more than any model writes: it is asked in the terminal otherwise. */
const WHOLE_MS = 10_000, MOST_CHARS = 2_000_000;
/** Claude Code says that it waits for the person within this, or it doesn't. */
const WAITS_MS = 1000;
/** Nobody answers this soon: news that Claude goes on is of the request before one as young as this. */
const YOUNG_MS = 200;
/** The lines of calls made together come one after the other within this, in any order. */
const TOGETHER_MS = 500;
/** Where a plan may go on in Auto its dialog says so: how long its card waits for that, for how long after it has it still, and how often it is looked for. */
const PLAN_MS = 1000, LATE_MS = 10_000, SEE_MS = 100;
/** Whoever else types there is waited for as long; and after an answer they wait, until its dialog is gone, or this. */
const LOCK_MS = 5000, LOOK_MS = 20, SETTLES_MS = 400;
/** What is in front isn't known: it may only be half drawn; a line may still come for it; and then something else asks. */
const DRAWS_MS = 400, LINE_MS = 700, STRANGE_MS = 1500;
/** So many looks in a row at a terminal where nobody asks: what was asked there is answered. */
const NOBODY = 2;
/** What was put aside there goes back once nothing is asked for so long; it is tried again as often. */
const PUT_BACK_MS = 1000;
/** Of those that are over, how many are known. */
const KNOWN = 200;
/** In one terminal, at once. */
const MOST = 50;

interface Open {
  /** As it is told, but for what only its dialog says. */
  ask: Ask;
  r: Request;
  /** null: it is answered with a key. */
  line: AskLine | null;
  /** The call it is about, by its id; null: not known. */
  call: string | null;
  /** When Claude Code told of it; null: it was found in the terminal, who knows how long after. */
  told: number | null;
  /** Its dialog was in front. */
  seen: boolean;
  /** The answer that is on its way from here. */
  given?: Given;
}
interface Its {
  /** As they came. */
  open: Open[];
  /** Lines with nothing to show yet, each with what forgets it. */
  coming: Map<AskLine, () => void>;
  /** Whole, and not said to be waited for. */
  unsaid: { r: Request; line: AskLine | null }[];
  /** When one last came that isn't among these; 0: none that may be asked now. */
  missed: number;
  /** Plans whose dialog is looked for, for what it alone says. */
  plans: Set<AskLine>;
  /** What couldn't be done yet is tried again. */
  again: ReturnType<typeof setTimeout> | null;

  /** What was in front at the last look, and what is told of it, since when; null: none of these. */
  front: { o: Open; is: Front; ask: Ask; at: number } | null;
  /** Since when none of these is; and what is told in its place, once that is long enough. */
  strange: number | null;
  some: Ask | null;
  /** How many looks in a row found nobody asking. */
  nobody: number;

  /** The last answer given here. */
  last: Promise<unknown>;
  /** The one answered last, while its dialog may still be there; and what ends the wait for that. */
  settles: { call: string | null; done: () => void } | null;
  /** The one that is being answered with keys; `typed`: one of them went. */
  keyed: { o: Open; typed: boolean } | null;
  /** What a person had typed there is put aside, to be put back; 'back': it is being. `quiet`: since when nothing is asked. */
  aside: 'aside' | 'back' | null;
  quiet: number | null;
  /** Claude is being stopped from the chat. */
  stopping: number;
  /** When the last answer from elsewhere that is known to be one of these was given. */
  counted: number;
  /** What windows were told last. */
  told: readonly Ask[];
}

export class Asks {
  readonly #all = new Map<string, Its>();
  readonly #was = new Map<number, AnsweredIn>();
  readonly #looks = new Looks({ news: (id) => this.#news(id), look: (id) => this.#look(id) });
  #n = 0;

  constructor(private readonly d: AsksDeps) {}

  /** What is asked in a terminal, the first of it in front. */
  of(id: string): Ask[] { const its = this.#all.get(id); return its ? listOf(its) : []; }

  /** A request's line, and what it said already. */
  ask(line: AskLine, id: string, said: string): void {
    const its = this.#its(id), parts = [said];
    let chars = said.length;
    // Nobody would answer that many.
    if (its.coming.size >= MOST) { its.missed = Date.now(); line.destroy(); return; }
    const forget = () => { clearTimeout(late); its.coming.delete(line); };
    const whole = () => { if (!its.coming.has(line)) return; forget(); this.#came(its, line, id, parts.join('')); };
    const lost = () => { forget(); its.missed = Date.now(); line.destroy(); };
    const late = setTimeout(lost, WHOLE_MS);
    its.coming.set(line, forget);
    line.on('data', (text) => {
      if (!its.coming.has(line)) return;
      parts.push(text);
      if ((chars += text.length) > MOST_CHARS) lost(); else if (text.includes('\n')) whole();
    });
    line.on('end', whole);
    line.on('close', () => { forget(); this.#cut(id, line); });
    if (said.includes('\n')) whole();
  }

  /** Something changed in what is known of its session, or a window shows it now. */
  heard(id: string): void {
    const waits = this.#waits(id), its = this.#all.get(id) ?? (waits ? this.#its(id) : null);
    if (!its) return;
    this.#hear(id, its, waits);
    this.#looks.heard(id);
  }

  /** Hears again in a while. */
  #again(id: string, its: Its, ms: number): void { its.again ??= setTimeout(() => { its.again = null; if (this.#all.get(id) === its) this.heard(id); }, ms); }

  #hear(id: string, its: Its, waits: boolean): void {
    if (waits) for (const { r, line } of its.unsaid.splice(0)) void this.#opens(its, line, id, r);
    if (its.open.length > 0 || its.settles) {
      const over = new Set(this.d.live(id).blocks.flatMap((b) => (b.kind === 'call' && b.done !== null ? [b.key] : [])));
      for (const o of [...its.open]) if (o.call !== null && over.has(o.call)) this.#over(its, id, o);
      if (!waits || (its.settles && its.settles.call !== null && over.has(its.settles.call))) its.settles?.done();
    }
    if (waits) { its.quiet = null; return; }
    const now = Date.now(), quiet = its.quiet ??= now, left = now - YOUNG_MS, young = its.open.filter((o) => o.ask.at > left), { some } = its;
    Object.assign(its, { front: null, strange: null, some: null, nobody: 0 });
    // An agent's request is told of before Claude Code says that it waits.
    if (now - its.missed >= WAITS_MS) its.missed = 0;
    for (const o of its.open.filter((x) => !young.includes(x))) this.#over(its, id, o);
    if (some) this.#gone(its, id, some, this.#where(its, id, some));
    if (young.length > 0) this.#again(id, its, young[0]!.ask.at - left);
    // An agent's next one comes right after the answer to its last.
    if (its.aside === 'aside') { if (now - quiet >= PUT_BACK_MS) void this.#putBack(id, its); else this.#again(id, its, quiet + PUT_BACK_MS - now); }
  }

  /** These are the terminals there are: what their hooks say counts where no bridge tells. */
  terminals(all: readonly TerminalInfo[]): void {
    const ids = new Set(all.map((t) => t.id));
    for (const [id, its] of [...this.#all]) {
      const session = ids.has(id) ? this.d.session(id) : null;
      for (const o of its.open.filter((x) => x.r.session !== session)) this.#over(its, id, o, 'over');
      if (!ids.has(id)) this.#drop(id, its);
    }
    for (const id of ids) this.heard(id);
  }

  /** Claude is being stopped from the chat, until the function given back is called: what it asked is nobody's answer. */
  stopping(id: string): () => void {
    const its = this.#its(id);
    its.stopping++;
    return () => { its.stopping--; };
  }

  /** The answer to one of them. */
  answer(id: string, n: number, a: Answer): Promise<Replied> {
    const its = this.#all.get(id);
    if (!its) return Promise.resolve(this.#notThere(n));
    const mine = its.last.then(() => this.#answer(its, id, n, a));
    its.last = mine.catch(() => {});
    return mine;
  }

  /** Nobody can answer from here any more: every request is the terminal's alone. What was put aside there goes back, unless Atelier `quits`. */
  clear(quits = false): void {
    for (const [id, its] of [...this.#all]) {
      if (its.aside && !quits) this.#held(id, () => true, () => putBackUnseen(this.d, id)).catch(() => {});
      this.#drop(id, its);
    }
  }

  #drop(id: string, its: Its): void {
    this.#all.delete(id);
    this.#looks.stop(id);
    const lines = [...its.coming.keys(), ...its.unsaid.map((x) => x.line), ...its.plans, ...its.open.map((o) => o.line)];
    for (const forget of [...its.coming.values()]) forget();
    its.open = [];
    its.plans.clear();
    for (const line of lines) line?.destroy();
    clearTimeout(its.again ?? undefined);
  }

  #its(id: string): Its {
    let its = this.#all.get(id);
    if (!its) {
      this.#all.set(id, its = {
        open: [], coming: new Map(), unsaid: [], missed: 0, plans: new Set(), again: null, front: null, strange: null, some: null, nobody: 0,
        last: Promise.resolve(), settles: null, keyed: null, aside: null, quiet: null, stopping: 0, counted: 0, told: []
      });
    }
    return its;
  }

  /** Whether Claude Code says that it waits for the person. */
  #waits(id: string): boolean {
    const live = this.d.live(id), t = this.d.terminal(id);
    return live.bridge === 'on' ? live.status === 'waiting' : t !== undefined && !t.asleep && waitKind(t.session) !== null;
  }

  #came(its: Its, held: AskLine, id: string, text: string): void {
    const r = requestOf(text), known = r !== null && its.open.length + its.unsaid.length + its.plans.size < MOST;
    // An agent's isn't drawn, and nothing goes on, while its line is held.
    const line = known && !r.agent ? held : null;
    if (!line) held.destroy();
    if (!known) { its.missed = Date.now(); return; }
    if (this.#waits(id)) { void this.#opens(its, line, id, r); return; }
    its.unsaid.push({ r, line });
    setTimeout(() => { if (this.#letGo(its, (x) => x.r === r)) its.missed = Date.now(); }, WAITS_MS);
  }

  /** One that isn't waited for: it is the terminal's, if anybody's. */
  #letGo(its: Its, is: (x: Its['unsaid'][number]) => boolean): boolean {
    const at = its.unsaid.findIndex(is);
    if (at >= 0) its.unsaid.splice(at, 1)[0]!.line?.destroy();
    return at >= 0;
  }

  async #opens(its: Its, line: AskLine | null, id: string, r: Request): Promise<void> {
    let { shown } = r, auto: boolean | null = false;
    if (line && shown.k === 'plan') {
      its.plans.add(line);
      auto = await this.#offersAuto(id, PLAN_MS);
      if (!its.plans.delete(line)) return;
      shown = { ...shown, auto: auto === true };
    }
    if (r.session !== this.d.session(id) || !this.#waits(id)) { its.missed = Date.now(); line?.destroy(); return; }
    const call = r.agent ? null : this.#callOf(id, r, its.open.flatMap((o) => (o.line ? [o.call] : [])));
    // Its line is late: it was found in the terminal before. An answer to that one, on its way, may be none to this.
    const there = line && call !== null ? its.open.find((o) => o.line === null && o.call === call) : undefined;
    if (there) this.#over(its, id, there);
    const o = this.#add(its, id, { ...r, shown }, line, call, there ? null : Date.now());
    this.#tell(its, id);
    if (auto === null) void this.#later(its, id, o);
  }

  /** The dialog of a plan that takes long to draw: what it offers beside is said once it is there. */
  async #later(its: Its, id: string, o: Open): Promise<void> {
    const is = () => its.open.includes(o) && o.line !== null, { shown } = o.r;
    if (shown.k !== 'plan' || !await this.#offersAuto(id, LATE_MS, is) || !is()) return;
    o.r = { ...o.r, shown: { ...shown, auto: true } };
    o.ask = { ...o.ask, auto: true } as Ask;
    this.#tell(its, id);
  }

  #add(its: Its, id: string, r: Request, line: AskLine | null, call: string | null, told: number | null): Open {
    const at = Date.now(), { shown } = r, ask: Ask = { n: ++this.#n, at, who: r.agent?.name ?? null, by: line ? 'line' : null, ...shown }, o: Open = { ask, r, line, call, told, seen: false };
    // The terminal asks in the order of the calls, whichever hook is here first.
    const calls = this.d.live(id).blocks.map((b) => b.key), before = its.open.findIndex((o) => call !== null && o.call !== null && o.ask.at > at - TOGETHER_MS && calls.indexOf(o.call) > calls.indexOf(call));
    its.open.splice(before < 0 ? its.open.length : before, 0, o);
    return o;
  }

  /** Whether the dialog of the plan in front lets it go on in Auto; null: it wasn't there in time, while it `is` asked. */
  async #offersAuto(id: string, ms: number, is = () => true): Promise<boolean | null> {
    for (const end = Date.now() + ms; is() && Date.now() < end; await pause(SEE_MS)) {
      const d = await this.d.screen(id).then((view) => readDialog(view, 'plan'), () => null);
      if (d?.kind === 'plan') return d.options.some((o) => /\bauto mode\b/i.test(o.label));
    }
    return null;
  }

  /** The call a request is about: the first that has no result and was given the same, or the only one with that tool. */
  #callOf(id: string, r: Request, taken: readonly (string | null)[]): string | null {
    const all = this.d.live(id).blocks.filter((b) => b.kind === 'call' && b.done === null && b.tool === r.tool && !taken.includes(b.key));
    const about = (row: ReturnType<typeof callRow>) => (row?.k === 'tool' ? JSON.stringify(row.what) : null), its = about(callRow({ tool: r.tool, id: '', input: r.input, at: null }));
    return (all.find((b) => its !== null && about(b.item) === its) ?? (all.length === 1 ? all[0] : undefined))?.key ?? null;
  }

  /** A line closed at its other end, and with it its request: nobody would hear the answer. */
  #cut(id: string, line: AskLine): void {
    const its = this.#all.get(id), o = its?.open.find((x) => x.line === line);
    if (!its) return;
    this.#letGo(its, (x) => x.line === line);
    its.plans.delete(line);
    if (o) this.#over(its, id, o, 'over');
  }

  // --- What is in front in the terminal ----------------------------------------------------------------------------

  /** What a look may find another in front after; null: nobody has to look. */
  #news(id: string): string | null {
    const its = this.#all.get(id), live = this.d.live(id);
    // Whoever answers there looks for itself.
    if (!its || its.keyed || !this.d.shows(id) || !this.#waits(id)) return null;
    // One alone that has its line is known without.
    if (its.open.length === 1 && its.open[0]!.line) return null;
    if (its.open.length === 0 && isMenu(live)) return null;
    return [live.waiting, ...its.open.map((o) => o.ask.n), this.d.lastInput(id), this.d.answers().last(id)?.at].join(' ');
  }

  /**
   * All that may be there. `told`: Claude Code told of each. It doesn't of some that it asks for in Auto, or while it plans;
   * which it does isn't known without a bridge. Then every call of Claude's that has no result may be asked for as well.
   */
  async #among(its: Its, id: string): Promise<Among & { calls: Calls }> {
    const { mode } = this.d.live(id), told = its.missed === 0 && (mode === 'default' || mode === 'acceptEdits'), calls = told ? [] : await this.#calls(its, id);
    return { all: [...its.open.map((o) => o.r), ...calls.map((x) => x.r)], told, known: its.open.length, calls };
  }
  async #calls(its: Its, id: string): Promise<Calls> {
    const session = this.d.session(id), calls = session === null ? [] : await this.d.calls(id).catch(() => []);
    return calls.flatMap((c) => { const r = its.open.some((o) => o.call === c.id) ? null : requestOfCall(session!, c.tool, c.input); return r ? [{ r, call: c.id }] : []; });
  }

  async #look(id: string): Promise<void> {
    const its = this.#all.get(id);
    if (!its) return;
    const view = await this.d.screen(id), { all, told, known, ...more } = await this.#among(its, id);
    let front = frontOf(view, all, told, known), { calls } = more;
    // With no line for it, it is about one of Claude's calls, or it isn't known.
    if (!front && told && this.#hasNoLine(its, id)) {
      calls = await this.#calls(its, id);
      front = frontOf(view, [...its.open.map((o) => o.r), ...calls.map((x) => x.r)], false, its.open.length);
    }
    if (!this.#isStill(its, id)) return;
    const one = calls.find((x) => x.r === front?.r);
    // One may only be late.
    if (one && !this.#hasNoLine(its, id)) front = null; else if (one) this.#add(its, id, one.r, null, one.call, null);
    this.#saw(its, id, view, front);
  }
  #isStill(its: Its, id: string): boolean { return this.#all.get(id) === its && this.#waits(id); }

  /** No line comes for what is in front there: none was heard for a while, or the session has none. */
  #hasNoLine(its: Its, id: string): boolean {
    const { bridge } = this.d.live(id);
    return (bridge !== 'on' && bridge !== 'old' && bridge !== 'away') || (its.strange !== null && Date.now() - its.strange >= LINE_MS);
  }

  #saw(its: Its, id: string, view: ScreenView, is: Front | null): void {
    const o = its.open.find((x) => x.r === is?.r), now = Date.now(), live = this.d.live(id), told = live.bridge === 'on', asks = o !== undefined || asksThere(view);
    if (o) {
      const ask = toldOf(o, is!, told), same = alike(its.front?.ask, ask) ? its.front! : { ask, at: now };
      Object.assign(its, { front: { o, is: is!, ask: same.ask, at: same.at }, strange: null, some: null, nobody: 0 });
      o.seen = true;
      // Who was there before was answered.
      for (const x of its.open.filter((x) => x !== o && x.seen)) this.#over(its, id, x);
      // So was who asked before this one, unless as many ask as are known.
      const calls = live.blocks.map((b) => b.key), nth = (x: Open) => (x.call === null ? -1 : calls.indexOf(x.call));
      const isBefore = (x: Open): boolean => {
        const later = o.told === null || x.told === null ? 0 : o.told - x.told;
        // Of those told of together the calls' order is the terminal's.
        return Math.abs(later) > TOGETHER_MS ? later > 0 : nth(x) >= 0 && nth(x) < nth(o);
      };
      if (its.open.length > (is!.of ?? 1)) for (const x of its.open.filter(isBefore)) this.#over(its, id, x);
    } else {
      const since = now - (its.strange ??= now);
      if (since >= DRAWS_MS) its.front = null;
      its.nobody = asks ? 0 : its.nobody + 1;
      // Where no bridge tells that Claude goes on, only this does until what it runs has ended.
      if (!told && its.nobody >= NOBODY) { its.some = null; for (const x of its.open.filter((x) => x.seen && !x.line)) this.#over(its, id, x); }
      if (since >= STRANGE_MS && !isMenu(live) && (told || asks)) its.some ??= { n: ++this.#n, at: now, who: whoAsks(view), by: null, k: 'something' };
    }
    this.#tell(its, id);
  }

  /** Windows are told, when there is anything new in it; and there may be something to look for. */
  #tell(its: Its, id: string, was?: Was): void {
    this.#looks.heard(id);
    const now = listOf(its);
    if (!was && now.length === its.told.length && now.every((a, i) => a === its.told[i])) return;
    its.told = now;
    this.d.changed(id, was);
  }

  // --- One that is over --------------------------------------------------------------------------------------------

  #over(its: Its, id: string, o: Open, where = this.#where(its, id, o.ask)): void {
    its.open = its.open.filter((x) => x !== o);
    if (its.front?.o === o) its.front = null;
    o.line?.destroy();
    // What was typed there for a phone, or by voice, the transcript has as the terminal's.
    if (o.call !== null && where !== 'terminal' && where !== 'over') this.d.keep(o.r.session, { call: o.call, ...(where === 'chat' ? { a: o.given } : {}), from: where, at: Date.now() });
    this.#gone(its, id, o.ask, where);
  }

  #gone(its: Its, id: string, { n }: Ask, where: AnsweredIn): void {
    this.#was.set(n, where);
    if (this.#was.size > KNOWN) this.#was.delete(this.#was.keys().next().value!);
    this.#tell(its, id, { n, in: where });
  }

  #where(its: Its, id: string, { n, at }: Ask): AnsweredIn {
    if (its.stopping > 0) return 'over';
    if (its.keyed?.typed && its.keyed.o.ask.n === n) return 'chat';
    const last = this.d.answers().last(id);
    if (!last || last.at < at || last.at <= its.counted) return 'terminal';
    its.counted = last.at;
    return last.by;
  }

  #notThere(n: number): Replied { return { ok: false, why: 'gone', in: this.#was.get(n) ?? 'over' }; }

  // --- An answer ---------------------------------------------------------------------------------------------------

  async #answer(its: Its, id: string, n: number, a: Answer): Promise<Replied> {
    const first = its.open.find((o) => o.ask.n === n);
    if (!first) return this.#notThere(n);
    if (!first.line) return this.#byKey(its, id, first, a);
    const said = answerTo(first.r, a);
    if (said === null) throw new Error('No answer to that request');
    const t = await this.#alone(id, () => its.open.includes(first)), book = this.d.answers();
    if (t !== null) return its.open.includes(first) ? { ok: false, why: 'busy' } : this.#notThere(n);
    if (!its.open.includes(first)) { book.release(id); return this.#notThere(n); }
    // A key typed after this answer, for the same dialog, would go to the next.
    void this.#settles(its, first.call).then(() => book.release(id));
    const { line } = first;
    Object.assign(first, { line: null, given: givenBy(a) });
    this.#over(its, id, first, 'chat');
    line.end(`${said}\n`, () => line.destroy());
    this.#counts(its, id, this.#waitKey(id), !stops(a));
    return { ok: true };
  }

  /** Once nobody else types there: null, and it is held; or it isn't, while what is waited for `is`. */
  async #alone(id: string, is: () => boolean): Promise<'busy' | null> {
    for (const end = Date.now() + LOCK_MS; this.d.answers().hold(id) !== null; await pause(LOOK_MS)) if (!is() || Date.now() >= end) return 'busy';
    return null;
  }

  #waitKey(id: string): string | null { const t = this.d.terminal(id); return t ? this.d.waitKey(t) : null; }

  /** The wait is answered, as the phones and the rows have it; `goesOn`: Claude goes on. */
  #counts(its: Its, id: string, wait: string | null, goesOn: boolean): void {
    if (wait !== null && its.open.length === 0) this.d.answers().end(id, { ask: wait }, true, goesOn);
  }

  /** The answer to one that is in front in the terminal, as its card shows it. */
  async #byKey(its: Its, id: string, o: Open, a: Answer): Promise<Replied> {
    const { front } = its, wait = this.#waitKey(id), shown = front?.o === o && front.ask.by === 'screen' ? front.is.shown : null;
    // One this soon is to what was shown before.
    if (!shown || Date.now() - front!.at < YOUNG_MS) return { ok: false, why: 'changed' };
    if (!answers(a, shown)) throw new Error('No answer to that request');
    const keyed: Its['keyed'] = its.keyed = { o, typed: false };
    o.given = givenBy(a);
    const types = (h: Held | null) => answerThere(this.d, id, {
      r: o.r, shown, a, among: () => this.#among(its, id), done: async () => o.call !== null && !(await this.d.calls(id)).some((c) => c.id === o.call),
      begins: () => { keyed.typed = true; }, aside: () => { its.aside = 'aside'; }
    }, h);
    const done = await (this.d.live(id).bridge === 'on' ? this.d.with(id, types) : this.#held(id, () => its.open.includes(o), () => types(null))).finally(() => { its.keyed = null; });
    if (done.ok && its.open.includes(o)) this.#over(its, id, o, 'chat');
    this.#looks.heard(id);
    // Answered there meanwhile, by this or by somebody else.
    const by = this.#was.get(o.ask.n);
    if (by === undefined) return { ok: false, why: done.ok ? 'silent' : done.why === 'request' ? 'changed' : done.why };
    if (by !== 'chat') return this.#notThere(o.ask.n);
    // An agent goes on whatever the answer is.
    this.#counts(its, id, wait, o.r.agent !== null || !stops(a));
    return { ok: true };
  }
  async #held<T>(id: string, is: () => boolean, run: () => Promise<T>): Promise<T | Not<'busy'>> {
    if (await this.#alone(id, is) !== null) return not('busy');
    try { return await run(); } finally { this.d.answers().release(id); }
  }

  /** Nobody asks there any more: what was put aside goes back where it was. */
  async #putBack(id: string, its: Its): Promise<void> {
    its.aside = 'back';
    const done = await this.d.with(id, (h) => putBack(this.d, h), { patient: true });
    its.aside = done.ok || done.why === 'gone' ? null : 'aside';
    if (its.aside) this.#again(id, its, PUT_BACK_MS);
  }

  /** The dialog of what was just answered is gone, or should be. */
  #settles(its: Its, call: string | null): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(late); its.settles = null; resolve(); };
      const late = setTimeout(done, SETTLES_MS);
      its.settles = { call, done };
    });
  }
}

/** Calls of Claude's no request is known of, as it would ask for them. */
type Calls = readonly { r: Request; call: string }[];

/** Whether Claude stops at it, and waits for the person's next words. */
const stops = (a: Answer): boolean => (a.a === 'no' || a.a === 'change') && !a.words.trim();
/** Which one it is, with none of its words. */
const givenBy = (a: Answer): Given => (a.a === 'plan' ? a.then : a.a !== 'always' ? a.a : a.offer.kept === null ? 'session' : 'always');
/** The person has something open there, that nobody asked for. */
const isMenu = (live: LiveState): boolean => live.waiting === 'dialog open';

/** What is told of one that is in front, with what can be done there. `told`: a bridge tells what is typed there. */
function toldOf({ ask }: Open, { shown, held }: Front, told: boolean): Ask {
  return !shown ? ask : { n: ask.n, at: ask.at, who: ask.who, by: held === null || (held === 'stash' && told) ? 'screen' : null, ...shown };
}
/** Whether it says the same of the same request. */
function alike(a: Ask | undefined, b: Ask): boolean {
  const ways = (x: Ask) => (x.k === 'permission' ? [x.offers, x.wordless] : x.k === 'plan' ? [x.auto, x.then] : []);
  return a?.n === b.n && a.by === b.by && JSON.stringify(ways(a)) === JSON.stringify(ways(b));
}

/**
 * What windows are told. First the one in front: with no line it is told only once it is known to be there. Then those
 * that have a line, which can be answered at any time; and the others, for how many they are.
 */
function listOf({ open, front, some }: Its): Ask[] {
  const rest = open.filter((o) => o !== front?.o), known = [...(front ? [front.o.line ? front.o.ask : front.ask] : []), ...rest.filter((o) => o.line).map((o) => o.ask)];
  if (known.length === 0) return some ? [some] : [];
  // The terminal knows how many ask: some of these may be over, with nobody having seen it.
  return [...known, ...rest.filter((o) => !o.line).map((o) => o.ask)].slice(0, Math.max(front?.is.of ?? Infinity, known.length));
}
