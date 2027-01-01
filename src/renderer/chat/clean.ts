// What is selected in the chat, as other programs get it: formatted, with nothing of how it looks here, and as it reads.
// (The browser's own copy takes this theme's colors along: light words, on a document's white page.) `clean` makes it out
// of plain nodes, `taken` makes those out of the page.
import { useLayoutEffect, type ClipboardEvent, type RefObject } from 'react';
import { isSafeUrl } from '@shared/links';
import { copyText } from '../clipboard';

/** Words, or an element with them. `url`: where a link leads. `n`: the number of an item. `done`: a box, ticked or not. */
export type Picked = string | { tag: string; kids: readonly Picked[]; url?: string; n?: number; done?: boolean };
type El = Exclude<Picked, string>;
type Kids = readonly Picked[];
export interface Copied { html: string; text: string }

const MARKS: Record<string, string> = { strong: 'strong', b: 'strong', em: 'em', i: 'em', del: 'del', kbd: 'kbd', sub: 'sub', sup: 'sup' };
const INLINE = new Set([...Object.keys(MARKS), 'a', 'code', 'span', 'br', 'input', 'u', 'time']);
const isInline = (k: Picked): boolean => typeof k === 'string' || INLINE.has(k.tag);
/** One without words isn't there: a selection reaches the beginning of what is under it. */
const says = (k: Picked): boolean => (typeof k === 'string' ? k.trim() !== '' : k.tag === 'hr' || k.kids.some(says));

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const urlOf = (k: El): string | null => (k.tag === 'a' && k.url !== undefined && isSafeUrl(k.url) ? new URL(k.url).href : null);
/** Whether the words are the address already, with or without how it begins. */
const isAt = (words: string, url: string): boolean => ['', 'https://', 'http://'].some((by) => { try { return new URL(by + words.trim()).href === url; } catch { return false; } });

/** Words in a line, as they read. */
const words = (kids: Kids): string => kids.map((k) => {
  if (typeof k === 'string') return k;
  if (k.tag === 'br') return '\n';
  if (k.tag === 'input') return k.done ? '[x] ' : '[ ] ';
  const its = words(k.kids), url = urlOf(k);
  return url === null || isAt(its, url) ? its : `${its} (${url})`;
}).join('');

const marked = (kids: Kids): string => kids.map((k) => {
  if (typeof k === 'string') return esc(k).replace(/\n/g, '<br>');
  if (k.tag === 'br') return '<br>';
  if (k.tag === 'input') return k.done ? '☑ ' : '☐ ';
  const its = k.tag === 'code' ? esc(exact(k.kids)) : marked(k.kids), url = urlOf(k), tag = k.tag === 'code' ? 'code' : MARKS[k.tag];
  return its === '' ? '' : url !== null ? `<a href="${esc(url)}">${its}</a>` : tag ? `<${tag}>${its}</${tag}>` : its;
}).join('');

/** Code, or what was printed: each line as it is. */
function exact(kids: Kids): string {
  let out = '';
  for (const k of kids) {
    if (typeof k === 'string') { out += k; continue; }
    const its = k.tag === 'br' ? '\n' : exact(k.kids);
    out += isInline(k) ? its : `${out === '' || out.endsWith('\n') ? '' : '\n'}${its}${its.endsWith('\n') ? '' : '\n'}`;
  }
  return out;
}
/** With no break at its end: pasted in a terminal, it would run what is before it. */
const codeOf = (k: El): string => exact(k.kids).replace(/(?<!\n)\n+$/, '');

/** What is one after the other: `block` for each that is a block, `run` for the words between them. */
function each(kids: Kids, block: (k: El) => void, run: (kids: Kids) => void): void {
  let its: Picked[] = [];
  const end = () => { if (its.some(says)) run(its); its = []; };
  for (const k of kids) if (isInline(k)) its.push(k); else { end(); if (says(k)) block(k as El); }
  end();
}

/** What stands before some words (a note's number) goes on with the first of them. */
const led = (kids: Kids): Kids => {
  const [lead, first, ...rest] = kids.flatMap((k) => (typeof k === 'object' && k.tag === 'div' ? k.kids : [k]));
  return typeof lead === 'string' && typeof first === 'object' && first.tag === 'p' ? [{ ...first, kids: [lead, ...first.kids] }, ...rest] : kids;
};
const rowsOf = (kids: Kids): El[] => kids.flatMap((k) => (typeof k === 'string' ? [] : k.tag === 'tr' ? [k] : rowsOf(k.kids)));
const itemsOf = (k: El): El[] => k.kids.filter((i): i is El => typeof i !== 'string' && textOf(i.kids).length > 0);

