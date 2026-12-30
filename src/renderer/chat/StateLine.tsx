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
import { Act } from './dock/Act';
import { useEach } from './each';
import type { ChatState } from './feed';
import { Float } from './Float';
import { openPeek, peeks } from './peek';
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

/**
 * What the session is at, or what its last turn came to: a line that is always there, and as tall. `stop`: Claude is
 * stopped. `onSent`: something went from here. The keyboard is the field's after each.
 */
export function StateLine({ term, chat, aloud, stop, toField, onSent }: { term: TerminalInfo; chat: ChatState; aloud: Aloud; stop: () => void; toField: () => void; onSent: () => void }) {
  const menu = !!useEach(peeks.menus, term.id), now = Date.now(), line = stateLine(term, { ...chat, menu }, now), time = gone(line.since, now), said = plainly(line.words);
  useUntil(line.until);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const none = line.agents.length === 0;
  // The last of them is done.
  useEffect(() => { if (none && opener) { setOpener(null); setTimeout(restorePaneFocus, 0); } }, [none, opener]);

  // Claude is done, or waits, or its Claude Code does: whoever listens to the page is told.
  const is = line.menu ? 'menu' : line.tone, was = useRef(is);
  useEffect(() => {
    if (was.current !== is && is !== 'running') aloud(said);
    was.current = is;
  }, [is, said, aloud]);

  const words = <span className="chat-now-t"><Said words={line.words} /></span>;
  const opens = { type: 'button' as const, 'aria-haspopup': 'dialog' as const, 'aria-expanded': opener !== null, onClick: (e: { currentTarget: HTMLElement }) => setOpener(e.currentTarget) };
  return (
    <div className="chat-now">
      <span className={`chat-dot is-${line.tone}`} aria-hidden="true" />
      {line.opens ? <button {...opens} className="chat-now-w is-opens">{words}<Icon name="chevronDown" size={11} stroke={2} /></button> : <span className="chat-now-w" data-tip={line.tip ?? undefined}>{words}</span>}
      {!line.opens && !none && <button {...opens} className="chat-now-a">{agentsLabel(line.agents.length)}</button>}
      {time !== null && <time>{time}</time>}
      <span className="chat-now-end">
        {term.session && !term.asleep && chat.live.bridge !== 'on' && <Without terminalId={term.id} why={chat.live.bridge} />}
        {(line.tone === 'waiting' || line.menu || !!term.asleep?.asking) && (term.asleep
          ? <Act icon="terminal" words={tc.toTerminal} tip={tc.terminalTip} keys={kbd('⌘⌥J')} onClick={() => useApp.getState().setFace(term.id, 'terminal')} />
          : <Act icon="terminal" words={tc.toTerminal} tip={tc.peek.tip} onClick={() => openPeek(term.id)} />)}
        {line.signsIn && <Act icon="key" words={tc.signIn} tip={tc.signInTip} onClick={() => { void sending.command(term.id, '/login'); toField(); }} />}
        {line.tries && <Act icon="restart" words={tc.tryAgain.button} tip={tc.tryAgain.tip} onClick={() => { void sending.tell(term.id, tc.tryAgain.again); onSent(); toField(); }} />}
        {line.stops && <button type="button" className="chat-btn is-stop" aria-label={tc.stop} data-tip={tc.stopTip} data-kbd={kbd('⌘.')} onClick={() => { stop(); toField(); }}><Icon name="stop" size={12} stroke={1.8} /><span>{tc.stop}</span></button>}
      </span>
      {opener && !none && <Float label={tc.state.agents} opener={opener} width={360} onClose={() => setOpener(null)}><Agents agents={line.agents} now={now} /></Float>}
    </div>
  );
}
