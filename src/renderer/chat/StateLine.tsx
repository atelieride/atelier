import { useEffect, useRef, useState } from 'react';
import { duration, plainly, stepWords, type AgentItem } from '@shared/chat/step-words';
import { agentsLabel } from '@shared/session-view';
import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { kbd } from '../kbd';
import { restorePaneFocus } from '../pane-focus';
import { useApp } from '../store';
import type { Aloud } from './aloud';
import { answers, leftOf } from './cards/answers';
import type { Pause } from './cards/pause';
import { whereAnswered } from './cards/words';
import { Act } from './dock/Act';
import { useEach } from './each';
import type { ChatState } from './feed';
import { Float } from './Float';
import { openPeek, peeks } from './peek';
import { comingText } from './resume';
import { Said } from './rows/Step';
import { sending } from './sending';
import { stateLine } from './state';
import { useUntil } from './until';
import { Without } from './Without';

const SECOND = 1000;
/** The time gone by, in whole seconds. */
const gone = (since: number | null, now: number): string | null => (since !== null && now - since >= SECOND ? duration(Math.floor((now - since) / SECOND) * SECOND) : null);

/** What each agent is on, how far it is and since when. */
function Agents({ agents, now }: { agents: readonly AgentItem[]; now: number }) {
  return (
    <ul className="chat-agents">
      {agents.map((a) => <li key={a.id}><span>{plainly(stepWords(a))}</span><i>{[...(a.steps ? [tc.steps(a.steps)] : []), ...[gone(a.at, now)].filter(Boolean)].join(', ')}</i></li>)}
    </ul>
  );
}

/** For how long it says where a request was answered, when that wasn't here. */
const WENT_MS = 4000;
/** Where that was, unless what is left of its card says it. */
function useWent(id: string, { asks, was }: ChatState): string | null {
  const last = useRef({ was, words: null as string | null, until: 0 }), all = useEach(answers.all, id);
  if (was !== null && was !== last.current.was) last.current = { was, words: whereAnswered(was.in), until: Date.now() + WENT_MS };
  const { was: its, words, until } = last.current, now = Date.now() < until;
  useUntil(now ? until : null);
  return now && !leftOf(all, asks, was).some((o) => o.ask.n === its?.n) ? words : null;
}

/**
 * What the session is at, or what its last turn came to: a line that is always there, and as tall. `stop`: Claude is
 * stopped. `onSent`: something went from here. The keyboard is the field's after each.
 */
export function StateLine({ term, chat, pause, aloud, stop, toField, onSent }: { term: TerminalInfo; chat: ChatState; pause: Pause | null; aloud: Aloud; stop: () => void; toField: () => void; onSent: () => void }) {
  const menu = !!useEach(peeks.menus, term.id), comes = useApp((s) => comingText(s, term)), over = !term.session, went = useWent(term.id, chat);
  const now = Date.now(), began = useRef<number | null>(null);
  began.current = comes === null ? null : began.current ?? now;
  const line = stateLine(term, { ...chat, menu, pause, comes, since: began.current }, now);
  const time = went === null ? line.beside ?? gone(line.since, now) : null, said = over && comes === null ? tc.over.ended : [plainly(line.words), line.beside].filter(Boolean).join(', ');
  useUntil(line.until);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const none = line.agents.length === 0;
  // The last of them is done.
  useEffect(() => { if (none && opener) { setOpener(null); setTimeout(restorePaneFocus, 0); } }, [none, opener]);

  // Claude is done, or waits, or its Claude Code does, or it is there no more: whoever listens to the page is told. (What it asks
  // is read out with its card.)
  const is = line.menu ? 'menu' : comes ?? (over ? 'over' : pause?.is ?? line.tone), was = useRef(is), asked = chat.asks.length > 0;
  useEffect(() => {
    if (was.current !== is && is !== 'running' && !asked) aloud(said);
    was.current = is;
  }, [is, said, aloud, asked]);

  useEffect(() => { if (went !== null) aloud(went); }, [went, aloud]);

  const words = <span className="chat-now-t"><Said words={line.words} /></span>;
  const opens = { type: 'button' as const, 'aria-haspopup': 'dialog' as const, 'aria-expanded': opener !== null, onClick: (e: { currentTarget: HTMLElement }) => setOpener(e.currentTarget) };
  return (
    <div className="chat-now">
      <span className={`chat-dot is-${line.tone}`} aria-hidden="true" />
      {went !== null ? <span className="chat-now-w">{went}</span> : line.opens ? <button {...opens} className="chat-now-w is-opens">{words}<Icon name="chevronDown" size={11} stroke={2} /></button> : <span className="chat-now-w" data-tip={line.tip ?? undefined}>{words}</span>}
      {went === null && !line.opens && !none && <button {...opens} className="chat-now-a">{agentsLabel(line.agents.length)}</button>}
      {time !== null && <time className={line.beside === null ? undefined : 'is-said'}>{time}</time>}
      <span className="chat-now-end">
        {term.session && !term.asleep && chat.live.bridge !== 'on' && <Without terminalId={term.id} why={chat.live.bridge} />}
        {(line.menu || line.slow || (!asked && line.tone === 'waiting') || !!term.asleep?.asking || !!term.asleep?.failed) && (term.asleep
          ? <Act icon="terminal" words={tc.openTerminal} tip={tc.terminalTip} keys={kbd('⌘⌥J')} onClick={() => useApp.getState().setFace(term.id, 'terminal')} />
          : <Act icon="terminal" words={tc.toTerminal} tip={tc.peek.tip} onClick={() => openPeek(term.id)} />)}
        {line.signsIn && <Act icon="key" words={tc.signIn} tip={tc.signInTip} onClick={() => { void sending.command(term.id, '/login'); toField(); }} />}
        {line.tries && <Act icon="restart" words={tc.tryAgain.button} tip={tc.tryAgain.tip} onClick={() => { void sending.tell(term.id, tc.tryAgain.again, onSent); toField(); }} />}
        {line.stops && <button type="button" className="chat-btn is-stop" aria-label={tc.stop} data-tip={tc.stopTip} data-kbd={kbd('⌘.')} onClick={() => { stop(); toField(); }}><Icon name="stop" size={12} stroke={1.8} /><span>{tc.stop}</span></button>}
      </span>
      {opener && !none && <Float label={tc.state.agents} opener={opener} width={360} onClose={() => setOpener(null)}><Agents agents={line.agents} now={now} /></Float>}
    </div>
  );
}
