import { memo, useRef } from 'react';
import { workWords } from '@shared/chat/step-words';
import type { ChatItem } from '@shared/chat/types';
import type { ChatRow } from '@shared/chat/work';
import { tchat as tc } from '../../i18n/chat';
import { useWhere } from '../context';
import { densityMenu } from '../Eye';
import { density } from '../density';
import { Words } from '../markdown/Words';
import { decisionWords, spanOf } from '../words';
import { Plan, Questions, Todos } from './Asked';
import { Line, copyItem, menuOn } from './Line';
import { Note } from './Note';
import { Decided, FileEdits, Step, timeOf, type StepItem } from './Step';

const isStep = (i: ChatItem): i is StepItem => i.k === 'tool' || i.k === 'agent' || i.k === 'thinking';

/** Steps that share a line; one alone has its own words. */
function Work({ row }: { row: Extract<ChatRow, { r: 'work' }> }) {
  const [one] = row.items;
  if (row.items.length === 1 && isStep(one!)) return <Step item={one} line={row.id} />;
  return (
    <Line id={row.id} meta={timeOf(spanOf(row.items))} body={() => <div className="chat-steps">{row.items.map((i) => (isStep(i) ? <Step key={i.id} item={i} /> : null))}</div>}>
      {workWords(row.items, row.more)}
    </Line>
  );
}

/** What Claude says; read out as it comes, a finished part at a time. */
function Say({ item }: { item: Extract<ChatItem, { k: 'text' }> }) {
  const { aloud, since } = useWhere(), live = item.open === true, news = useRef(live || (item.at !== null && item.at >= since));
  return (
    <div className="chat-say" onContextMenu={menuOn(() => [copyItem('text', tc.menu.copyAnswer, item.md), 'sep', ...densityMenu(density.get())])}>
      <Words id={item.id} md={item.md} live={live} aloud={news.current ? aloud : undefined} />
    </div>
  );
}

function Item({ item, open, answers }: { item: ChatItem; open: boolean; answers: boolean }) {
  switch (item.k) {
    case 'text': return <Say item={item} />;
    case 'thinking': return <Step item={item} open={open} />;
    case 'tool': case 'agent': {
      const d = decisionWords(item);
      if (d && !d.yes) return <Decided item={item} open={open} />;
      return <>{d && answers && <Decided item={item} />}<Step item={item} open={open} /></>;
    }
    case 'question': return <Questions item={item} open={open} />;
    case 'plan': return <Plan item={item} open={open} />;
    case 'todos': return <Todos item={item} open={open} />;
    case 'note': return <Note item={item} open={open} />;
  }
}

/** A line of a turn, whatever it holds. `answers`: what the person let Claude do has a line too. */
export const Row = memo(function Row({ row, answers }: { row: ChatRow; answers: boolean }) {
  return (
    <div className={`chat-row is-${row.r === 'item' ? row.item.k : row.r}`} data-row={row.id}>
      {row.r === 'work' ? <Work row={row} />
        : row.r === 'file' ? <>{answers && <Decided item={row.items[0]!} />}<FileEdits id={row.id} items={row.items} open={row.open} /></>
          : <Item item={row.item} open={row.open} answers={answers} />}
    </div>
  );
}, (a, b) => a.answers === b.answers && alike(a.row, b.row));

const steps = (r: ChatRow): readonly ChatItem[] => (r.r === 'item' ? [r.item] : r.items);
/** Rows are made anew each time; what they hold isn't, unless it changed. */
function alike(a: ChatRow, b: ChatRow): boolean {
  if (a.r !== b.r || a.id !== b.id || ('open' in a && 'open' in b && a.open !== b.open) || ('more' in a && 'more' in b && a.more !== b.more)) return false;
  const [x, y] = [steps(a), steps(b)];
  return x.length === y.length && x.every((i, n) => i === y[n]);
}
