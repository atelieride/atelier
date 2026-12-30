// Claude's box while the chat has its terminal: what goes in it is read back before anything is pressed, and what a person
// had left there is put aside, and put back.
import { sameText, seen, type SendAs } from '@shared/chat/text';
import { promptPaste } from '@shared/scheduled-prompts';
import { promptBox, shellBox } from '../remote/dialog';
import { ESC } from '../session-control/typing';
import { not, pause, type Held, type Not, type Shut } from './hand';

/** What the box shows in place of a picture or a long text, and nobody but Claude Code can put there. */
export const standsFor = (text: string): boolean => /\[(?:Image|Pasted text|\.\.\.Truncated text|✦ Team setup guide) #\d+/.test(text);
/** Where so many pictures at the end of what the box shows begin; -1: they aren't there. */
const labels = (box: string, count: number): number => box.search(new RegExp(`(?:\\[Image #\\d+\\] ?){${count}}$`));
/** Of more than ten thousand characters it shows the first and the last five hundred, with the pictures and the number of the lines in between. All of them go in. */
const SHORTENED = /(?:\[Image #\d+\]|\ufffc)*\[\.\.\.Truncated text #\d+ \+(\d+) lines\.\.\.\]/, MOST_SHOWN = 10_000, ENDS = 500;
/** The box is looked at this often, while it takes what was typed; for this long; a picture is read and scaled first; a long text is shortened at once. */
const LOOK_MS = 20, TYPED_MS = 1000, PICTURE_MS = 8000, SHORTENED_MS = 300;
/** A blank typed is there in 20 ms, or something else has the keys; a view of Claude Code's is gone this long after its Esc. */
const REACH_MS = 400, CLOSED_MS = 150;
/** The checks are held for five seconds: said again before they are over. */
const AGAIN_MS = 2000;
/**
 * Of a command for the shell, what is pasted with its mark: a longer paste, or one of more lines, would be folded. Plain
 * letters, up to one that no other follows: a sign may be made of several, and half of one isn't kept.
 */
const FIRST = /^(?:[ -~]{1,500}(?![^\n -~])|[^\n\t])/u;

const paste = (text: string): string => promptPaste(text).join('');

/** Whether what the box shows is this text, as far as it shows it. */
export function shows(box: string, text: string): boolean {
  if (sameText(box, text)) return true;
  const cut = SHORTENED.exec(box);
  if (!cut) return false;
  // Where it is cut half a character may be left.
  const all = seen(text).trimEnd(), first = seen(box.slice(0, cut.index).replace(/\p{Surrogate}$/u, '')), last = seen(box.slice(cut.index + cut[0].length).replace(/^\p{Surrogate}/u, '')).trimEnd();
  return first.length + last.length < all.length && all.startsWith(first) && all.endsWith(last) && all.slice(first.length, all.length - last.length).split('\n').length - 1 === Number(cut[1]);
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

/** What somebody typed around what the chat put there. Changed in its middle, it is still the chat's, which has it as it was. */
function around(box: string, ours: string): string {
  const mine = ours.trim();
  if (mine === '') return box.startsWith(ours) ? box.slice(ours.length) : box;
  const [first, last] = SHORTENED.test(box) ? [mine.slice(0, 100), mine.slice(-100)] : [mine, mine], from = box.indexOf(first), to = box.lastIndexOf(last);
  return from < 0 || to < 0 ? '' : `${box.slice(0, from)}${box.slice(to + last.length)}`.trim();
}

export class Box {
  /** What the chat put there, or may have, and nobody took. */
  #ours = '';

  constructor(private readonly h: Held) {}

  /**
   * Null once a blank typed is in the emptied box: what the bridge puts there gets there even while a view of Claude
   * Code's has the keys (its transcript, the old prompts it looks for, the list under the box), and nothing tells of it.
   * One Esc closes such a view; while Claude works only where the screen shows no box, or it would stop Claude.
   */
  async reached(): Promise<Not | null> {
    for (let closed = false; ; closed = true) {
      const empty = await this.#fill('', '');
      if (!empty.ok) return not(empty.why === 'changed' ? 'menu' : empty.why);
      this.#ours = ' ';
      const shut = this.h.type(paste(this.#ours));
      if (shut) return not(shut);
      if (await this.#typed((box) => box === ' ', REACH_MS) !== null) return null;
      if (closed || !(this.h.live().status === 'idle' || await this.#isCovered())) return not(this.h.shut() ?? 'menu');
      const open = this.h.type(ESC);
      if (open) return not(open);
      await pause(CLOSED_MS);
    }
  }
  #isCovered(): Promise<boolean> { return this.h.screen().then((s) => promptBox(s.lines, /^[❯>!]/) === null, () => false); }

  /** In place of what is there: a text, with the pictures at these paths. What the box holds then, and what it `shows` of it. */
  async put(text: string, as: SendAs, pictures: readonly string[]): Promise<{ ok: true; text: string; shows: string } | Not<Shut | 'changed' | 'image'>> {
    const put = await this.#put(text, as, pictures);
    return put.ok ? { ...put, shows: await this.#shortened(put.text) } : put;
  }
  async #put(text: string, as: SendAs, pictures: readonly string[]): Promise<{ ok: true; text: string } | Not<Shut | 'changed' | 'image'>> {
    if (as === 'shell') return this.#line(text);
    // Before words, behind a command: after a picture it would be none.
    const first = as === 'command' || pictures.length === 0 ? uncut(text, '') : '', put = await this.#fill(first, first);
    if (!put.ok || pictures.length === 0) return put;
    const all = await this.#pictures(pictures, put.text);
    if (!all.ok || first !== '' || text === '') return all;
    const its = ` ${uncut(text, `${all.text} `)}`;
    return this.#fill(its, all.text + its, true);
  }

  async #shortened(text: string): Promise<string> {
    if (text.length <= MOST_SHOWN) return text;
    for (const end = Date.now() + SHORTENED_MS; Date.now() < end; await pause(LOOK_MS)) {
      const { text: now = '' } = await this.h.ask({ t: 'read' });
      if (now !== text && shows(now, text)) return now;
    }
    return text;
  }

  /** Whether what the chat put there still is. */
  async holds(): Promise<boolean> { return shows((await this.h.ask({ t: 'read' })).text ?? '', this.#ours); }
  /** What the chat put there went in. */
  went(): void { this.#ours = ''; }

  /**
   * As it was before: a person's `draft`, with what somebody typed since, and nothing of the chat's. What couldn't be put
   * back, null when all was.
   */
  async back(draft: string, shell: boolean): Promise<string | null> {
    if (draft === '' && this.#ours === '') return null;
    const box = await this.h.ask({ t: 'read' });
    if (!box.ok) return draft || null;
    const now = box.text ?? '', all = draft + around(now, this.#ours);
    // It never left, or is there as it was.
    if (now === draft && this.#ours !== draft || all === now && !shell) return null;
    return (await (shell ? this.#line(all) : this.#fill(all, all))).ok ? null : all;
  }

  async #fill(text: string, whole: string, add?: true): Promise<{ ok: true; text: string } | Not<Shut | 'changed'>> {
    this.#ours = whole;
    const box = await this.h.ask({ t: 'fill', text, ...(add ? { add } : {}) });
    if (!box.ok) return not(this.h.because(box));
    const now = box.text ?? '';
    return sameText(now, whole) ? { ok: true, text: now } : not('changed');
  }

  /** What the box holds once it `is`, within `ms`; null: it isn't, or is something it `cant` be. */
  async #typed(is: (text: string) => boolean, ms: number, cant = (_text: string) => false): Promise<string | null> {
    for (const from = Date.now(), again = { at: from }; Date.now() - from < ms; await pause(LOOK_MS)) {
      const { ok, text = '' } = await this.h.ask({ t: 'read' });
      if (ok && is(text)) return this.#ours = text;
      if (cant(text)) return null;
      if (Date.now() - again.at > AGAIN_MS) { again.at = Date.now(); await this.h.hold(); }
    }
    return null;
  }

  /** A command for the shell: the box takes a pasted mark off, which says that it is one. Words put there whole would not be. */
  async #line(text: string): Promise<{ ok: true; text: string } | Not<Shut | 'changed'>> {
    const empty = await this.#fill('', '');
    if (!empty.ok) return empty;
    const first = FIRST.exec(text)?.[0] ?? '', rest = text.slice(first.length);
    this.#ours = `!${first}`;
    const shut = this.h.type(paste(this.#ours));
    if (shut) return not(shut);
    const typed = await this.#typed((box) => sameText(box, first) && box !== '', TYPED_MS);
    if (typed === null) return not('changed');
    return rest === '' ? { ok: true, text: typed } : this.#fill(rest, typed + rest, true);
  }

  /** Behind the text that is there. */
  async #pictures(paths: readonly string[], text: string): Promise<{ ok: true; text: string } | Not<Shut | 'image'>> {
    let all = text;
    for (const [i, path] of paths.entries()) {
      this.#ours = all + path;
      const shut = this.h.type(paste(path));
      if (shut) return not(shut);
      const head = (box: string): string | null => { const at = labels(box, i + 1); return at < 0 ? null : box.slice(0, at).trimEnd(); };
      const is = (box: string) => { const its = head(box); return its !== null && shows(its, text); }, times = (s: string) => s.split(path).length;
      // The path of what is no picture stays there as words.
      const shown = await this.#typed(is, PICTURE_MS, (box) => times(box) > times(text));
      if (shown === null) return not('image');
      const its = head(shown)!;
      all = sameText(its, text) ? shown : text.trimEnd() + shown.slice(its.length);
    }
    return { ok: true, text: all };
  }
}

/** Whether what is typed in its box is a command for the shell: only the screen shows it. */
export const isShell = (h: Held): Promise<boolean> => h.screen().then((s) => shellBox(s.lines), () => false);

/**
 * `run` has Claude's box to itself. `left`: what a person had there, where it couldn't be put back. `stays`: what is there
 * now isn't the chat's, and nobody could put it there again: a draft isn't put in its place.
 */
export async function inBox<T extends { ok: boolean; stays?: true }>(h: Held, run: (box: Box) => Promise<T>): Promise<(T | Not<Shut | 'draft'>) & { left?: string }> {
  const there = await h.look();
  if (!there.ok) return there;
  const draft = there.text.trim() === '' ? '' : there.text;
  if (standsFor(draft)) return not('draft');
  const shell = draft !== '' && await isShell(h), box = new Box(h);
  const done: Not | T = await box.reached() ?? await run(box), left = 'stays' in done && done.stays ? draft || null : await box.back(draft, shell);
  return left === null ? done : { ...done, left };
}
