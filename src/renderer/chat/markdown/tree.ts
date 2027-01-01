// A text of the conversation as the pieces it is drawn with. Every choice about what is in it is made here, so that
// drawing it is only drawing: what a link may open, what of HTML means something (the rest is text that can be read), what
// isn't there yet while the text is still being written.
import type { AlignType, Blockquote, Code, Link as MdLink, Nodes, PhrasingContent, RootContent } from 'mdast';
import { classifyHref } from '../../markdown/links';
import { NO_DEFS, Said, namesIn, yetToSay, type Defs } from './defs';
import { fromUrl } from './named';
import { FOLD, foldsLeft, isFold, openCode, parse, parseLines, parseWords } from './parse';

export type Inline =
  | string
  | { t: 'b' | 'i' | 's' | 'kbd' | 'sub' | 'sup'; in: Inline[] }
  | { t: 'code'; text: string }
  | { t: 'br' }
  | { t: 'web'; url: string; in: Inline[] }
  | { t: 'file'; path: string; line: number | null; in: Inline[] }
  /** `src` empty: its address isn't written yet. */
  | { t: 'img'; src: string; alt: string }
  /** The number that leads to a note. */
  | { t: 'mark'; id: string };

export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';
export type Align = AlignType;

export type Flow =
  | { t: 'p'; in: Inline[] }
  | { t: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; in: Inline[] }
  | { t: 'rule' }
  /** `open`: more of it is to come. */
  | { t: 'code'; lang: string; text: string; open: boolean }
  | { t: 'quote'; in: Flow[] }
  | { t: 'alert'; kind: AlertKind; in: Flow[] }
  /** `start`: the first number, null for a list without. `done`: null for what isn't to be ticked. */
  | { t: 'list'; start: number | null; items: { done: boolean | null; in: Flow[] }[] }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  /** `open`: it has no end, so that nobody meant what follows to be hidden. */
  | { t: 'fold'; title: Inline[]; in: Flow[]; open: boolean }
  | { t: 'foot'; id: string; in: Flow[] };

export interface How {
  /** What the rest of the text says of its links and notes. */
  defs?: Defs;
  /** More of the text is to come: a link or a note not said yet may still be. */
  live?: boolean;
  /** This is the part being written: its end is where the writing is. */
  last?: boolean;
}

const ALERT = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;
/** The kind of box a quote is, when its first line says so and nothing else; that line is taken away. */
function alertOf(q: Blockquote): AlertKind | null {
  const p = q.children[0], first = p?.type === 'paragraph' ? p.children[0] : undefined, m = first?.type === 'text' ? ALERT.exec(first.value) : null;
  if (!m || p?.type !== 'paragraph' || first?.type !== 'text') return null;
  // The line has something more on it: `[!NOTE] **words**`.
  if (m[0].length === first.value.length && !m[0].endsWith('\n') && p.children.length > 1) return null;
  first.value = first.value.slice(m[0].length);
  if (!first.value) p.children.shift();
  if (p.children.length === 0) q.children.shift();
  return m[1]!.toLowerCase() as AlertKind;
}

type Link = { t: 'web'; url: string } | { t: 'file'; path: string; line: number | null } | null;
/** What a link opens: a page, a file at its line, or nothing. */
function linkOf(address: string): Link {
  // `total.ts:12` would read as an address of a kind called total.ts.
  const url = fromUrl(address), at = /^(?![a-z][a-z0-9+.-]*:\/\/)(.*\.[a-z]\w*):(\d+)(?::\d+)?$/i.exec(url.trim());
  const h = classifyHref(at ? at[1]! : url);
  return h.kind === 'url' ? { t: 'web', url: h.url } : h.kind === 'file' ? { t: 'file', path: h.path, line: at ? Number(at[2]) : h.line } : null;
}

type Tag = 'kbd' | 'sub' | 'sup';
/** The tags that mean something, by the place in a line where each begins: which it is, and where it ends. */
function tagsIn(nodes: readonly PhrasingContent[]): Map<number, { tag: Tag; to: number }> {
  const begun: Record<Tag, number[]> = { kbd: [], sub: [], sup: [] }, all = new Map<number, { tag: Tag; to: number }>();
  nodes.forEach((n, i) => {
    const m = n.type === 'html' ? /^<(\/?)(kbd|sub|sup)>$/i.exec(n.value) : null, tag = m?.[2]!.toLowerCase() as Tag;
    if (!m) return;
    if (!m[1]) { begun[tag].push(i); return; }
    const from = begun[tag].pop();
    if (from !== undefined) all.set(from, { tag, to: i });
  });
  return all;
}

