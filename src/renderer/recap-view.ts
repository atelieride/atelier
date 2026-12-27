// Recap as the sheet shows it: its ranges, the requests in one list, what a row says of each. Pure.
import type { TerminalInfo } from '@shared/protocol';
import type { RepoStatus } from '@shared/git';
import type { Away, Recap, RecapFile, RecapRequest, RecapSession, RecapTests } from '@shared/recap/types';
import { ABOUT, tr } from './i18n/recap';
import { leftAt } from './recap-note';
import { effectiveState } from '@shared/background';
import { toCanonical } from '@shared/paths';
import { isWaiting } from '@shared/session-view';

export type RangeId = 'away' | 'today' | 'yesterday';
export interface RecapRange { id: RangeId; label: string; tip?: string; since: number }

const midnight = (now: number, days: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days); return d.getTime(); };

/** The ranges to choose from, since the person left first, when they did. */
export function recapRanges(away: Away | null, now: number): RecapRange[] {
  const yesterday = midnight(now, 1);
  return [
    ...(away ? [{ id: 'away' as const, label: tr.ranges.away(leftAt(away.from, now)), tip: tr.ranges.awayTip, since: away.from }] : []),
    { id: 'today', label: tr.ranges.today, since: midnight(now, 0) },
    { id: 'yesterday', label: tr.ranges.yesterday, since: yesterday }
  ];
}

export type RowState = 'working' | 'waiting' | 'interrupted' | 'error' | 'done';
export interface RecapRow { key: string; session: RecapSession; terminal: TerminalInfo | null; title: string; request: RecapRequest; state: RowState }

/**
 * Every request, the latest news first. What a session is doing now is about the last thing asked in it: a request that
 * came after it, not answered yet or sent since this was read, leaves it as it ended.
 */
export function recapRows(recap: Recap, terminals: readonly TerminalInfo[]): RecapRow[] {
  return recap.sessions.flatMap((session) => {
    const terminal = terminals.find((t) => t.id === session.terminalId) ?? null;
    const now = terminal && !terminal.asleep && (terminal.session?.lastMessageAt ?? 0) <= recap.at ? terminal : null;
    return session.requests.map((request): RecapRow => {
      const live = request.last ? now : null;
      const state = live && isWaiting(live.session) ? 'waiting' : live && effectiveState(live) === 'running' ? 'working' : request.stopped ?? 'done';
      return { key: `${session.sessionId}:${request.at}`, session, terminal, title: terminal?.title ?? session.title, request, state };
    });
  }).sort((a, b) => b.request.end - a.request.end);
}

export function recapTotals(recap: Recap): { sessions: number; files: number; commits: number } {
  const all = recap.sessions.flatMap((s) => s.requests);
  return { sessions: recap.sessions.length, files: new Set(all.flatMap((r) => r.files.map((f) => f.path))).size, commits: new Set(all.flatMap((r) => r.commits.map((c) => c.hash))).size };
}

export interface TestsView { tone: 'ok' | 'bad' | 'dim'; text: string; counts: string }
export function testsView(t: RecapTests): TestsView {
  const counts = tr.counts(t.passed, t.failed);
  if (t.ok === null) return { tone: 'dim', text: tr.notShown, counts };
  return t.ok ? { tone: 'ok', text: tr.passed, counts } : { tone: 'bad', text: tr.testsFailed, counts };
}

/** `open`: where a click opens it (Changes' diff while it has one); null outside the window's folders. */
export interface FileRow { file: RecapFile; name: string; dir: string; open: { path: string; rel: string; mode?: 'margin' | 'diff' } | null }

/** `within`: a path's place in the window's folders. */
export function fileRows(files: readonly RecapFile[], within: (path: string) => { rel: string } | null, repos: readonly RepoStatus[]): FileRow[] {
  const changed = new Map(repos.flatMap((r) => r.changes.map((c) => [c.path, c.kind] as const)));
  return files.map((file) => {
    const at = within(file.path);
    const parts = (at?.rel ?? toCanonical(file.path)).split('/');
    const name = parts.pop()!;
    const kind = changed.get(file.path);
    return { file, name, dir: parts.join('/'), open: at && { path: file.path, rel: at.rel, ...(kind ? { mode: kind === 'D' ? 'margin' as const : 'diff' as const } : {}) } };
  });
}

/** Ask's question about a request; a question the person was writing there stays. */
export function askDraft(prompt: string, now: string | undefined): string {
  return now && !now.startsWith(ABOUT) ? now : tr.question(promptLine(prompt));
}

/** A prompt in one line, for a question about it. */
function promptLine(prompt: string, max = 80): string {
  const one = prompt.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}
