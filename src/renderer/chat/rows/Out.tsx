import { memo, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { ansiLines, type Span } from '@shared/chat/ansi';
import type { Output } from '@shared/chat/types';
import { tchat as tc } from '../../i18n/chat';
import { colorOf } from '../palette';
import { straight } from '../straight';

/** Lines drawn as one piece: those out of sight cost nothing. */
const PIECE = 200;

const styleOf = ({ fg, bg, bold, dim, italic, under, strike, inverse }: Span): CSSProperties => ({
  color: inverse ? (bg ? colorOf(bg) : 'var(--term-bg)') : fg && colorOf(fg),
  background: inverse ? (fg ? colorOf(fg) : 'var(--term-fg)') : bg && colorOf(bg),
  fontWeight: bold ? 700 : undefined, opacity: dim ? .62 : undefined, fontStyle: italic ? 'italic' : undefined,
  textDecoration: [under && 'underline', strike && 'line-through'].filter(Boolean).join(' ') || undefined
});
const isPlain = (s: Span) => Object.keys(s).length === 1;

/** A line of a command's output, with the terminal's colors. */
const Drawn = memo(function Drawn({ lines }: { lines: Span[][] }) {
  const parts: (string | Span)[] = [];
  lines.forEach((line, n) => {
    for (const s of [...(n > 0 ? [{ text: '\n' }] : []), ...line]) {
      if (isPlain(s) && typeof parts.at(-1) === 'string') parts[parts.length - 1] += s.text;
      else parts.push(isPlain(s) ? s.text : s);
    }
  });
  return <>{parts.map((p, i) => (typeof p === 'string' ? straight(p) : <span key={i} style={styleOf(p)}>{straight(p.text)}</span>))}</>;
});

/** Text with the terminal's colors. `error`: the line to look at first. */
export function Ansi({ text, error }: { text: string; error?: string | null }) {
  const lines = useMemo(() => ansiLines(text), [text]);
  const at = useMemo(() => (error ? lines.findIndex((l) => l.map((s) => s.text).join('').trim() === error) : -1), [lines, error]);
  if (at >= 0) {
    return <>{at > 0 && <div><Drawn lines={lines.slice(0, at)} /></div>}<div className="chat-out-bad"><Drawn lines={lines.slice(at, at + 1)} /></div>{at + 1 < lines.length && <div><Drawn lines={lines.slice(at + 1)} /></div>}</>;
  }
  if (lines.length <= PIECE) return <Drawn lines={lines} />;
  return <>{Array.from({ length: Math.ceil(lines.length / PIECE) }, (_, i) => <div key={i} className="chat-out-piece" style={{ '--lines': Math.min(PIECE, lines.length - i * PIECE) } as CSSProperties}><Drawn lines={lines.slice(i * PIECE, (i + 1) * PIECE)} /></div>)}</>;
}

/**
 * What a command or a tool printed: as much of it as came with the row, the rest on a click. `end`: what is there is its
 * end (a command's), not its beginning (a page's). `of`: the row it is in.
 */
export function Out({ out, of, error = null, end = true, state, onAll }: { out: Output; of: string; error?: string | null; end?: boolean; state: 'part' | 'asked' | 'whole' | 'gone'; onAll: () => void }) {
  const box = useRef<HTMLPreElement>(null);
  // All of it at once doesn't fit: it opens where the row left off, at the line that went wrong or at its end.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || el.scrollHeight <= el.clientHeight) return;
    const bad = el.querySelector<HTMLElement>('.chat-out-bad');
    el.scrollTop = bad ? bad.offsetTop - el.clientHeight / 3 : end ? el.scrollHeight : 0;
  }, [out, end]);
  const more = out.cut && (state === 'gone'
    ? <div className="chat-rest">{tc.body.gone}</div>
    : state !== 'whole' && <button type="button" className="chat-more" aria-busy={state === 'asked'} onClick={onAll}>{tc.body.allLines(out.lines)}</button>);
  return (
    <div className="chat-out">
      {end && more}
      <pre ref={box} className="mono" data-part={`${of}|out`} tabIndex={-1}><Ansi text={out.text} error={error} /></pre>
      {!end && more}
    </div>
  );
}