/**
 * A piece of the text being read: `text` is where the places of its nodes are, `depth` how far in one another they are,
 * `said` what the text has said of its links and notes so far.
 */
interface Page { text: string; live: boolean; said: Said; depth: number }

/** Further in than this, a text is as it is written: a page can't be drawn that goes on inside itself for ever. */
const DEEPEST = 24;
function inside<T>(page: Page, read: () => T, plain: () => T): T {
  if (page.depth >= DEEPEST) return plain();
  page.depth++;
  const all = read();
  page.depth--;
  return all;
}
const written = (page: Page, n: Nodes) => page.text.slice(n.position!.start.offset, n.position!.end.offset);

/** An address for a link that is said elsewhere, or not yet: the parser only has to know that there is one. */
const ELSEWHERE = 'later:';
/** The lines to read before a piece of a page, so that the links and notes it names are known in it. */
function ahead(md: string, { said, live }: Omit<Page, 'text'>): string {
  const names = new Set([...namesIn(md)].filter((n) => (n.startsWith('^') ? said.notes.has(n.slice(1)) : said.links.has(n))));
  if (live && md.includes('[')) yetToSay(md, (n) => names.add(n));
  if (names.size === 0) return '';
  const lines = [...names].map((n) => (n.startsWith('^') ? `[${n}]: .\n\n` : `[${n}]: ${ELSEWHERE}\n\n`)).join('');
  // Something that isn't of a note, or the last one would go on in what follows.
  return `${lines}<!---->\n\n`;
}

/** The blocks of a piece of Markdown. `last`: it ends where the writing is. `by`: how it is read. */
function piece(md: string, of: Omit<Page, 'text'>, last: boolean, by = parse): Flow[] {
  const before = ahead(md, of), page: Page = { ...of, text: before + md };
  const nodes = by(page.text).children.filter((n) => n.position!.start.offset! >= before.length);
  if (md.includes(']:')) for (const n of nodes) page.said.take(n);
  return flow(page, nodes, last);
}

function flow(page: Page, nodes: readonly RootContent[], last: boolean): Flow[] {
  const out: Flow[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (n.type === 'html' && isFold(n.value)) i = folds(page, nodes, i, last, out);
    else out.push(...block(page, n, last && i === nodes.length - 1));
  }
  return out;
}

function block(page: Page, n: RootContent, last: boolean): Flow[] {
  return n.type === 'blockquote' || n.type === 'list' ? inside<Flow[]>(page, () => blockOf(page, n, last), () => [{ t: 'p', in: [written(page, n)] }]) : blockOf(page, n, last);
}

function blockOf(page: Page, n: RootContent, last: boolean): Flow[] {
  switch (n.type) {
    case 'paragraph': return [{ t: 'p', in: line(page, n.children, last) }];
    case 'heading': return n.children.length > 0 ? [{ t: 'h', level: n.depth, in: line(page, n.children, last) }] : [];
    case 'thematicBreak': return [{ t: 'rule' }];
    case 'code': return [{ t: 'code', lang: n.lang ?? '', text: n.value, open: last && !ended(page, n) }];
    case 'blockquote': { const kind = alertOf(n), inside = flow(page, n.children, last); return [kind ? { t: 'alert', kind, in: inside } : { t: 'quote', in: inside }]; }
    case 'list': return [{ t: 'list', start: n.start ?? null, items: n.children.map((item, i) => ({ done: item.checked ?? null, in: flow(page, item.children, last && i === n.children.length - 1) })) }];
    case 'table': {
      const [head = [], ...rows] = n.children.map((r) => r.children.map((c) => line(page, c.children, last && r === n.children.at(-1) && c === r.children.at(-1))));
      // A row has as many cells as there are columns, empty ones too; not where they would be more than all that is written.
      const whole = head.length * rows.length <= n.position!.end.offset! - n.position!.start.offset!;
      return [{ t: 'table', align: head.map((_, x) => n.align?.[x] ?? null), head, rows: rows.map((r) => (whole ? head.map((_, x) => r[x] ?? []) : r.slice(0, head.length))) }];
    }
    case 'footnoteDefinition': return [{ t: 'foot', id: n.identifier, in: flow(page, n.children, last) }];
    case 'html': return piece(n.value, page, last, parseLines);
    default: return [];
  }
}

