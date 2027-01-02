// What a conversation names that can be opened again: files, artifacts, pull requests, tasks, pages. What an address leads
// to, what its row is called, and the words around a mention. Pure: the thread that reads the transcript finds them, and the
// window lists them.
import { ARTIFACT_URL } from '../artifact-url';
import { cutEnd, oneLine } from '../companion/text';
import type { Span } from './spans';

/** Where a row is listed. */
export type Section = 'files' | 'artifacts' | 'code' | 'tasks' | 'web';
export const SECTIONS: readonly Section[] = ['files', 'artifacts', 'code', 'tasks', 'web'];

/** `sure`: it is a file for certain, as a link to a name with an ending, or what a step had. Any other may be anything until the project is known to have it. */
export type Target = { t: 'file'; path: string; sure: boolean } | { t: 'page'; url: string };

/** Some words of a text on one line, and where in them the mention is. */
export interface Around { text: string; from: number; to: number }

/** Where something was named: a place as a search has it (`item` null: in the prompt), and how it was written there. */
export interface Mention {
  turn: string;
  item: string | null;
  at: string;
  from: number;
  to: number;
  /** Its place among all the others: the last one has the highest. */
  n: number;
  who: 'you' | 'claude';
  when: number | null;
  line: number | null;
  /** The address as it was written there, when that says more than the target's. */
  url?: string;
  label: string | null;
  around: Around;
}

/** A target as it was written. `mentions`: the last ones, latest first; none: only a step had it, or published it. */
export interface Written {
  id: string;
  target: Target;
  count: number;
  mentions: Mention[];
  /** The place of the last step that had it. */
  step?: number;
  /** What it was last published as, and the place of that. */
  made?: { title: string; n: number };
}

/**
 * What changed in a conversation's list since `next` was given. `rows`: new, or as they are now; one with no count, no step
 * and not made has gone. `all`: these are all of them. `done`: nothing more is to be read now. `more`: there were too many,
 * and the oldest aren't listed.
 * `unreadable`: its transcript can't be read.
 */
export interface Mentioned { key: string; rows: Written[]; all?: true; next: string; done: boolean; more?: true; unreadable?: true }

/** A page a mention leads to. `here`: this computer serves it. */
export interface Page { id: string; in: Exclude<Section, 'files'>; name: string; under: string; host: string; here: boolean }

const MOST_NAME = 200;
/** A name as a row can have it: on one line, without what can't be seen, and no longer than it can be read. */
export const nameOf = (s: string): string => cutEnd(oneLine(s), MOST_NAME);
const said = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

const PULL = /^\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d{1,9})(?:\/|$)/;
const MERGE = /^\/([\w.-]+(?:\/[\w.-]+)+)\/-\/(merge_requests|issues)\/(\d{1,9})(?:\/|$)/;
const CLICKUP = /^\/t\/(?:\d+\/)?([A-Za-z\d-]{1,64})\/?$/;
const JIRA_HOST = /^[a-z\d][a-z\d-]{0,62}\.atlassian\.net$/, JIRA = /^\/browse\/([A-Z][A-Z\d_]{0,19}-[1-9]\d{0,8})\/?$/;
const HERE = /^(?:(?:[\w-]+\.)?localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])$/;

