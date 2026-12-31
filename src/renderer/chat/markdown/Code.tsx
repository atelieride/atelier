import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { LanguageId } from '@shared/languages';
import { cancelHighlight, highlight } from '../../editor/highlighter';
import { tchat as tc } from '../../i18n/chat';
import { useSays } from '../clean';
import { CopyButton } from '../CopyButton';
import { useColors } from '../colors';
import { useWhere } from '../context';
import { pieces, type Piece } from '../diff';
import { useOpen } from '../opened';
import { Painter } from '../painter';
import { copyItem, menuOn } from '../rows/Line';
import { Ansi } from '../rows/Out';
import { changeLines, codeKind, promptOf, treeLines, type CodeKind } from './quiet-code';
import { useReading } from './reading';

/** Lines there before the rest is asked for: as many while it is being written, so that nothing folds by itself. */
const FIRST = 30;
/** Lines drawn as one piece: those out of sight cost nothing, those that are finished aren't drawn again. */
const PART = 200;

interface Painted { text: string; lines: Piece[][] }

/** The colors of a code. `grows`: it is being written, and they come for the lines that are finished, which keep them. */
function usePainted(text: string, language: LanguageId | null, grows: boolean, near: boolean): Piece[][] {
  const job = `chat-grows:${useId()}`;
  const [grown, setGrown] = useState<Painted | null>(null);
  const painter = useRef<Painter | null>(null);
  useEffect(() => {
    if (!grows || !language || !near) return;
    const p = painter.current = new Painter((t) => highlight(t, language, job), (t, spans) => setGrown({ text: t, lines: pieces(t, spans) }));
    return () => { painter.current = null; p.stop(); cancelHighlight(job); };
  }, [grows, language, near, job]);
  const end = grows ? text.lastIndexOf('\n') : -1;
  useEffect(() => { if (end > 0) painter.current?.want(text.slice(0, end)); }, [text, end, language, near]);
  const spans = useColors(text, grows ? null : language, near);
  const now = useMemo(() => spans && { text, lines: pieces(text, spans) }, [text, spans]);
  // Until the colors of all of it come, those of the lines that had them.
  const last = useRef<Painted | null>(null);
  useEffect(() => { if (now) last.current = now; }, [now]);
  return (now ?? [grown, last.current].find((p) => p && text.startsWith(p.text)))?.lines ?? [];
}

const Tree = ({ text }: { text: string }) => treeLines(text).map((l, n) => (
  <Fragment key={n}>{n > 0 && '\n'}<span className="chat-lead">{l.lead}</span>{l.folder ? <span className="is-folder">{l.name}</span> : l.name}{l.note && <span className="chat-lead">{l.note}</span>}</Fragment>
));

const SIGN = { '+': ['is-add', '+'], '-': ['is-del', '−'], ' ': ['', ''] } as const;
const Change = ({ text }: { text: string }) => changeLines(text).map((l, n) => (
  l.sign === '@' || l.sign === '#' ? <div key={n} className="chat-lead">{l.text}</div> : <div key={n} className={SIGN[l.sign][0]}><u aria-hidden="true">{SIGN[l.sign][1]}</u>{l.text || '\n'}</div>
));

/** What was typed stands out from what it printed. */
function Printed({ text }: { text: string }) {
  const parts: (string[] | [sign: string, command: string, typed: true])[] = [];
  for (const l of text.split('\n')) {
    const typed = promptOf(l), last = parts.at(-1);
    if (typed) parts.push([...typed, true]); else if (last && last[2] !== true) (last as string[]).push(l); else parts.push([l]);
  }
  return parts.map((p, n) => <div key={n}>{p[2] === true ? <><span className="chat-lead">{p[0]}</span><b className="chat-command">{p[1]}</b></> : <Ansi text={(p as string[]).join('\n')} />}</div>);
}

interface PartProps { as: CodeKind['as']; text: string; painted: Piece[][]; from: number; colored: number; caret: boolean }
/** Lines of a code, one piece. `colored`: how many of them have their colors, from the first; those are never others. */
const Part = memo(function Part({ as, text, painted, from, colored, caret }: PartProps) {
  const drawn = as === 'tree' ? <Tree text={text} /> : as === 'diff' ? <Change text={text} /> : as === 'output' ? <Printed text={text} />
    : colored === 0 ? text
      : text.split('\n').map((l, n) => <Fragment key={n}>{n > 0 && '\n'}{n < colored ? painted[from + n]!.map((p, i) => (p.color ? <span key={i} style={{ color: p.color }}>{p.text}</span> : p.text)) : l}</Fragment>);
  return <>{drawn}{caret && <i className="chat-caret" aria-hidden="true" />}</>;
}, (a, b) => a.as === b.as && a.text === b.text && a.colored === b.colored && a.caret === b.caret);

/** Whether the code is wider than its frame. */
function useWide(pre: RefObject<HTMLPreElement | null>): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = pre.current!, sizes = new ResizeObserver(() => setWide(el.scrollWidth > el.clientWidth + 1));
    sizes.observe(el);
    sizes.observe(el.firstElementChild!);
    return () => sizes.disconnect();
  }, [pre]);
  return wide;
}

/** `id`: its name, for what the person opened. `open`: more of it is to come. */
export const Code = memo(function Code({ id, lang, text, open }: { id: string; lang: string; text: string; open: boolean }) {
  const { hold } = useWhere(), { near, whole } = useReading();
  const kind = useMemo(() => codeKind(lang, text, open), [lang, text, open]);
  const lines = useMemo(() => text.split('\n'), [text]);
  const [all, setAll] = useOpen(`${id}:all`, whole), [wrap, setWrap] = useOpen(`${id}:wrap`, whole);
  const long = lines.length > FIRST, short = long && !all, shown = short ? lines.slice(0, FIRST) : lines;
  const painted = usePainted(short ? shown.join('\n') : text, kind.language, open && !short, near);
  const pre = useRef<HTMLPreElement>(null), wide = useWide(pre);
  useSays(pre, text);
  const part = (from: number, to: number) => (
    <Part as={kind.as} text={shown.slice(from, to).join('\n')} painted={painted} from={from} colored={Math.max(0, Math.min(painted.length, to) - from)} caret={open && !short && to >= shown.length} />
  );
  return (
    <div className="chat-code" dir="ltr" onContextMenu={menuOn(() => [copyItem('code', tc.words.copyCode, text)])}>
      <div className="chat-code-head">
        <span className="mono">{kind.name}</span>
        {(wide || wrap) && <button type="button" className="chat-code-btn" aria-pressed={wrap} data-tip={tc.words.wrapTip} onClick={() => { hold(); setWrap(!wrap); }}>{tc.words.wrap}</button>}
        <CopyButton text={() => text} label={tc.words.copyCode} />
      </div>
      <pre ref={pre} className={wrap ? 'is-wrap' : wide ? 'is-wide' : undefined} tabIndex={-1}>
        <code>
          {shown.length <= PART ? part(0, shown.length) : Array.from({ length: Math.ceil(shown.length / PART) }, (_, n) => {
            const from = n * PART, to = Math.min(from + PART, shown.length);
            return <div key={n} className="chat-code-part" style={{ '--lines': to - from } as CSSProperties}>{part(from, to)}</div>;
          })}
        </code>
      </pre>
      {long && <button type="button" className="chat-more" aria-expanded={all} onClick={() => { hold(); setAll(!all); }}>{all ? tc.showLess : tc.body.allLines(lines.length)}</button>}
    </div>
  );
});
