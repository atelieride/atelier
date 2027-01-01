import { useRef, type ReactNode } from 'react';
import { duration, quoted, stepWords, type AgentItem, type StepWords } from '@shared/chat/step-words';
import type { ChatItem, Output, ToolWhat } from '@shared/chat/types';
import type { EditItem, ToolItem } from '@shared/chat/work';
import type { LanguageId } from '@shared/languages';
import type { TokenSpans } from '../../editor/tokens';
import { tchat as tc } from '../../i18n/chat';
import type { MenuItem } from '../../menu-model';
import { useColors } from '../colors';
import { ownOf, ownOfDecision, type OwnWords } from '../find/parts';
import { useWhere } from '../context';
import { pieces } from '../diff';
import { openFileAt } from '../files';
import { glyphOf } from '../glyphs';
import { Words } from '../markdown/Words';
import { useNear } from '../near';
import { straight } from '../straight';
import { useWhole } from '../whole';
import { decisionWords, errorLine, metaOf, testWords } from '../words';
import { Diffs } from './Diff';
import { Line, copyItem } from './Line';
import { Link, Links, linkMenu } from './Links';
import { Out } from './Out';
import { Own } from './Own';

type ThinkingItem = Extract<ChatItem, { k: 'thinking' }>;
export type StepItem = ToolItem | AgentItem | ThinkingItem;
type What<T extends ToolWhat['t']> = Extract<ToolWhat, { t: T }>;

/** How tests went, in color. */
export function Tests({ tests }: { tests: Parameters<typeof testWords>[0] }) {
  const [tone, words] = testWords(tests);
  return <span className={`chat-tests is-${tone}`}>{words}</span>;
}

/** A line's words: what the step was about stands out, code as code. `own`: which of them are the conversation's, of the row `of`. */
export function Said({ words: { lead, name, code, tail }, of, own = {} }: { words: Pick<StepWords, 'lead' | 'name' | 'code' | 'tail'>; of?: string; own?: OwnWords }) {
  return (
    <>
      <Own at={`${of}|lead`} own={own.lead}>{lead}</Own>
      {name !== null && <> <Own at={`${of}|name`} own={own.name} as={code ? 'code' : 'b'}>{name}</Own></>}
      {tail !== null && <> <Own at={`${of}|tail`} own={own.tail}>{tail}</Own></>}
    </>
  );
}

/** Code in its colors, once they are known. */
export const Painted = ({ text, spans }: { text: string; spans: TokenSpans | null }) => (spans ? pieces(text, spans).map((l, n) => <span key={n}>{l.map((p, i) => <span key={i} style={p.color ? { color: p.color } : undefined}>{straight(p.text)}</span>)}{'\n'}</span>) : straight(text));

/** What a tool was given, or its code: as it is, in the language's colors when it has one. */
function Given({ of, text, lang = null }: { of: string; text: string; lang?: LanguageId | null }) {
  const box = useRef<HTMLPreElement>(null);
  return <pre ref={box} className="chat-given mono" data-part={`${of}|given`}><Painted text={text} spans={useColors(text, lang, useNear(box))} /></pre>;
}

/** What it printed or answered; the rest of it on a click. `none`: said when there is nothing. */
function Result({ item, of, error, end, none }: { item: ToolItem; of: (w: ToolWhat) => Output | null; error?: string | null; end?: boolean; none?: string }) {
  const whole = useWhole<ToolItem>(item.id);
  const out = (whole.item && of(whole.item.what)) ?? of(item.what);
  if (out) return <Out out={out} of={item.id} error={error} end={end} state={whole.state} onAll={whole.ask} />;
  // What a step cut short had printed isn't known.
  return none === undefined || item.status === 'stopped' || item.status === 'lost' ? null : <div className="chat-rest">{item.status === 'running' ? tc.body.atWork : none}</div>;
}

const outOf = (w: ToolWhat): Output | null => ('out' in w ? w.out : null);
const Named = ({ name, children }: { name: string; children: ReactNode }) => <div className="chat-named"><span>{name}</span>{children}</div>;