/** What an address leads to; null: no page. */
export function pageOf(url: string): Page | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.host.replace(/^www\./, ''), path = u.pathname.replace(/\/+$/, ''), plain = u.protocol === 'https:' && !u.username && !u.password;
  const is = (sec: Page['in'], id: string, name: string): Page => ({ id: `${sec}:${id}`, in: sec, name: nameOf(name), under: host, host, here: false });
  if (plain) {
    if (ARTIFACT_URL.test(`${u.origin}${path}`)) { const id = path.slice(path.lastIndexOf('/') + 1); return is('artifacts', id, `Artifact ${id.slice(0, 6)}`); }
    const pull = host === 'github.com' ? PULL.exec(u.pathname) : null, merge = pull ? null : MERGE.exec(u.pathname);
    const name = pull ? `${pull[1]}#${pull[2]}` : merge && `${merge[1]}${merge[2] === 'issues' ? '#' : '!'}${merge[3]}`;
    if (name) return is('code', `${host}/${name.toLowerCase()}`, name);
    const task = host === 'app.clickup.com' ? CLICKUP.exec(u.pathname) : JIRA_HOST.test(host) ? JIRA.exec(u.pathname) : null;
    if (task) return is('tasks', `${host}/${task[1]}`, task[1]!);
  }
  const here = HERE.test(u.hostname), end = said(path.slice(path.lastIndexOf('/') + 1)) + u.search;
  // The first page of a site is called as the site is.
  const name = here ? `${host}${said(path)}${u.search}` : end || host;
  const login = u.username || u.password ? `${u.username}:${u.password}@` : '';
  return { ...is('web', `${u.protocol}//${login}${u.host}${path}${u.search}`, name), here, under: end || here ? host : u.origin };
}

/** The same for whatever is written in another way and leads to the same place; null: an address of no page. */
export const idOf = (t: Target): string | null => (t.t === 'file' ? `file:${t.path}` : pageOf(t.url)?.id ?? null);

/** What a link is called by its words; null: they only say where it leads, or nothing. */
export function labelOf(words: string, url: string | null): string | null {
  const label = nameOf(words), bare = (s: string) => s.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase();
  return label === '' || (url !== null && bare(label) === bare(url)) ? null : label;
}

/** The sites whose pull requests need no word of where they are. */
const KNOWN = new Set(['github.com', 'gitlab.com']);

/** What a page's row says. The words of a link may say anything: where it leads for certain is under them. */
export function titled({ in: sec, name, under, host }: Page, label: string | null): { name: string; under: string } {
  if (label === null || label === name) return { name, under };
  return { name: label, under: sec === 'code' || sec === 'tasks' ? (KNOWN.has(host) ? name : `${name} · ${host}`) : host };
}

/** Characters of a text around a mention, and how many of them come before it at most: two lines of the list have the name in them, however narrow it is. */
const AROUND = 160, BEFORE = 28;
/** As much of the text as can come to that many once it is on one line; more blanks than that in a row aren't worth reading. */
const LOOKED = 600;

/** On one line; a blank at either end of it is between two words of the text, and stays. */
const line = (s: string): string => { const all = s.replace(/\0/g, ' '), one = oneLine(all); return one && `${/^\s/.test(all) ? ' ' : ''}${one}${/\s$/.test(all) ? ' ' : ''}`; };
/** The end of what comes before, and the beginning of what comes after, from a word to a word. `cut`: there is more of it. */
function endOf(s: string, most: number, cut: boolean): string {
  if (!cut && s.length <= most) return s;
  const kept = s.slice(s.length - Math.max(0, most - 1)), word = kept.search(/\s\S/);
  return `…${word < 0 ? kept.replace(/^[\udc00-\udfff]/, '') : kept.slice(word + 1)}`;
}
function startOf(s: string, most: number, cut: boolean): string {
  if (!cut && s.length <= most) return s;
  const kept = s.slice(0, Math.max(0, most - 1)), word = kept.lastIndexOf(' ');
  return `${word > 0 ? kept.slice(0, word) : kept.replace(/[\ud800-\udbff]$/, '')}…`;
}

export function aroundOf(text: string, { from, to }: Span): Around {
  const first = Math.max(0, from - LOOKED), last = Math.min(text.length, to + LOOKED);
  const name = cutEnd(oneLine(text.slice(from, Math.min(to, from + LOOKED))), AROUND - 2);
  const before = endOf(line(text.slice(first, from)).trimStart(), Math.min(BEFORE, AROUND - 1 - name.length), first > 0);
  const after = startOf(line(text.slice(to, last)).trimEnd(), AROUND - before.length - name.length, last < text.length);
  return { text: `${before}${name}${after}`, from: before.length, to: before.length + name.length };
}
