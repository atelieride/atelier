import { memo, useEffect, useRef, useState } from 'react';
import type { Pending } from '@shared/chat/pending';
import { commandOf } from '@shared/chat/text';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import type { Aloud } from '../aloud';
import { apart, flat } from '../prompt';
import { sending } from '../sending';
import { Worded } from '../Worded';
import { Thumb } from './Pictured';
import { waitWords } from './waits';

/** As many of its pictures are enough to know it by. */
const FEW = 3;

/** Its pictures, small, and its words on one line, what was pasted among them by its name: a command and a line for the shell as they are. With no words, how many pictures. */
function Words({ p: { text: its, pasted, as, images } }: { p: Pending }) {
  if (its === null) return <span className="chat-wait-w is-dim">{tc.waits.command}</span>;
  const { text, pastes } = apart(its, pasted), line = flat(text), count = tc.waits.pictures(images.length);
  return (
    <span className="chat-wait-w" dir="auto">
      {images.length > 0 && <span className="chat-wait-pics" {...(line ? { role: 'img', 'aria-label': count } : { 'aria-hidden': true })}>{images.slice(0, FEW).map((i) => <Thumb key={i.path} of={i} />)}{line && images.length > FEW ? `+${images.length - FEW}` : null}</span>}
      {as === 'shell' ? <code>! {line}</code> : line ? <Worded text={line} pastes={pastes} name={as === 'command' ? `/${commandOf(its)?.name}` : undefined} /> : count}
    </span>
  );
}

const Go = ({ words, tip, onClick }: { words: string; tip?: string; onClick: () => void }) => <button type="button" className="chat-btn" aria-label={words} data-tip={tip} onClick={onClick}><Icon name="arrowUp" size={12} stroke={1.9} /><span>{words}</span></button>;

export interface WaitingProps {
  id: string;
  /** All that isn't in the conversation yet, in the order it goes. */
  pending: readonly Pending[];
  /** The person stopped Claude, and nothing was said since. */
  stopped: boolean;
  /** Claude is at work, and can be stopped. */
  works: boolean;
  /** Claude Code's own line can be read back. */
  reads: boolean;
  aloud: Aloud;
  /** The keyboard goes to the field. */
  toField: () => void;
}

/**
 * What was written and isn't in the conversation yet, over the field: what each waits for, and out of the line again.
 * What is done for all of them is at the end of the last one: always in the same place.
 */
export const Waiting = memo(function Waiting({ id, pending, stopped, works, reads, aloud, toField }: WaitingProps) {
  const rows = pending.filter((p) => p.is !== 'going');
  const line = rows.findLast((p) => p.is === 'step' || p.is === 'working'), held = rows.filter((p) => p.is === 'stopped' && !p.not && !p.box);
  const [taking, setTaking] = useState<string | null>(null);

  // One that didn't go in is said.
  const said = useRef(new Set<string>());
  const bad = rows.filter((p) => p.not);
  useEffect(() => { for (const p of bad) if (!said.current.has(p.key)) aloud(waitWords(p, stopped)); said.current = new Set(bad.map((p) => p.key)); });

  if (rows.length === 0) return null;
  const back = (key: string) => { setTaking(key); void sending.takeBack(id, key).then(() => { setTaking(null); toField(); }); };
  const send = (key?: string) => { window.atelier.chat.sendWaiting(id, key); toField(); };
  return (
    <ul className="chat-waits" aria-label={tc.waits.label}>
      {rows.map((p) => (
        <li key={p.key} className={`chat-wait${p.not ? ' is-bad' : ''}`}>
          <Icon name={p.not ? 'warning' : 'clock'} size={13} stroke={1.7} />
          <Words p={p} />
          <em>{waitWords(p, stopped)}</em>
          <span className="chat-wait-end">
            {(reads || p.is !== 'step') && <button type="button" className="chat-ib" aria-label={tc.waits.back} data-tip={`${tc.waits.back}\n${tc.waits.backTip}`} data-kbd={p === rows.at(-1) ? kbd('↑') : undefined} disabled={taking !== null} onClick={() => back(p.key)}><Icon name="edit" size={13} stroke={1.7} /></button>}
            {p.is === 'stopped' && (p.not || p.box) && <Go words={p.not ? tc.waits.again : tc.waits.all} onClick={() => send(p.key)} />}
            {p === held.at(-1) && <Go words={tc.waits.all} tip={tc.waits.allTip(held.length)} onClick={() => send()} />}
            {works && p === line && <Go words={tc.waits.now} tip={tc.waits.nowTip} onClick={() => { void sending.stop(id, 'send'); toField(); }} />}
          </span>
        </li>
      ))}
    </ul>
  );
});
