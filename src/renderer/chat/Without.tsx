import { useEffect, useState } from 'react';
import type { BridgeState } from '@shared/chat/live';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { restartFromMenu } from '../restart-actions';
import { Float } from './Float';

type Why = Exclude<BridgeState, 'on'>;
/** What a new start of its Claude brings back. */
const RESTARTS: readonly Why[] = ['old', 'restart', 'away'];
/** A line that is cut comes back by itself, nearly always at once: between two tries there are never more than 15 seconds. */
const AWAY_MS = 20_000;

const KEY = 'atelier.chat.blocks';
let read: ReadonlySet<string> | null = null;
/** Why words come in blocks, as far as the person has read. */
function known(): ReadonlySet<string> {
  if (!read) try { read = new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]); } catch { read = new Set(); }
  return read;
}
function remember(why: Why): void {
  read = new Set([...known(), why]);
  try { localStorage.setItem(KEY, JSON.stringify([...read])); } catch { /* it holds in this window */ }
}

/** Claude's words come a block at a time: a small mark says it, and why. Read once, it is an icon. */
export function Without({ terminalId, why }: { terminalId: string; why: Why }) {
  const [there, setThere] = useState(why !== 'away'), [opener, setOpener] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (why !== 'away') { setThere(true); return; }
    setThere(false);
    const timer = setTimeout(() => setThere(true), AWAY_MS);
    return () => clearTimeout(timer);
  }, [why]);
  if (!there) return null;
  const quiet = known().has(why) && opener === null;
  return (
    <>
      <button type="button" className={`chat-without${quiet ? ' is-quiet' : ''}`} aria-haspopup="dialog" aria-expanded={opener !== null} aria-label={tc.blocks.label} data-tip={opener ? undefined : `${tc.blocks.label}\n${tc.blocks.tip}`}
        onClick={(e) => { setOpener(e.currentTarget); }}><Icon name="info" size={13} stroke={1.7} /><span>{tc.blocks.label}</span></button>
      {opener && (
        <Float label={tc.blocks.label} opener={opener} width={300} onClose={() => { remember(why); setOpener(null); }}>
          <div className="chat-why">
            <b>{tc.blocks.label}</b>
            <p>{tc.blocks[why]}</p>
            {RESTARTS.includes(why) && <button type="button" className="chat-btn" onClick={() => { remember(why); setOpener(null); restartFromMenu(terminalId); }}><Icon name="restart" size={13} stroke={1.7} />{t.restart.action}</button>}
          </div>
        </Float>
      )}
    </>
  );
}
