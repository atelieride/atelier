import { memo, useMemo } from 'react';
import type { Hunk } from '@shared/chat/types';
import type { LanguageId } from '@shared/languages';
import { diffLines, type Piece } from './diff';
import { usePainted } from './markdown/Code';
import { DiffLines, Pieces } from './rows/Diff';
import { straight } from './straight';
import { changeSoFar, endOf, tailOf, type Written } from './written';

/** As many as there is room for. */
const LINES = 6, CHANGED = 7;
/** What comes after this much of a text goes without colors: working them out would take longer than writing it. */
const COLORED = 65_536;

const useColored = (text: string, lang: LanguageId | null, open: boolean): Piece[][] => usePainted(text, text.length > COLORED ? null : lang, open, true);

function Text({ text, lang, open }: { text: string; lang: LanguageId | null; open: boolean }) {
  const { lines, from } = tailOf(text, LINES), painted = useColored(text, lang, open);
  return (
    <div className="chat-live-text">
      {lines.map((l, i) => {
        const end = endOf(l), pieces = end === l ? painted[from + i - 1] : undefined;
        return <div key={from + i}>{pieces ? <Pieces of={pieces} /> : straight(end)}{open && i === lines.length - 1 && <i className="chat-caret" aria-hidden="true" />}{'\n'}</div>;
      })}
    </div>
  );
}

/** `hunks`: what it came to. */
function Change({ old, now, lang, open, hunks }: { old: string; now: string | null; lang: LanguageId | null; open: boolean; hunks: readonly Hunk[] | null }) {
  const was = useColored(old, lang, open && now === null), is = useColored(now ?? '', lang, open);
  const lines = useMemo(() => (hunks ? diffLines(hunks) : changeSoFar(old, now)).slice(-CHANGED), [old, now, hunks]);
  /** Each line's colors, by its words: where it goes isn't settled until the change is whole. */
  const colors = useMemo(() => {
    const all = new Map<string, Piece[]>();
    for (const [text, painted] of [[old, was], [now ?? '', is]] as const) { const words = text.split('\n'); painted.forEach((p, n) => { all.set(words[n]!, p); }); }
    return all;
  }, [old, now, was, is]);
  return (
    <div className="chat-live-text is-change">
      <DiffLines lines={lines} painted={lines.map((l) => (l && colors.get(l.text)) ?? [{ text: l?.text ?? '' }])} caret={open} />
    </div>
  );
}

/** What Claude writes, in its last lines as they come. Whole, it stays where it was. `hunks`: what a change came to, then. */
export const Writing = memo(function Writing({ text, open, hunks }: { text: Written; open: boolean; hunks: readonly Hunk[] | null }) {
  return text.t === 'text' ? <Text text={text.text} lang={text.lang} open={open} /> : <Change old={text.old} now={text.now} lang={text.lang} open={open} hunks={hunks} />;
});
