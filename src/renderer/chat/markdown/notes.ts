// From a number in the text to its note, and from the note back to the number it was reached from.
import { play, reducedMotion } from '../../motion';

const from = new WeakMap<Element, HTMLElement>();
/** A name may be in more texts of the page: only this one's counts. */
const inText = (el: Element, part: 'mark' | 'foot', id: string) => [...el.closest('.chat-words')?.querySelectorAll<HTMLElement>(`[data-${part}]`) ?? []].find((e) => e.dataset[part] === id);

export function toNote(number: HTMLElement, id: string): void {
  const foot = inText(number, 'foot', id), to = foot?.querySelector('a');
  if (!foot || !to) return;
  from.set(foot, number);
  go(to, foot);
}

export function toMark(number: HTMLElement, id: string): void {
  const foot = number.closest('[data-foot]'), was = foot && from.get(foot), to = was?.isConnected ? was : inText(number, 'mark', id)?.querySelector('a');
  if (to) go(to, to);
}

function go(to: HTMLElement, shown: HTMLElement): void {
  to.focus({ preventScroll: true });
  shown.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  play(shown, [{ background: 'color-mix(in srgb, var(--violet) 26%, transparent)' }, { background: 'transparent' }], { duration: 1400, easing: 'ease-out' });
}
