import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { Float } from '../Float';
import { linesIn, type Paste } from '../pastes';

/** This much of it is shown: enough to know it, and drawn at once. */
const LINES = 2000, CHARS = 200_000;
/** The lines its tip has. */
const FEW = 4;

/** A long paste of the message being written: what it is, whole at a click, and out of it. */
export function Pasted({ paste: { n, text }, onOut }: { paste: Paste; onOut: () => void }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const name = tc.field.paste(n), lines = linesIn(text), shown = text.split('\n', LINES).join('\n').slice(0, CHARS);
  return (
    <span className="chat-chip">
      <button type="button" aria-haspopup="dialog" aria-expanded={opener !== null} data-tip={opener ? undefined : [name, ...text.trim().split('\n', FEW).map((l) => l.slice(0, 80))].join('\n')} onClick={(e) => setOpener(e.currentTarget)}>
        <Icon name="file" size={12} stroke={1.7} />{name}<i>{tc.field.pasted(lines, text.length)}</i>
      </button>
      <button type="button" className="chat-chip-x" aria-label={tc.field.pasteOut} data-tip={tc.field.pasteOut} onClick={onOut}><Icon name="x" size={10} stroke={2} /></button>
      {opener && (
        <Float label={name} opener={opener} width={620} onClose={() => setOpener(null)}>
          <pre className="chat-pasted mono">{shown}</pre>
          {shown.length < text.length && <div className="chat-rest">{tc.field.rest(text.length - shown.length)}</div>}
        </Float>
      )}
    </span>
  );
}
