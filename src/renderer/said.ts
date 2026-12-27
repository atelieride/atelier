// The palette's resume: list, looking also in what was said: main is asked once typing pauses, and asked again while it
// is still reading conversations.
import { useEffect, useMemo, useState } from 'react';
import type { Resumable, TerminalInfo } from '@shared/protocol';
import { SAID_MAX_QUERY, saidFit, saidFold, saidQuery, saidSnippet, type SaidAnswer, type SaidHit } from '@shared/said';

const PAUSE_MS = 120;

/** The hits a longer query keeps by what they show, until its own answer comes. */
export function stillSaid(hits: readonly SaidHit[], query: string): SaidHit[] {
  const q = saidQuery(query);
  return q ? hits.filter((h) => saidFit(saidFold(h.snippet), q)).map((h) => ({ ...h, ...saidSnippet(h.snippet, q) })) : [];
}

export interface Said { hits: SaidHit[]; searching: boolean }
const NOTHING: Said = { hits: [], searching: false };

/** What there is to show for `wanted` with the last answer that came, to this question or to one before it. */
export function saidSoFar(wanted: string | null, answer: (SaidAnswer & { query: string }) | null): Said {
  if (wanted === null) return NOTHING;
  if (!answer) return { hits: [], searching: true };
  if (answer.query === wanted) return { hits: answer.hits, searching: !answer.done };
  // Nothing had the shorter query: nothing has this one, and the list doesn't blink at each key.
  if (answer.done && answer.hits.length === 0 && saidQuery(wanted)!.phrase.startsWith(saidQuery(answer.query)!.phrase)) return NOTHING;
  return { hits: stillSaid(answer.hits, wanted), searching: true };
}

/** Asks main for `query` until every conversation was read, each answer told as it comes; `on` false: nobody wants it. */
export async function askSaid(query: string, on: () => boolean, tell: (a: SaidAnswer) => void): Promise<void> {
  for (let done = false; !done;) {
    const a: SaidAnswer = await window.atelier.claude.said(query).catch(() => ({ hits: [], done: true }));
    if (!on()) return;
    tell(a);
    done = a.done;
  }
}

/** What was said that fits `query`; null: nothing is looked for. The same object until something of it changes. */
export function useSaid(query: string | null): Said {
  const asked = query?.slice(0, SAID_MAX_QUERY) ?? null;
  const wanted = asked !== null && saidQuery(asked) ? asked : null;
  const [answer, setAnswer] = useState<(SaidAnswer & { query: string }) | null>(null);
  useEffect(() => {
    if (wanted === null) { setAnswer(null); return; }
    let on = true;
    const timer = setTimeout(() => void askSaid(wanted, () => on, (a) => setAnswer({ query: wanted, ...a })), PAUSE_MS);
    return () => { on = false; clearTimeout(timer); };
  }, [wanted]);
  return useMemo(() => saidSoFar(wanted, answer), [wanted, answer]);
}

/** What Enter does on a hit: its session is in a terminal here, waits under Resume, or has only its transcript. */
export function saidWhere(hit: Pick<SaidHit, 'sessionId'>, terminals: readonly TerminalInfo[], resumables: readonly Resumable[]): { kind: 'open'; id: string } | { kind: 'resumable'; id: string } | { kind: 'history' } {
  const open = terminals.find((x) => x.session?.sessionId === hit.sessionId);
  if (open) return { kind: 'open', id: open.id };
  const waits = resumables.find((r) => r.sessionId === hit.sessionId);
  return waits ? { kind: 'resumable', id: waits.id } : { kind: 'history' };
}
