// What Claude asked the person, the plan it made for them, and the list it works through.
import { quoted } from '@shared/chat/step-words';
import type { ChatItem, RowStatus } from '@shared/chat/types';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { Words } from '../markdown/Words';
import { chosenOn, todoWords } from '../words';
import { Line, copyItem } from './Line';
import { Own } from './Own';

type QuestionItem = Extract<ChatItem, { k: 'question' }>;
type PlanItem = Extract<ChatItem, { k: 'plan' }>;

const pending = (status: RowStatus) => (status === 'running' ? tc.asked.waits : status === 'lost' ? tc.unfinished : tc.asked.none);

/** Claude's questions and what the person chose; the other choices when it is opened. */
export function Questions({ item, open }: { item: QuestionItem; open: boolean }) {
  return (
    <>
      {item.questions.map((q, n) => {
        const its = chosenOn(q, item.answers?.[n] ?? []), chosen = its ?? [];
        const under = (
          <div className="chat-answers">
            {chosen.map((a, k) => <span key={a} className="chat-pick" data-part={`${item.id}:${n}|a${k}`}><Icon name="check" size={11} stroke={2.2} />{a}</span>)}
            {chosen.length === 0 && <span className="chat-none">{its ? pending(item.status) : tc.asked.decide}</span>}
          </div>
        );
        return (
          <Line key={n} id={`${item.id}:${n}`} glyph="ask" wraps open={open} under={under} menu={() => [copyItem('question', tc.menu.copy, [q.question, ...(its ?? [tc.asked.decide])].join('\n'))]}
            body={q.options.length === 0 ? null : () => (
              <ul className="chat-options">
                {q.options.map((o, k) => (
                  <li key={o.label} className={chosen.includes(o.label) ? 'is-on' : ''}>
                    <span className="chat-mark" aria-hidden="true">{chosen.includes(o.label) && <Icon name="check" size={10} stroke={2.4} />}</span>
                    <span data-part={`${item.id}:${n}|o${k}`}><b>{o.label}</b>{o.description && o.description !== o.label && <> {o.description}</>}{o.preview && <pre className="chat-given mono">{o.preview}</pre>}</span>
                  </li>
                ))}
              </ul>
            )}>
            <span className="chat-q" data-part={`${item.id}:${n}|q`}>{q.question}</span>
          </Line>
        );
      })}
      {item.words && <div className="chat-said"><Own at={`${item.id}|words`} own={{ of: item.words }}>{tc.asked.added(item.words)}</Own></div>}
    </>
  );
}

/** A plan's own title, when it starts with one. */
const titleOf = (md: string) => /^\s*#{1,3}\s+(.+)/.exec(md)?.[1]?.replace(/[*`_]/g, '').trim() ?? null;

/** A plan: a document of its own, and what the person said of it. */
export function Plan({ item, open }: { item: PlanItem; open: boolean }) {
  const title = titleOf(item.md), { status, words } = item;
  const said = status === 'ok' ? tc.plan.approved : status === 'running' ? tc.plan.waits : status === 'lost' ? tc.unfinished : words ? tc.plan.back : tc.plan.none;
  return (
    <>
      <Line id={item.id} glyph="list" open={open} menu={() => [copyItem('plan', tc.menu.copy, item.md)]} body={item.md.trim() ? () => <div className="chat-plan"><Words id={item.id} md={item.md} /></div> : null}>
        <b>{tc.plan.name}</b>{title !== null && <>: {title}</>}
      </Line>
      <div className={`chat-said${status === 'ok' ? ' is-good' : ''}`}><Icon name={status === 'ok' ? 'check' : status === 'running' ? 'clock' : 'x'} size={13} stroke={1.8} />{said}{words && <Own at={`${item.id}|words`} own={{ of: words }}>{`: ${quoted(words)}`}</Own>}</div>
    </>
  );
}

/** The things to do, one list for the whole turn, as it is now. */
export function Todos({ item, open }: { item: Extract<ChatItem, { k: 'todos' }>; open: boolean }) {
  const [far, at] = todoWords(item.items);
  return (
    <Line id={item.id} glyph="outline" open={open} menu={() => [copyItem('todos', tc.menu.copy, item.items.map((i) => `${i.status === 'completed' ? '[x]' : '[ ]'} ${i.text}`).join('\n'))]} body={() => (
      <ul className="chat-todos">
        {item.items.map((i, n) => (
          <li key={n} className={`is-${i.status}`}><span className="chat-mark" aria-hidden="true">{i.status === 'completed' && <Icon name="check" size={10} stroke={2.4} />}</span><span data-part={`${item.id}|todo:${n}`}>{i.text}</span></li>
        ))}
      </ul>
    )}>
      <b>{far}</b>{at !== null && <> · {at}</>}
    </Line>
  );
}