/** Each of the blocks, as it reads. */
function textOf(kids: Kids): string[] {
  const out: string[] = [], say = (s: string) => { if (s !== '') out.push(s); };
  each(kids, (k) => {
    switch (k.tag) {
      case 'hr': say('---'); break;
      case 'pre': say(codeOf(k)); break;
      case 'blockquote': say(textOf(k.kids).join('\n\n').replace(/^/gm, '> ').replace(/ $/gm, '')); break;
      case 'table': say(rowsOf(k.kids).map((r) => r.kids.map((c) => textOf([c]).join(' ').replace(/\s+/g, ' ')).join('\t')).join('\n')); break;
      case 'ul': case 'ol': {
        let n = 0;
        say(itemsOf(k).map((i) => { n = i.n ?? n + 1; const mark = k.tag === 'ol' ? `${n}. ` : '- '; return mark + textOf(i.kids).join('\n').replace(/\n(?=.)/g, `\n${' '.repeat(mark.length)}`); }).join('\n'));
        break;
      }
      case 'dl': out.push(...textOf(led(k.kids))); break;
      default: out.push(...textOf(k.kids));
    }
  }, (its) => say(words(its).trim()));
  return out;
}

/** The same, formatted. `bare`: its first words have no paragraph of their own. */
function htmlOf(kids: Kids, bare = false): string {
  let out = '';
  const put = (tag: string, its: string, about = '') => { if (its !== '') out += `<${tag}${about}>${its}</${tag}>`; };
  const line = (its: Kids) => marked(its).replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, '');
  each(kids, (k) => {
    switch (k.tag) {
      case 'hr': out += '<hr>'; break;
      case 'pre': { const code = codeOf(k); if (code !== '') out += `<pre><code>${esc(code)}</code></pre>`; break; }
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': put(k.tag, line(k.kids)); break;
      case 'blockquote': put('blockquote', htmlOf(k.kids)); break;
      // With no style of its own, some programs would draw no lines.
      case 'table': put('table', k.kids.map((p) => (typeof p === 'string' ? '' : p.tag === 'tr' ? row(p) : `<${p.tag}>${rowsOf(p.kids).map(row).join('')}</${p.tag}>`)).join(''), ' border="1"'); break;
      case 'ul': case 'ol': {
        const items = itemsOf(k), from = items[0]?.n ?? 1;
        // One that is missing between two of them leaves them their numbers.
        const skips = (i: number): boolean => i > 0 && items[i]!.n !== undefined && items[i]!.n !== items[i - 1]!.n! + 1;
        put(k.tag, items.map((it, i) => `<li${skips(i) ? ` value="${it.n}"` : ''}>${htmlOf(it.kids, true)}</li>`).join(''), k.tag === 'ol' && from !== 1 ? ` start="${from}"` : '');
        break;
      }
      case 'dl': out += htmlOf(led(k.kids)); break;
      default: out += htmlOf(k.kids, bare && out === '');
    }
  }, (its) => { const s = line(its); if (bare && out === '') out = s; else put('p', s); });
  return out;
}
const row = (r: El): string => `<tr>${r.kids.map((c) => (typeof c === 'string' ? '' : `<${c.tag}>${htmlOf(c.kids, true)}</${c.tag}>`)).join('')}</tr>`;

/** Null: no words are in it. */
export function clean(kids: Kids): Copied | null {
  const [one] = kids;
  // Picked from a line, or from a code: just that.
  if (kids.every(isInline)) { const text = words(kids).replace(/^\n+/, ''); return text.trim() === '' ? null : { html: marked(kids).replace(/^(?:<br>)+/, ''), text }; }
  const text = textOf(kids).join('\n\n');
  if (text.trim() === '') return null;
  return { html: kids.length === 1 && (one as El).tag === 'pre' && !text.includes('\n') ? `<code>${esc(text)}</code>` : htmlOf(kids), text };
}

/** What something says, where not all of it is drawn: the other lines of a long code, the signs of a change. */
const whole = new WeakMap<Element, string>();
/** Copied from its beginning to its end, `at` is these words. */
export const useSays = (at: RefObject<Element | null>, words: string): void => useLayoutEffect(() => { whole.set(at.current!, words); }, [at, words]);