/** Whether a piece of code has the marks that end it. (One without marks at all has nothing to wait for.) */
function ended(page: Page, n: Code): boolean {
  const text = written(page, n), mark = /^(`{3,}|~{3,})/.exec(text)?.[1];
  return mark === undefined || new RegExp(`\\n[ \\t>]*${mark[0]}{${mark.length},}[ \\t]*$`).test(text);
}

/**
 * The section that folds from `from` on, with all that is in it, and what else its last lines say. Gives back the last
 * node it took.
 */
function folds(page: Page, nodes: readonly RootContent[], from: number, last: boolean, out: Flow[]): number {
  // Its lines are cut at their tags: what is between them is Markdown, blank lines around it or not.
  type Part = { tag: string } | { md: string } | { node: RootContent };
  const parts: Part[] = [];
  let depth = 0, to = from;
  for (; to < nodes.length; to++) {
    const n = nodes[to]!;
    if (n.type !== 'html') { parts.push({ node: n }); continue; }
    let at = 0;
    for (const m of n.value.matchAll(FOLD)) {
      parts.push({ md: n.value.slice(at, m.index) }, { tag: m[1]! + m[2]!.toLowerCase() });
      at = m.index + m[0].length;
    }
    parts.push({ md: n.value.slice(at) });
    depth += foldsLeft(n.value);
    if (depth <= 0) break;
  }
  const full = parts.filter((p) => !('md' in p) || p.md.trim()), here = last && to >= nodes.length - 1;
  let i = 0;
  const is = (tag: string, at = i) => { const p = full[at]; return p !== undefined && 'tag' in p && p.tag === tag; };
  const take = (into: Flow[]) => {
    const p = full[i++]!, end = here && i === full.length;
    if ('node' in p) into.push(...block(page, p.node, end));
    else if ('md' in p) into.push(...piece(p.md, page, end));
    else if (p.tag === 'details' && page.depth < DEEPEST) inside(page, () => section(into), () => {});
    else into.push({ t: 'p', in: [`<${p.tag}>`] });
  };
  const section = (into: Flow[]) => {
    const f: Extract<Flow, { t: 'fold' }> = { t: 'fold', title: [], in: [], open: false };
    if (is('summary')) {
      // A name with no end is the line it begins with.
      const whole = is('/summary', full.findIndex((p, n) => n > i && 'tag' in p));
      for (const from = ++i; i < full.length && (whole || i === from); i++) {
        const p = full[i]!;
        if ('tag' in p) break;
        put(f.title, ...(f.title.length > 0 ? [' '] : []), ...nameOf(page, 'md' in p ? p.md : written(page, p.node), here && i === full.length - 1));
      }
      if (whole) i++;
    }
    while (i < full.length && !is('/details')) take(f.in);
    // With no end, nobody meant to hide what follows.
    f.open = i++ >= full.length && !page.live;
    if (!page.live || f.title.length > 0 || f.in.length > 0) into.push(f);
  };
  while (i < full.length) take(out);
  return to;
}

/** What a section is called: words, whatever they begin like. */
function nameOf(page: Page, md: string, last: boolean): Inline[] {
  const name: Inline[] = [];
  for (const f of piece(md, page, last, parseWords)) if (f.t === 'p' || f.t === 'h') put(name, ...(name.length > 0 ? [' '] : []), ...f.in);
  return name.length > 0 ? name : [md.trim()];
}

/** Adds to a line: words that follow words are one with them. */
function put(line: Inline[], ...all: Inline[]): void {
  for (const i of all) {
    if (typeof i !== 'string') line.push(i);
    else if (typeof line.at(-1) === 'string') line[line.length - 1] += i;
    else if (i) line.push(i);
  }
}

const MARKS = { emphasis: 'i', strong: 'b', delete: 's' } as const;

/** The address of a file written in the text as it is: Markdown makes links only of the web's. What ends a sentence isn't of it, nor a parenthesis that began before it. */
const FILE_URL = /(?<![\w.+-])file:\/\/(?:localhost)?\/(?:[^\s()<>[\]"'`“”’«»‹›]|\([^\s()<>[\]"'`“”’«»‹›]*\))*(?:[^\s()<>[\]"'`“”’«»‹›.,;:!?]|\([^\s()<>[\]"'`“”’«»‹›]*\))/gi;
/** Words, with what they lead to where they are a file's address. `open`: the last of them may go on. */
function words(text: string, open: boolean): Inline[] {
  const out: Inline[] = [];
  let from = 0;
  for (const m of text.includes('file:') ? text.matchAll(FILE_URL) : []) {
    const to = m.index + m[0].length, link = m[0].endsWith('/') || (open && to === text.length) ? null : linkOf(m[0]);
    if (!link) continue;
    put(out, text.slice(from, m.index), { ...link, in: [m[0]] });
    from = to;
  }
  put(out, text.slice(from));
  return out;
}

/** The parts of a line of text. `last`: it ends where the writing is. `linked`: it is the words of a link. */
function line(page: Page, nodes: readonly PhrasingContent[], last: boolean, linked = false): Inline[] {
  const out: Inline[] = [], tags = tagsIn(nodes);
  const link = (url: string, words: Inline[]) => {
    const to = linkOf(url);
    if (!to) put(out, ...words); else put(out, { ...to, in: words.length > 0 ? words : [to.t === 'web' ? to.url : to.path] });
  };
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!, end = last && i === nodes.length - 1;
    switch (n.type) {
      case 'text': put(out, ...(linked ? [n.value] : words(n.value, end))); break;
      case 'emphasis': case 'strong': case 'delete': put(out, inside<Inline>(page, () => ({ t: MARKS[n.type], in: line(page, n.children, end, linked) }), () => written(page, n))); break;
      case 'inlineCode': put(out, { t: 'code', text: n.value.replace(/\n/g, ' ') }); break;
      case 'break': put(out, { t: 'br' }); break;
      case 'image': put(out, { t: 'img', src: n.url, alt: n.alt ?? '' }); break;
      case 'imageReference': put(out, { t: 'img', src: page.said.links.get(n.identifier) ?? '', alt: n.alt ?? '' }); break;
      case 'footnoteReference': put(out, { t: 'mark', id: n.identifier }); break;
      case 'linkReference': link(page.said.links.get(n.identifier) ?? '', line(page, n.children, false, true)); break;
      case 'link': {
        const bare = bareOf(page, n);
        if (bare === null) { link(n.url, line(page, n.children, false, true)); break; }
        // An address that may still go on, or only the beginning of one. One that is over ends before a quote that was opened before it.
        if (end || /^www\.*$/i.test(bare)) { put(out, bare); break; }
        const over = /(?<![“”’«»‹›])[“”’«»‹›]+$/.exec(bare)?.[0] ?? '';
        link(n.url.slice(0, n.url.length - over.length), [bare.slice(0, bare.length - over.length)]);
        put(out, over);
        break;
      }
      case 'html': {
        const t = tags.get(i);
        if (!t) { put(out, /^<br\s*\/?>$/i.test(n.value) ? { t: 'br' } : n.value); break; }
        put(out, inside<Inline>(page, () => ({ t: t.tag, in: line(page, nodes.slice(i + 1, t.to), false, linked) }), () => page.text.slice(n.position!.start.offset, nodes[t.to]!.position!.end.offset)));
        i = t.to;
        break;
      }
    }
  }
  return out;
}

/** An address written in the text as it is, with nothing around it; null for a link that has words, or its brackets. */
function bareOf(page: Page, n: MdLink): string | null {
  const text = n.children[0], at = n.position?.start.offset;
  if (n.children.length !== 1 || text?.type !== 'text' || (at !== undefined && /[[<]/.test(page.text[at]!))) return null;
  return text.value;
}

/** What a text is made of. */
export function read(source: string, { defs = NO_DEFS, live = false, last = false }: How = {}): Flow[] {
  const code = last ? openCode(source) : null;
  return code ? [{ t: 'code', lang: /^\s*(\S*)/.exec(code.about)![1]!, text: source.slice(code.from).replace(/\n$/, ''), open: true }] : piece(source, { live, said: new Said(defs), depth: 0 }, last);
}
