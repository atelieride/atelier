// A message that was sent and can't go yet is still in its field: its words are the first there, and what is written after
// them, or given to the field since, is of the next one. It goes as it was when it was sent, with what was on its way into
// it by then. Changed in any other way it isn't that message any more, and doesn't go.
import { EMPTY, isEmpty, type Draft, type Drafts } from './draft';

const paths = ({ images }: Pick<Draft, 'images'>): string[] => images.map((i) => i.path);

export class Leaving {
  private text: string;
  private readonly shell: boolean;
  private images: readonly string[];
  /** What becomes of the field is no more its business. */
  readonly over: () => void;
  /** Once it is another one. */
  readonly changed: Promise<null>;

  /** What is in that field now. `mended`: called as soon as it is another one. */
  constructor(private readonly drafts: Drafts, private readonly id: string, mended: () => void) {
    const { given } = drafts;
    let was = drafts.get(id), end = (_: null): void => {};
    ({ text: this.text, shell: this.shell } = was);
    this.images = paths(was);
    this.changed = new Promise((is) => { end = is; });
    this.over = drafts.on(id, () => {
      const before = was, now = was = drafts.get(id), { goes, lands } = drafts;
      if (goes && !this.isLeft(goes)) { this.over(); return; }
      if ((lands === null || lands > given || this.takes(before, now)) && this.isIn(now)) return;
      this.over();
      mended();
      end(null);
    });
  }

  private isIn(d: Draft): boolean {
    const there = paths(d);
    return d.shell === this.shell && d.text.startsWith(this.text) && this.images.every((p) => there.includes(p));
  }

  /** One that was sent before it goes, out of the same field. Whether anything is left: the same one may have been sent twice. */
  private isLeft(gone: Draft): boolean {
    const its = paths(gone);
    this.text = this.text.slice(gone.text.length);
    this.images = this.images.filter((p) => !its.includes(p));
    return this.text !== '' || this.images.length > 0;
  }

  /** What was on its way is there: whether it is in this one, and not behind words of the next. */
  private takes(was: Draft, now: Draft): boolean {
    const had = paths(was);
    this.images = [...this.images, ...paths(now).filter((p) => !had.includes(p))];
    // What is behind it is as it was.
    let same = 0;
    while (same < was.text.length && was.text.at(-1 - same) === now.text.at(-1 - same)) same++;
    if (was.text.length - same > this.text.length) return false;
    this.text = now.text.slice(0, this.text.length + now.text.length - was.text.length);
    return true;
  }

  /** As it goes, and what stays there. */
  parts(): [goes: Draft, stays: Draft] {
    const { text } = this, all = this.drafts.get(this.id), has = ({ path }: { path: string }): boolean => this.images.includes(path);
    const stays = { ...EMPTY, text: all.text.slice(text.length), images: all.images.filter((i) => !has(i)) };
    return [{ ...all, text, images: all.images.filter(has) }, isEmpty(stays) ? EMPTY : { ...stays, pastes: all.pastes }];
  }
}