function Agent({ item }: { item: AgentItem }) {
  return item.report === null ? null : <Words id={`${item.id}:report`} md={item.report} quiet />;
}

/** What opens under a step's line; null: the line says it all. */
function bodyOf(i: StepItem): (() => ReactNode) | null {
  if (i.k === 'thinking') return i.text.trim() ? () => <Words id={i.id} md={i.text} quiet /> : null;
  if (i.k === 'agent') return i.report === null ? null : () => <Agent item={i} />;
  const w = i.what;
  switch (w.t) {
    case 'run': return () => <><Given of={i.id} text={w.command} lang="shellscript" /><Result item={i} of={outOf} error={errorLine(i)} none={tc.body.silent} /></>;
    case 'code': return () => <><Given of={i.id} text={w.code} lang="javascript" /><Result item={i} of={outOf} none={tc.body.silent} /></>;
    case 'edit': return w.hunks.length > 0 ? () => <Diffs items={[i as EditItem]} /> : null;
    case 'web':
      if (w.query === null) return w.url !== null && (w.out || i.status !== 'ok') ? () => <><div className="chat-page"><Link url={w.url!} at={`${i.id}|url`}>{w.url}</Link></div><Result item={i} of={outOf} end={false} /></> : null;
      return w.links.length > 0 || w.out ? () => <><Links links={w.links} of={i.id} /><Result item={i} of={outOf} end={false} /></> : null;
    case 'mcp': case 'other':
      if (!w.input && !w.out) return null;
      return () => <>{w.input && <Named name={tc.body.asked}><Given of={i.id} text={w.input} /></Named>}{w.out && <Named name={tc.body.answer}><Result item={i} of={outOf} /></Named>}</>;
    case 'message': return () => <><Words id={i.id} md={w.text} quiet />{w.report !== null && <Named name={tc.body.answer}><Words id={`${i.id}:report`} md={w.report} quiet /></Named>}</>;
    case 'skill': return w.args ? () => <Given of={i.id} text={w.args} /> : null;
    case 'read': case 'search': case 'stop': return null;
  }
}

/** The step's own entries in its menu. */
function menuOf(i: StepItem, cwd: string): MenuItem[] {
  if (i.k === 'thinking') return i.text.trim() ? [copyItem('thinking', tc.menu.copy, i.text)] : [];
  if (i.k === 'agent') return i.report === null ? [] : [copyItem('report', tc.menu.copyAnswer, i.report)];
  const w = i.what, file = (path: string, line: number | null): MenuItem[] => [
    { id: 'chat-open-file', label: tc.body.openFile, icon: 'file', run: () => void openFileAt(path, cwd, line) }, copyItem('path', tc.menu.copyPath, path)
  ];
  const answer = (out: Output | null, label: string) => (out ? [copyItem('output', label, out.text)] : []);
  switch (w.t) {
    case 'run': return [copyItem('command', tc.menu.copyCommand, w.command), ...answer(w.out, tc.menu.copyOutput)];
    case 'read': return file(w.path, w.from);
    case 'edit': return file(w.path, w.hunks.find((h) => h.newStart > 0)?.newStart ?? null);
    case 'web': return w.url === null ? answer(w.out, tc.menu.copyAnswer) : [...linkMenu(w.url)(), ...answer(w.out, tc.menu.copyAnswer)];
    case 'code': return [copyItem('code', tc.menu.copy, w.code), ...answer(w.out, tc.menu.copyOutput)];
    case 'mcp': case 'other': return answer(w.out, tc.menu.copyAnswer);
    case 'message': return [copyItem('message', tc.menu.copyMessage, w.text)];
    case 'search': return w.words ? [copyItem('words', tc.menu.copy, w.words)] : [];
    case 'skill': case 'stop': return [];
  }
}

const isRun = (i: StepItem): i is ToolItem & { what: What<'run'> } => i.k === 'tool' && i.what.t === 'run';

