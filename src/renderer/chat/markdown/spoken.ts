// A part of the text as it is read out: its words; of code and of tables, what they are and how long. Pure.
import { LANGUAGES } from '@shared/languages';
import { tchat as tc } from '../../i18n/chat';
import { t } from '../../i18n/en';
import { fenceLanguage } from '../../markdown/text';
import type { Flow, Inline } from './tree';

const words = (all: readonly Inline[]): string => all.map((i) => {
  if (typeof i === 'string') return i;
  switch (i.t) {
    case 'code': return i.text;
    case 'br': return ' ';
    case 'img': return i.alt;
    case 'mark': return '';
    default: return words(i.in);
  }
}).join('').replace(/\s+/g, ' ').trim();

/** One after the other, with a stop between two. */
const all = (parts: readonly string[]): string => parts.filter(Boolean).map((p, n, a) => (n < a.length - 1 && !/[.!?:…]$/.test(p) ? `${p}.` : p)).join(' ');

export function spoken(f: Flow): string {
  switch (f.t) {
    case 'p': case 'h': return words(f.in);
    case 'rule': return '';
    case 'code': { const id = fenceLanguage(f.lang); return tc.aloud.code(LANGUAGES.find((l) => l.id === id)?.label ?? null, f.text ? f.text.split('\n').length : 0); }
    case 'quote': case 'foot': return all(f.in.map(spoken));
    case 'alert': return all([t.md.alerts[f.kind]!, ...f.in.map(spoken)]);
    case 'list': return all(f.items.flatMap((i) => i.in.map(spoken)));
    case 'table': return tc.aloud.table(f.rows.length, f.head.map(words).filter(Boolean));
    case 'fold': return words(f.title);
  }
}
