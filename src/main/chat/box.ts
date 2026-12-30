// Claude's box while the chat has its terminal: what goes in it is read back before anything is pressed, and what a person
// had left there is put aside, and put back.
import { sameText, seen, type Parts, type SendAs } from '@shared/chat/text';
import { promptPaste } from '@shared/scheduled-prompts';
import { promptBox, shellBox } from '../remote/dialog';
import { ESC } from '../session-control/typing';
import { not, pause, SIGNS, unsigned, type Held, type Not, type Shut } from './hand';

/** What the box shows in place of a picture or a long text, and nobody but Claude Code can put there. */
export const standsFor = (text: string): boolean => /\[(?:Image|Pasted text|\.\.\.Truncated text|✦ Team setup guide) #\d+/.test(text);
/** What it shows of a picture, at its end; and of something pasted, whose number is `n`, with that of its line breaks. */
const PICTURE = /\[Image #\d+\] ?$/;
const marks = (text: string): string[] => text.match(/\[(?:Image|Pasted text) #\d+(?: \+\d+ lines?)?\]/g) ?? [];
const breaks = (text: string): number => text.split('\n').length - 1;
export function labelOf(pasted: string, n: number | '' = ''): string {
  const more = breaks(pasted);
  return `[Pasted text #${n}${more > 0 ? ` +${more} line${more > 1 ? 's' : ''}` : ''}]`;
}
/** Those labels, without what is another each time. */
export const unnumbered = (text: string): string => text.replace(/(?<=\[Pasted text #)\d+(?=(?: \+\d+ lines?)?\])/g, '');
/**
 * Of more than ten thousand characters it shows the first and the last five hundred, with the pictures and the number of
 * the lines in between, those of what was pasted too. All of them go in.
 */
const SHORTENED = /(?:\[Image #\d+\]|\ufffc)*\[\.\.\.Truncated text #\d+ \+(\d+) lines\.\.\.\]/, MOST_SHOWN = 10_000, ENDS = 500;
/** The box is looked at this often, while it takes what was typed; for this long; a picture is read and scaled first; a long text is shortened at once. */
const LOOK_MS = 20, TYPED_MS = 1000, PICTURE_MS = 8000, SHORTENED_MS = 300;
/** What was typed is still waited for so long where a person types too: it would stay in the box behind the chat's back. */
const COMES_MS = 1000;
/** A sign typed is there in 20 ms, or something else has the keys: so long for each. A view of Claude Code's is gone this long after its Esc. */
const REACH_MS = [100, 300] as const, CLOSED_MS = 150;
/** The checks are held for five seconds: said again before they are over. */
const AGAIN_MS = 2000;
/**
 * Of a command for the shell, what is pasted with its mark: a longer paste, or one of more lines, would be folded. Plain
 * letters, up to one that no other follows: a sign may be made of several, and half of one isn't kept.
 */
const FIRST = /^(?:[ -~]{1,500}(?![^\n -~])|[^\n\t])/u;

const paste = (text: string): string => promptPaste(text).join('');

/** What the box has: `text` as it shows it, though it may show less of a long one; `whole`: with what was pasted in place of its label. */
export interface There { text: string; whole: string }
type Put<W extends string = never> = { ok: true } & There | Not<Shut | 'changed' | 'busy' | W>;

/** Whether what the box shows is this text, as far as it shows it. */
export function shows(box: string, text: string): boolean {
  if (sameText(box, text)) return true;
  const cut = SHORTENED.exec(box);
  if (!cut) return false;
  // Where it is cut half a character may be left.
  const all = seen(text).trimEnd(), first = seen(box.slice(0, cut.index).replace(/\p{Surrogate}$/u, '')), last = seen(box.slice(cut.index + cut[0].length).replace(/^\p{Surrogate}/u, '')).trimEnd();
  if (first.length + last.length >= all.length || !all.startsWith(first) || !all.endsWith(last)) return false;
  const between = all.slice(first.length, all.length - last.length);
  return [...between.matchAll(/\[Pasted text #\d* \+(\d+) lines?\]/g)].reduce((n, m) => n + Number(m[1]), breaks(between)) === Number(cut[1]);
}

/** How much of the sign that this place is in the middle of comes before it, and how much after. */
function halves(text: string, at: number): [before: number, after: number] {
  const { index, segment } = new Intl.Segmenter().segment(text).containing(at)!;
  return index === at ? [0, 0] : [at - index, index + segment.length - at];
}
/**
 * A text that goes in the box behind `there`. Where a long one is shortened in the middle of a sign, Claude Code loses the
 * sign: blanks before the text, and after it, move that place to where the sign begins, or ends.
 */
function uncut(text: string, there: string): string {
  const all = there + text;
  return all.length <= MOST_SHOWN ? text : ' '.repeat(halves(all, ENDS)[0]) + text + ' '.repeat(halves(all, all.length - ENDS)[1]);
}

/**
 * What somebody typed around what the chat put there, part by part, or between two of them. Changed in the middle of one,
 * it is still the chat's, which has it as it was.
 */
function around(there: string, parts: readonly string[]): string {
  const box = unsigned(there), all = unsigned(parts.join('')).trim(), mine = SHORTENED.test(box) ? [all.slice(0, 100), all.slice(-100)] : parts.map((p) => p.trim());
  if (all === '') return box;
  let rest = '', at = 0;
  for (const [i, part] of mine.entries()) {
    // A box that turned to the shell took the mark off.
    const its = part.startsWith('!') && !box.includes(part, at) ? part.slice(1) : part, from = box.indexOf(its, at);
    if (from < 0) return '';
    // Of a long one what is between its two ends is the chat's too.
    if (i === 0 || !SHORTENED.test(box)) rest += box.slice(at, from);
    at = from + its.length;
  }
  return (rest + box.slice(at)).trim();
}

export class Box {
  /** What the chat put there, or may have, and nobody took, part by part; null: it is as it was found. */
  #ours: readonly string[] | null = null;
  /** What was there is being put back, whoever types. */
  #ends = false;
  /** An Enter was typed there. */
  #entered = false;

  constructor(private readonly h: Held) {}

  #over(): 'busy' | 'changed' | null { return this.#ends ? null : this.h.over(); }
  /** Types there, unless a person does too. */
  type(data: string): Shut | 'busy' | 'changed' | null {
    const shut = this.#over() ?? this.h.type(data);
    this.#entered ||= shut === null && data === '\r';
    return shut;
  }

  /**
   * Null once a sign typed is in the emptied box: what the bridge puts there gets there even while a view of Claude
   * Code's has the keys (its transcript, the old prompts it looks for, the list under the box), and nothing tells of it.
   * One Esc closes such a view; while Claude works only where the screen shows no box, or it would stop Claude. Where the
   * box has letters the keys do get there: a person types them.
   */
  async reached(): Promise<Not<Shut | 'changed' | 'busy'> | null> {
    for (let closed = false; ; closed = true) {
      const empty = await this.#fill('', '');
      if (!empty.ok) return empty.why === 'changed' && !this.#over() ? not('menu') : empty;
      for (const [i, { sign, keys }] of SIGNS.entries()) {
        const shut = this.type(keys);
        if (shut) return not(shut);
        this.#ours = [...this.#ours ?? [], sign];
        let there = '';
        // Of the second, the letter before it may be there alone for a moment.
        const its = (box: string) => { there = unsigned(box); return there === '' && box.endsWith(sign); };
        if (await this.#typed(its, REACH_MS[i]!, () => !'i'.startsWith(there) || this.#over() !== null) !== null) return null;
        const over = this.#over() ?? (there === '' ? null : 'changed');
        if (over) return not(over);
      }
      if (closed || !(this.h.live().status === 'idle' || await this.#isCovered())) return not(this.h.shut() ?? 'menu');
      const open = this.type(ESC);
      if (open) return not(open);
      await pause(CLOSED_MS);
    }
  }
  #isCovered(): Promise<boolean> { return this.h.screen().then((s) => promptBox(s.lines, /^[❯>!]/) === null, () => false); }

  /**
   * In place of what is there: a message, part by part, with the pictures at these paths. What the box has then, and what
   * it `shows` of it. 'changed': it doesn't show what was put there, or not as it is known to show it.
   */
  async put([first, ...rest]: Parts, as: SendAs, pictures: readonly string[]): Promise<{ ok: true; shows: string } & There | Not<Shut | 'changed' | 'busy' | 'image'>> {
    // Pictures go before words, and behind a command: after one it would be none.
    const before = as === 'words' && pictures.length > 0, words = before ? [{ text: ` ${first.text}` }, ...rest] : rest;
    let put: Put<'image'> = as === 'shell' ? await this.#line(first.text) : await this.#words(before ? '' : first.text);
    if (as !== 'shell') for (const path of pictures) if (put.ok) put = await this.#picture(path, put);
    for (const part of words) if (put.ok) put = await (part.pasted ? this.#pasted(part.text, put) : this.#words(part.text, put));
    if (!put.ok) return put;
    const shown = await this.#shortened(put.text);
    return shown === null && rest.length > 0 ? not('changed') : { ...put, shows: shown ?? put.text };
  }

  /** As the box shows it: a long one shortened, a moment after it is there. Null: as nothing that is known. */
  async #shortened(text: string): Promise<string | null> {
    if (text.length <= MOST_SHOWN) return text;
    let now = text;
    for (const end = Date.now() + SHORTENED_MS; Date.now() < end; await pause(LOOK_MS)) {
      now = (await this.h.ask({ t: 'read' })).text ?? '';
      if (now.length <= MOST_SHOWN && shows(now, text)) return now;
    }
    return now === text ? text : null;
  }

  /** Whether what the chat put there still is. */
  async holds(): Promise<boolean> { return shows((await this.h.ask({ t: 'read' })).text ?? '', (this.#ours ?? []).join('')); }
  /** What the chat put there went in. */
  went(): void { this.#ours = []; }

  /**
   * As it was before: a person's `draft`, with what somebody typed since, and nothing of the chat's. What couldn't be put
   * back, null when all was.
   */
  async back(draft: string, shell: boolean): Promise<string | null> {
    const ours = this.#ours?.join('');
    if (this.#ours === null || (draft === '' && ours === '')) return null;
    await this.h.still();
    const box = await this.h.ask({ t: 'read' });
    if (!box.ok) return draft || null;
    const now = box.text ?? '', all = draft + around(now, this.#ours);
    // Unless it never left, or is there as it was.
    if ((now !== draft || ours === draft) && (all !== now || shell)) {
      this.#ends = true;
      if (!(await (shell ? this.#line(all) : this.#fill(all, all))).ok) return all;
    }
    if (this.#entered && all !== '') this.h.marks();
    return null;
  }

  async #fill(text: string, whole: string, add?: true): Promise<{ ok: true; text: string } | Not<Shut | 'changed' | 'busy'>> {
    const over = this.#over();
    if (over) return not(over);
    this.#ours = add ? [...this.#ours ?? [], text] : [whole];
    const box = await this.h.ask({ t: 'fill', text, ...(add ? { add } : {}) });
    if (!box.ok) return not(this.h.because(box));
    const now = box.text ?? '';
    return sameText(now, whole) ? { ok: true, text: now } : shows(now, whole) ? { ok: true, text: whole } : not('changed');
  }

  /** Words, in place of what is there, or behind it. */
  async #words(text: string, there: There | null = null): Promise<Put> {
    const its = uncut(text, there?.text ?? ''), put = await this.#fill(its, (there?.text ?? '') + its, there ? true : undefined);
    return put.ok ? { ...put, whole: (there?.whole ?? '') + its } : put;
  }
  /** Something pasted, behind what is there. */
  async #pasted(text: string, there: There): Promise<Put> {
    const label = labelOf(text), put = await this.#labelled(text, (box) => { const at = box.lastIndexOf('[Pasted text #'); return at >= 0 && unnumbered(box.slice(at)) === label ? at : null; }, there, TYPED_MS);
    return put.ok ? { ...put, whole: there.whole + text } : put;
  }
  async #picture(path: string, there: There): Promise<Put<'image'>> {
    const times = (s: string) => s.split(path).length;
    // The path of what is no picture stays there as words.
    const put = await this.#labelled(path, (box) => PICTURE.exec(box)?.index ?? null, there, PICTURE_MS, (box) => times(box) > times(there.text));
    return put.ok ? { ...put, whole: put.text } : not(put.why === 'changed' && !this.#over() ? 'image' : put.why);
  }

  /** Something typed behind what is there, which the box shows a label in place of, `at` its end. 'changed': it doesn't. */
  async #labelled(typed: string, at: (box: string) => number | null, there: There, ms: number, cant?: (text: string) => boolean): Promise<{ ok: true; text: string } | Not<Shut | 'changed' | 'busy'>> {
    const had = this.#ours ?? [], shut = this.type(paste(typed));
    if (shut) return not(shut);
    this.#ours = [...had, typed];
    const head = (box: string): string | null => { const from = at(box); return from === null ? null : box.slice(0, from).trimEnd(); };
    const before = marks(there.text).length;
    let late = Infinity;
    // Beside what a person types it is looked for wherever it comes.
    const beside = (box: string): boolean => {
      if (!this.#over()) return false;
      late = Math.min(late, Date.now() + COMES_MS);
      const mark = marks(box)[before];
      if (!mark && Date.now() < late) return false;
      this.#ours = mark ? [...had, mark] : had;
      return true;
    };
    const shown = await this.#typed((box) => { const its = head(box); return its !== null && shows(its, there.text); }, ms, (box) => cant?.(box) || beside(box));
    if (shown === null) return not(this.#over() ?? 'changed');
    const its = head(shown)!;
    this.#ours = [...had, shown.slice(its.length)];
    return { ok: true, text: sameText(its, there.text) ? shown : there.text.trimEnd() + shown.slice(its.length) };
  }

  /** What the box holds once it `is`, within `ms`; null: it isn't, or is something it `cant` be. */
  async #typed(is: (text: string) => boolean, ms: number, cant = (_text: string) => false): Promise<string | null> {
    for (const from = Date.now(), again = { at: from }; Date.now() - from < ms; await pause(LOOK_MS)) {
      const { ok, text = '' } = await this.h.ask({ t: 'read' });
      if (ok && is(text)) return text;
      if (cant(text)) return null;
      if (Date.now() - again.at > AGAIN_MS) { again.at = Date.now(); await this.h.hold(); }
    }
    return null;
  }

  /** A command for the shell: the box takes a pasted mark off, which says that it is one. Words put there whole would not be. */
  async #line(text: string): Promise<Put> {
    const empty = await this.#words('');
    if (!empty.ok) return empty;
    const first = FIRST.exec(text)?.[0], rest = text.slice(first?.length ?? 0);
    // With nothing behind it nobody could tell when the mark is there.
    if (!first) return not('changed');
    const shut = this.type(paste(`!${first}`));
    if (shut) return not(shut);
    this.#ours = [`!${first}`];
    const typed = await this.#typed((box) => sameText(box, first), TYPED_MS, () => this.#over() !== null);
    if (typed === null) return not(this.#over() ?? 'changed');
    this.#ours = [typed];
    const there = { text: typed, whole: typed };
    return rest === '' ? { ok: true, ...there } : this.#words(rest, there);
  }
}

/** Whether what is typed in its box is a command for the shell: only the screen shows it. Null: that can't be read. */
export const isShell = (h: Held): Promise<boolean | null> => h.screen().then((s) => shellBox(s.lines), () => null);

/**
 * `run` has Claude's box to itself. `left`: what a person had there, where it couldn't be put back. `stays`: what is there
 * now isn't the chat's, and nobody could put it there again: a draft isn't put in its place.
 */
export async function inBox<T extends { ok: boolean; stays?: true }>(h: Held, run: (box: Box) => Promise<T>): Promise<(T | Not<Shut | 'draft' | 'changed' | 'busy'>) & { left?: string }> {
  const there = await h.look();
  if (!there.ok) return there;
  const draft = there.text.trim() === '' ? '' : there.text;
  if (standsFor(draft)) return not('draft');
  const shell = draft !== '' && await isShell(h), box = new Box(h);
  if (shell === null) return not('silent');
  h.aside = draft;
  const done: Not<Shut | 'changed' | 'busy'> | T = await box.reached() ?? await run(box), left = 'stays' in done && done.stays ? draft || null : await box.back(draft, shell);
  h.aside = '';
  return left === null ? done : { ...done, left };
}
