// What a row of the conversation names that can be opened: in Claude's texts what the page lets one click, in the person's
// the addresses and files, and the files a step worked with. Each is where the page has it: in the part of that name, from
// one of its characters to another. Pure: the thread that reads the transcript asks.
import { aroundOf, labelOf, pageOf, type Around, type Target } from '@shared/chat/mentions';
import type { Span } from '@shared/chat/spans';
import type { ChatItem, ChatPrompt } from '@shared/chat/types';
import { promptParts, wordsOf, written } from '../find/parts';
import { classifyHref } from '../../markdown/links';
import { awayFrom, fileIn, fromUrl, isRun } from '../markdown/named';
import type { Inline } from '../markdown/tree';
import { finished } from '../markdown/writing';
import { plainLinks } from './plain-links';

export interface Use extends Span { at: string; target: Target; line: number | null; label: string | null; around: Around }
type Found = Omit<Use, 'at' | 'around'>;

/** What is written as a folder; and a name that says of itself that it is a file's: one without an ending may be a folder. */
const FOLDER = /(?:^|[\\/])\.{0,2}$/, ENDING = /[^\\/]\.[^.\\/]+$/;

const page = (url: string): Target | null => (pageOf(url) ? { t: 'page', url } : null);

/** What a name in code stands for, as the page reads it: not what a program is run on, unless it is written as an address. */
function named(text: string): { target: Target; line: number | null } | null {
  const file = fileIn(text);
  return file && (/^file:/i.test(text) || !awayFrom(file.path) || !isRun(file.path)) ? { target: { t: 'file', path: file.path, sure: false }, line: file.line } : null;
}

function* inLine(all: readonly Inline[], from: number): Generator<Found, number> {
  let at = from;
  for (const i of all) {
    const to = at + wordsOf([i]).length;
    if (typeof i !== 'string') {
      switch (i.t) {
        case 'web': { const target = page(i.url); if (target) yield { from: at, to, target, line: null, label: labelOf(wordsOf(i.in), i.url) }; break; }
        case 'file': if (!FOLDER.test(i.path)) yield { from: at, to, target: { t: 'file', path: i.path, sure: ENDING.test(i.path) }, line: i.line, label: labelOf(wordsOf(i.in), i.path) }; break;
        case 'code': { const file = named(i.text); if (file) yield { from: at, to, ...file, label: null }; break; }
        // One of the project can be opened; one from elsewhere is never asked for.
        case 'img': { const h = classifyHref(fromUrl(i.src)); if (h.kind === 'file') yield { from: at, to, target: { t: 'file', path: h.path, sure: true }, line: null, label: labelOf(i.alt, h.path) }; break; }
        case 'br': case 'mark': break;
        default: yield* inLine(i.in, at);
      }
    }
    at = to;
  }
  return at;
}

/** Of a text in Markdown, by the id its parts have. */
export function usesIn(id: string, md: string): Use[] {
  const uses: Use[] = [];
  for (const { at, cells, text } of written(finished(md), (n) => `${id}/${n}`)) {
    if (!cells) continue;
    let from = 0;
    // A cell is one sign apart from the next.
    for (const cell of cells) {
      const all = inLine(cell, from);
      let next = all.next();
      for (; !next.done; next = all.next()) uses.push({ at, ...next.value, around: aroundOf(text, next.value) });
      from = next.value + 1;
    }
  }
  return uses;
}

/** Of a prompt: what was pasted in it, and stands there as one word, isn't looked in. */
export function promptUses(turn: string, prompt: ChatPrompt): Use[] {
  const [bubble] = promptParts(turn, prompt);
  return (bubble ? plainLinks(bubble.text) : []).flatMap(({ from, to, url, path, line }): Use[] => {
    const target: Target | null = url !== undefined ? page(url) : { t: 'file', path: path!, sure: false };
    return target ? [{ at: bubble!.at, from, to, target, line, label: null, around: aroundOf(bubble!.text, { from, to }) }] : [];
  });
}

/** The files a step read or changed, once it did, and those an agent tells of. */
export function stepFiles(i: ChatItem): { path: string; sure: boolean }[] {
  const told = (report: string | null) => (report === null ? [] : usesIn('', report).flatMap((u) => (u.target.t === 'file' ? [{ path: u.target.path, sure: u.target.sure }] : [])));
  if (i.k === 'agent') return told(i.report);
  if (i.k === 'note') return i.note.t === 'background' && i.note.agent ? told(i.note.text) : [];
  if (i.k !== 'tool') return [];
  const w = i.what;
  if (w.t === 'message') return told(w.report);
  return i.status === 'ok' && w.t !== 'run' && (w.t === 'read' || (w.t === 'edit' && !w.plan)) && w.path ? [{ path: w.path, sure: true }] : [];
}
