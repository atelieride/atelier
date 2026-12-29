// Claude's box while the chat has its terminal: what goes in it is read back before anything is pressed, and what a person
// had left there is put aside, and put back.
import { sameText, type SendAs } from '@shared/chat/text';
import { promptPaste } from '@shared/scheduled-prompts';
import { shellBox } from '../remote/dialog';
import { not, pause, type Held, type Not, type Shut } from './hand';

/** What the box shows in place of a picture or a long text, and nobody but Claude Code can put there. */
const STANDS_FOR = /\[(?:Image|Pasted text|\.\.\.Truncated text) #\d+/;
const PICTURES = /^(?:\[Image #\d+\] ?)+$/;
/** The box is looked at this often, while it takes what was typed; for this long; a picture is read and scaled first. */
const LOOK_MS = 20, TYPED_MS = 1000, PICTURE_MS = 8000;
/** The checks are held for five seconds: said again before they are over. */
const AGAIN_MS = 2000;
/**
 * Of a command for the shell, what is pasted with its mark: a longer paste, or one of more lines, would be folded. Plain
 * letters, up to one that no other follows: a sign may be made of several, and half of one isn't kept.
 */
const FIRST = /^(?:[ -~]{1,500}(?![^\n -~])|[^\n\t])/u;

const paste = (text: string): string => promptPaste(text).join('');

/** What somebody typed around what the chat put there. Changed in its middle, it is still the chat's, which has it as it was. */
function around(box: string, ours: string): string {
  const mine = ours.trim(), at = box.indexOf(mine);
  return mine === '' ? box : at < 0 ? '' : (box.slice(0, at) + box.slice(at + mine.length)).trim();
}

export class Box {
  /** What the chat put there, or may have, and nobody took. */
  #ours = '';

  constructor(private readonly h: Held) {}

  /** In place of what is there: the pictures at these paths, then a text. What the box says it holds then. */
  async put(text: string, as: SendAs, pictures: readonly string[]): Promise<{ ok: true; text: string } | Not<Shut | 'changed' | 'image'>> {
    if (as === 'shell') return this.#line(text);
    if (pictures.length === 0) return this.#fill(text, text);
    const labels = await this.#pictures(pictures);
    if (!labels.ok || text === '') return labels;
    return this.#fill(` ${text}`, `${labels.text} ${text}`, true);
  }

  /** Whether what the chat put there still is. */
  async holds(): Promise<boolean> { return sameText((await this.h.ask({ t: 'read' })).text ?? '', this.#ours); }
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
    if (all === now) return null;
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

  async #pictures(paths: readonly string[]): Promise<{ ok: true; text: string } | Not<Shut | 'changed' | 'image'>> {
    const empty = await this.#fill('', '');
    if (!empty.ok) return empty;
    let labels = '';
    for (const [i, path] of paths.entries()) {
      this.#ours = labels + path;
      const shut = this.h.type(paste(path));
      if (shut) return not(shut);
      // The path of what is no picture stays there as words.
      const shown = await this.#typed((box) => PICTURES.test(box) && box.split('#').length === i + 2, PICTURE_MS, (box) => box.includes(path));
      if (shown === null) return not('image');
      labels = shown;
    }
    return { ok: true, text: labels };
  }
}

/** `run` has Claude's box to itself. `left`: what a person had there, where it couldn't be put back. */
export async function inBox<T extends { ok: boolean }>(h: Held, run: (box: Box) => Promise<T>): Promise<(T | Not<Shut | 'draft'>) & { left?: string }> {
  const there = await h.look();
  if (!there.ok) return there;
  const draft = there.text.trim() === '' ? '' : there.text;
  if (STANDS_FOR.test(draft)) return not('draft');
  const shell = draft !== '' && await h.screen().then((s) => shellBox(s.lines), () => false), box = new Box(h);
  const done = await run(box), left = await box.back(draft, shell);
  return left === null ? done : { ...done, left };
}