/** One of Claude's steps, with its line. `line`: the line's own name, when it isn't the step's. */
export function Step({ item, open = false, line = item.id }: { item: StepItem; open?: boolean; line?: string }) {
  const { cwd } = useWhere();
  const w = stepWords(item), body = bodyOf(item), status = item.k === 'thinking' ? 'ok' : item.status;
  const read = item.k === 'tool' && item.what.t === 'read' ? item.what : null;
  const tests = isRun(item) ? item.what.tests : null, took = metaOf(item);
  return (
    <Line id={line} glyph={glyphOf(item)} tone={status === 'error' ? 'bad' : 'plain'} tip={w.tip} open={open} body={body}
      act={read && (() => void openFileAt(read.path, cwd, read.from))} menu={() => menuOf(item, cwd)}
      first={item.k === 'tool' ? errorLine(item) : item.k === 'agent' ? item.why : null} of={item.id}
      meta={(took || tests) && <>{took && <span>{took}</span>}{tests && <Tests tests={tests} />}</>}>
      <Said words={w} of={item.id} own={item.k === 'thinking' ? undefined : ownOf(item)} />
    </Line>
  );
}

/** Who let a step go on, before its line; or who stopped it, in its place. */
export function Decided({ item, open = false }: { item: ToolItem | AgentItem; open?: boolean }) {
  const d = decisionWords(item), { cwd } = useWhere();
  if (!d) return null;
  const w = item.k === 'tool' ? item.what : null;
  // What was refused, when its line doesn't hold all of it.
  const more = d.yes || w === null ? null
    : w.t === 'edit' && w.hunks.length > 0 ? () => <Diffs items={[item as EditItem]} />
      : w.t === 'run' && w.command !== d.name ? () => <Given of={item.id} text={w.command} lang="shellscript" /> : null;
  return (
    <Line id={`said:${item.id}`} glyph={d.yes ? 'check' : d.by === 'you' ? 'x' : 'lock'} tone={d.yes || d.by === 'you' ? 'plain' : 'bad'} wraps
      open={open} body={more} menu={() => (d.yes ? [] : menuOf(item, cwd))}>
      {d.lead} <Own at={`${item.id}|said`} own={ownOfDecision(item, d.name)} as={d.code ? 'code' : 'b'}>{d.name}</Own>{d.tail !== null && <> {d.tail}</>}
      {d.words !== null && <Own at={`${item.id}|why`} own={{ of: d.words }}>{`: ${d.by === 'you' ? quoted(d.words) : d.words}`}</Own>}
    </Line>
  );
}

/** The edits of one file, one after the other. */
export function FileEdits({ id, items, open }: { id: string; items: readonly EditItem[]; open: boolean }) {
  const { cwd } = useWhere();
  const now = items.find((i) => i.status === 'running') ?? items[0]!, w = stepWords(now), path = now.what.path;
  const sum = (of: 'added' | 'removed') => items.reduce<number | null>((n, i) => (n === null || i.what[of] === null ? null : n + i.what[of]!), 0);
  const [added, removed] = [sum('added'), sum('removed')], stopped = items.find((i) => i.status === 'stopped' || i.status === 'lost');
  return (
    <Line id={id} glyph={glyphOf(now)} tip={path} open={open} menu={() => menuOf(now, cwd)} meta={stopped ? metaOf(stopped) : null}
      body={items.some((i) => i.what.hunks.length > 0) ? () => <Diffs items={items} /> : null}>
      <Said words={w} of={items[0]!.id} own={ownOf(now)} /> <Lines added={added} removed={removed} />{items.length > 1 && <span className="chat-times"> ({tc.edits(items.length)})</span>}
    </Line>
  );
}

/** How many lines came and went. */
export function Lines({ added, removed }: { added: number | null; removed: number | null }) {
  if (!added && !removed) return null;
  return <span className="chat-pm mono">{!!added && <span className="chat-add">+{added.toLocaleString('en-US')}</span>}{!!added && !!removed && ' '}{!!removed && <span className="chat-del">−{removed.toLocaleString('en-US')}</span>}</span>;
}

/** A time worth telling. */
export const timeOf = (ms: number | null): string | null => (ms !== null && ms >= 1000 ? duration(ms) : null);