/** What an element is to other programs. */
function shape(el: HTMLElement): Omit<El, 'kids'> {
  // Somebody else's words among Claude's: the person's message, a note.
  if (el.matches('.chat-bub, .chat-alert')) return { tag: 'blockquote' };
  if (el.matches('.chat-diff')) return { tag: 'pre' };
  if (el.matches('.chat-foot')) return { tag: 'dl' };
  if (el.matches('.chat-pick')) return { tag: 'p' };
  const list = el.localName === 'li' ? el.parentElement : null;
  if (list instanceof HTMLOListElement) return { tag: 'li', n: list.start + [...list.children].indexOf(el) };
  return el instanceof HTMLAnchorElement && el.href ? { tag: 'a', url: el.href } : { tag: el.localName };
}

/** What is selected of it: nothing of what can't be, unless `any` of it is wanted, nor of what is there for the eye. */
function pick(node: Node, r: Range, any = false): Picked | null {
  if (node instanceof Text) return node.data.slice(node === r.startContainer ? r.startOffset : 0, node === r.endContainer ? r.endOffset : undefined);
  if (node instanceof HTMLImageElement) return node.alt;
  if (!(node instanceof HTMLElement)) return null;
  if (node.matches('.chat-check')) return { tag: 'input', kids: [], done: node.matches('.is-on') };
  if (node.matches('.chat-ref')) return `[${node.textContent}]`;
  if (node.matches('.chat-foot-n')) return `[${node.textContent}] `;
  if (node.matches('.chat-shot')) return node.ariaLabel;
  if (node.matches('.chat-alert-name, summary')) return { tag: 'p', kids: [{ tag: 'strong', kids: inside(node, r, true) }] };
  if (node.ariaHidden === 'true') return null;
  const words = whole.get(node), its = shape(node);
  if (words !== undefined && isAll(node, r)) return { ...its, kids: [words] };
  const { userSelect, display } = getComputedStyle(node);
  return display === 'none' || (userSelect === 'none' && !any) ? null : { ...its, kids: inside(node, r, any) };
}
const inside = (el: Element, r: Range, any = false): Picked[] => [...el.childNodes].flatMap((k) => (r.intersectsNode(k) ? pick(k, r, any) ?? [] : []));

/** Whether it is selected from its first word to past its end. */
function isAll(node: Element, r: Range): boolean {
  if (r.comparePoint(node, node.childNodes.length) !== 0) return false;
  const before = document.createRange();
  before.setStart(node, 0);
  if (r.comparePoint(node, 0) !== 0) before.setEnd(r.startContainer, r.startOffset);
  return before.collapsed || clean(inside(node, before)) === null;
}

/** Of what the selection is in, this says how its words are written. */
const HOW = 'strong, b, em, i, del, kbd, code, pre, .chat-diff', TABLE = 'table, thead, tbody, tr';

/** What is selected in the conversation, or in what floats over it. */
export function taken(): Copied | null {
  const s = window.getSelection();
  if (!s || s.isCollapsed) return null;
  const root = [s.anchorNode, s.focusNode].map((n) => (n instanceof Element ? n : n?.parentElement)?.closest('.chat-scroll, .chat-float')).find((x) => x);
  if (!root) return null;
  const r = s.getRangeAt(0).cloneRange(), all = document.createRange();
  all.selectNodeContents(root);
  if (r.compareBoundaryPoints(Range.START_TO_START, all) < 0) r.setStart(all.startContainer, all.startOffset);
  if (r.compareBoundaryPoints(Range.END_TO_END, all) > 0) r.setEnd(all.endContainer, all.endOffset);
  const at = r.commonAncestorContainer, inner = at instanceof Element ? at : at.parentElement!;
  let kids = at === inner ? inside(inner, r) : [pick(at, r) ?? ''];
  for (let el = inner; el !== root; el = el.parentElement!) {
    if (el instanceof HTMLElement && (el.matches(HOW) || (el === inner && el.matches('ul, ol')) || (inner.matches(TABLE) && el.matches(TABLE)))) kids = [{ ...shape(el), kids }];
  }
  return clean(kids);
}

/** A copy of what is selected there, whichever way it was asked for. A field has its own. */
export function onCopy(e: ClipboardEvent<HTMLElement>): void {
  if (e.defaultPrevented || e.target instanceof HTMLTextAreaElement) return;
  const c = taken();
  if (!c) return;
  e.preventDefault();
  void copyText(c.text, c.html);
}
