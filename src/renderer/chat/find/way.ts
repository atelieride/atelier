// The way to a part of a row that isn't on the page yet: what it is behind. A line that is closed, the one it shares with
// others, a section that folds, the rest of a long code or of a prompt, turns gone back from. Pure.
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import { rowsOf, type Density } from '@shared/chat/work';
import { blocksOf } from '../blocks';
import { diffLines, firstOf } from '../diff';
import { FIRST } from '../markdown/quiet-code';
import type { Flow } from '../markdown/tree';
import { finished } from '../markdown/writing';
import { marksIn } from '../pastes';
import { promptWords, shortened } from '../prompt';
import { decisionWords, noteWords } from '../words';
import { partsOf, promptParts, type Hit } from './parts';

export interface Way {
  /** The name the part's element has there. */
  at: string;
  /** What has to be open, from the outermost, or closed, by the names it has in opened.ts. */
  open: [id: string, open: boolean][];
  /** The row this density shows no line of, or not all it has to say. */
  calls: string | null;
}

export interface From {
  /** All the turns on the page, and which of them it is. `item`: null for its prompt. */
  turns: readonly ChatTurn[];
  turn: ChatTurn;
  item: ChatItem | null;
  density: Density;
  alive: boolean;
  /** The rows of the turn called up before. */
  called?: ReadonlySet<string>;
}

/** What a part of a text is in, of what folds in it, and the rest of the code it is in. */
function inText(all: readonly Flow[], name: (n: number) => string, { at, from }: Hit, textOf: () => string): string[] {
  for (const [n, f] of all.entries()) {
    const id = name(n);
    // A title is there with its section closed.
    if (id === at) return f.t === 'code' && textOf().slice(0, from).split('\n').length > FIRST ? [`${id}:all`] : [];
    if (!at.startsWith(`${id}.`)) continue;
    if (f.t === 'list') { const i = Number(at.slice(id.length + 1).split('.')[0]); return inText(f.items[i]?.in ?? [], (m) => `${id}.${i}.${m}`, { at, from, to: from }, textOf); }
    if (f.t === 'quote' || f.t === 'alert' || f.t === 'foot' || f.t === 'fold') return [...(f.t === 'fold' ? [id] : []), ...inText(f.in, (m) => `${id}.${m}`, { at, from, to: from }, textOf)];
  }
  return [];
}

function inPrompt({ id, prompt }: ChatTurn, { at, from, to }: Hit): string[] {
  const words = promptWords(prompt!), short = shortened(words);
  if (short === null) return [];
  const marks = marksIn(words.text, words.pastes), paste = /^paste:.*:(\d+)$/.exec(at);
  let end = to;
  if (paste) end = marks.find((m) => m.paste.n === Number(paste[1]))?.to ?? 0;
  // Each of them is one character of the part's text.
  else for (const m of marks) { if (m.from >= end - 1 || m.from >= from + (end - to)) break; end += m.to - m.from - 1; }
  return end > short.length ? [`prompt:${id}`] : [];
}

/** What isn't on the line itself, but opens under it. */
const UNDER = /\|(?:given|out|url|link:\d+|host:\d+|todo:\d+|\d+)$|:\d+\|o\d+$/;

/** The text a part is in, of a row that has some: its name on the page, and what it says. */
function textOf(i: ChatItem, at: string): [id: string, md: string] | null {
  const report = `${i.id}:report`;
  if (!at.startsWith(`${i.id}/`) && !at.startsWith(`${report}/`)) return null;
  if (i.k === 'agent') return [report, i.report ?? ''];
  if (i.k === 'text' || i.k === 'plan') return [i.id, i.md];
  if (i.k === 'thinking') return [i.id, i.text];
  if (i.k === 'tool' && i.what.t === 'message') return at.startsWith(report) ? [report, i.what.report ?? ''] : [i.id, i.what.text];
  if (i.k === 'note' && i.note.t !== 'clear' && i.note.t !== 'compact') { const { body } = noteWords(i.note); if (typeof body === 'string') return [i.id, body]; }
  return null;
}

export function wayTo(part: Hit, { turns, turn, item, density, alive, called }: From): Way {
  const block = blocksOf(turns).find((b) => b.b === 'left' && b.turns.includes(turn)), way: Way = { at: part.at, open: block ? [[block.id, true]] : [], calls: null };
  const open = (...ids: string[]) => { for (const id of ids) way.open.push([id, true]); };
  if (!item) { open(...inPrompt(turn, part)); return way; }

  const { id } = item, row = rowsOf(turn.items, density, alive && !turn.left, called).find((r) => (r.r === 'item' ? r.item.id === id : r.items.some((x) => x.id === id)));
  const decision = item.k === 'tool' || item.k === 'agent' ? decisionWords(item) : null, refused = decision !== null && !decision.yes;
  // The line it gets then has its own name.
  if (density === 'calm' && !called?.has(id) && (!row || (part.at === `${id}|why` && !refused))) way.calls = id;

  const text = textOf(item, part.at), under = text !== null || UNDER.test(part.at);
  /** Its line, by the name it was opened with; a step alone in a line it would share has that one's. */
  let line = /^(.*:\d+)\|[qao]\d*$/.exec(part.at)?.[1] ?? (refused ? `said:${id}` : id);
  if (row?.r === 'work') { if (row.items.length > 1) open(row.id); else line = row.id; }
  if (row?.r === 'file') { line = row.id; if (part.at === `${id}|name`) way.at = `${row.items[0]!.id}|name`; }
  if (part.at === `${id}|first`) way.open.push([line, false]);
  if (under && item.k !== 'text') open(line);
  if (item.k === 'tool' && item.what.t === 'edit') { const k = Number(/\|(\d+)$/.exec(part.at)?.[1] ?? -1); if (k >= firstOf(diffLines(item.what.hunks)).length) open(`${id}:all`); }
  if (text) open(...inText(finished(text[1]), (n) => `${text[0]}/${n}`, part, () => [...partsOf(item)].find((p) => p.at === part.at)?.text ?? ''));
  return way;
}
