// The usage limit that stopped Claude: when it resets, and that Claude goes on by itself then, for as long as that is on.
import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { usageOf } from '../../schedules';
import { useApp } from '../../store';
import { useEach } from '../each';
import { useUntil } from '../until';
import { answers } from './answers';
import { InTerminal, NotDone, OnlyThere } from './Asking';
import { Card, Press } from './Card';
import { pauseOf, type Pause } from './pause';
import { stillOn } from './words';

/** What holds this session now, if a usage limit does. */
export function usePause(term: TerminalInfo): Pause | null {
  const { id, session, asleep } = term, since = session?.limitPause?.since, its = useEach(answers.limits, id);
  // What an account has used is told again and again while any session of it works: heard only by one that is held.
  const usage = useApp((s) => (since === undefined ? null : usageOf(term, s.usage)));
  const pause = asleep ? null : pauseOf(session, usage, Date.now(), its?.is === 'off' && its.since === since);
  useUntil(pause?.until ?? null);
  return pause;
}

export function Limit({ id, pause: { is, since, name, when }, leave }: { id: string; pause: Pause; leave: () => void }) {
  const l = tc.limit, its = useEach(answers.limits, id), off = its?.since === since ? its : null, card = { of: `${since} ${is}`, tone: 'limit', glyph: 'clock', leave } as const;
  if (is === 'enter') return <Card {...card} title={l.enterTitle}><p>{l.enter}</p><OnlyThere id={id} tip={l.inTerminalTip} /></Card>;
  // About to go on, there is nothing to turn off any more: what stops it then is Claude's own Stop.
  const late = is === 'late', why = late || !off?.not ? null : stillOn(off.not);
  return (
    <Card {...card} title={l.title(name)} hint={late ? l.reset(when) : l.resets(when)}>
      <p>{late ? l.goesOnSoon : l.goesOn(when)}</p>
      <NotDone why={why} />
      <div className="chat-acts">
        <Press pressed tip={l.resumeTip} off={late || off?.is === 'going'} onPress={() => { void answers.waitNot(id, since); }}><Icon name="check" size={13} stroke={1.9} />{l.resume}</Press>
        <span className="chat-acts-end"><InTerminal id={id} tip={l.inTerminalTip} /></span>
      </div>
    </Card>
  );
}
