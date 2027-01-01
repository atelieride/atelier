import { memo, useMemo } from 'react';
import { stripOf } from '@shared/chat/strip';
import type { ChatTurn } from '@shared/chat/types';
import { rowsOf, type Density } from '@shared/chat/work';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import type { LiveState } from '@shared/chat/live';
import type { AtWork } from './at-work';
import { Bubble, Pin } from './Bubble';
import { CopyButton } from './CopyButton';
import { useEach } from './each';
import { LiveWindow } from './LiveWindow';
import { called } from './opened';
import { Strip } from './Strip';
import { Line } from './rows/Line';
import { Row } from './rows/Row';
import { timeOf } from './rows/Step';
import { endWords } from './words';

/** Claude's last words in a turn: what it answered, when it came to an answer. */
function answerOf(turn: ChatTurn): string | null {
  const last = turn.items.at(-1);
  return turn.end && last?.k === 'text' ? last.md : null;
}

/** The turn Claude is at work on, as it is now. */
export interface UnderWay extends AtWork { turn: string; live: LiveState; waits: boolean }

/** A prompt and all that came of it. `alive`: its session is there. `now`: Claude is at work on it. */
export const Turn = memo(function Turn({ turn, density, alive, now = null }: { turn: ChatTurn; density: Density; alive: boolean; now?: UnderWay | null }) {
  const up = useEach(called, turn.id);
  const items = now?.rows ?? turn.items, rows = useMemo(() => rowsOf(items, density, alive, up), [items, density, alive, up]);
  const strip = useMemo(() => stripOf(turn), [turn]);
  const ended = endWords(turn), answer = answerOf(turn), time = turn.end ? timeOf(turn.end.ms) : null;
  const begins = turn.part === undefined || turn.part === 'first', goesOn = turn.part === 'first' || turn.part === 'middle';
  return (
    <article className={`chat-turn${goesOn ? ' goes-on' : !strip && answer !== null ? ' is-short' : ''}`} data-turn={turn.id}>
      {turn.prompt && begins && <Bubble id={turn.id} prompt={turn.prompt} at={turn.at} />}
      {turn.prompt && <Pin prompt={turn.prompt} />}
      {rows.map((r) => <Row key={r.id} row={r} answers={density !== 'calm' || (up?.has(r.id) ?? false)} />)}
      {now?.shows && <LiveWindow shows={now.shows} live={now.live} waits={now.waits} />}
      {ended && <div className="chat-said" data-row="end"><Icon name={turn.end!.how === 'lost' ? 'warning' : 'stop'} size={13} stroke={1.8} />{ended}</div>}
      {strip ? <Strip strip={strip} did={turn.did!} answer={answer} />
        : answer !== null && <div className="chat-ops is-claude" data-row="ops">{time && <span>{time}</span>}<CopyButton text={() => answer} label={tc.menu.copyAnswer} /></div>}
    </article>
  );
});

/** Turns the person went back from: out of the conversation, there to be read. */
export const Left = memo(function Left({ id, turns, density }: { id: string; turns: readonly ChatTurn[]; density: Density }) {
  return (
    <div className="chat-turn chat-left" data-turn={id}>
      <Line id={id} glyph="resume" body={() => turns.map((t) => <Turn key={t.id} turn={t} density={density} alive={false} />)}>{tc.left(turns.filter((t) => t.prompt && t.part !== 'middle' && t.part !== 'last').length || turns.length)}</Line>
    </div>
  );
}, (a, b) => a.id === b.id && a.density === b.density && a.turns.length === b.turns.length && a.turns.every((t, i) => t === b.turns[i]));
