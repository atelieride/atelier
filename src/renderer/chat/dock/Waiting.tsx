import { memo, useEffect, useRef, useState } from 'react';
import type { Pending } from '@shared/chat/pending';
import { commandOf } from '@shared/chat/text';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import type { Aloud } from '../aloud';
import { sending } from '../sending';
import { waitWords } from './waits';

/** Longer than a line is, on any screen. */
const LINE = 400;

/** Its words on one line: a command and a line for the shell as they are. */
function Words({ p: { text, as, images } }: { p: Pending }) {
  if (text === null) return <span className="chat-wait-w is-dim">{tc.waits.command}</span>;
  const line = text.slice(0, LINE).replace(/\s+/g, ' ').trim(), name = as === 'command' ? `/${commandOf(text)?.name ?? ''}` : null;
  return <span className="chat-wait-w" dir="auto">{as === 'shell' ? <code>! {line}</code> : name !== null && line.startsWith(name) ? <><code>{name}</code>{line.slice(name.length)}</> : line || tc.waits.pictures(images.length)}</span>;
}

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
            {p.is === 'stopped' && (p.not || p.box) && <button type="button" className="chat-btn" onClick={() => send(p.key)}>{p.not ? tc.waits.again : tc.waits.all}</button>}
            {p === held.at(-1) && <button type="button" className="chat-btn" data-tip={tc.waits.allTip(held.length)} onClick={() => send()}><Icon name="arrowUp" size={12} stroke={1.9} />{tc.waits.all}</button>}
            {works && p === line && <button type="button" className="chat-btn" data-tip={tc.waits.nowTip} onClick={() => { void sending.stop(id, 'send'); toField(); }}>{tc.waits.now}</button>}
          </span>
        </li>
      ))}
    </ul>
  );
});
