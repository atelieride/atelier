// A text with what was pasted in it between angle quotes, «like this», for tests to write and to read.
import type { Span } from '@shared/chat/spans';

export function pasted(marked: string): { text: string; pasted: Span[] } {
  const spans: Span[] = [];
  let text = '';
  for (const [i, s] of marked.split(/[«»]/).entries()) { if (i % 2 === 1) spans.push({ from: text.length, to: text.length + s.length }); text += s; }
  return { text, pasted: spans };
}
export const marked = ({ text, pasted = [] }: { text: string | null; pasted?: readonly Span[] }): string =>
  pasted.reduceRight((s, { from, to }) => `${s.slice(0, from)}«${s.slice(from, to)}»${s.slice(to)}`, text ?? '');
