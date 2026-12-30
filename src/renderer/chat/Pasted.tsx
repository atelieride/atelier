import { useState } from 'react';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { Float } from './Float';
import { linesIn, type Paste } from './pastes';

/** This much of it is shown: enough to know it, and drawn at once. */
const LINES = 2000, CHARS = 200_000;
/** The lines its tip has. */
const FEW = 4;

const Named = ({ paste: { n, text } }: { paste: Paste }) => <><Icon name="file" size={12} stroke={1.7} /><span>{tc.field.paste(n)}</span><i>{tc.field.pasted(linesIn(text), text.length)}</i></>;

/** What stands for a long text that was pasted, where nothing can be pressed: what it is. */
export const PastedName = ({ paste }: { paste: Paste }) => <span className="chat-chip is-name"><Named paste={paste} /></span>;

/** The same, whole at a click; and out of the message it is in, as long as that is being written. */
export function Pasted({ paste, onOut }: { paste: Paste; onOut?: () => void }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const { n, text } = paste, name = tc.field.paste(n), shown = opener ? text.split('\n', LINES).join('\n').slice(0, CHARS) : '';
  return (
    <span className="chat-chip">
      <button type="button" aria-haspopup="dialog" aria-expanded={opener !== null} data-tip={opener ? undefined : [name, ...text.trim().split('\n', FEW).map((l) => l.slice(0, 80))].join('\n')} onClick={(e) => setOpener(e.currentTarget)}><Named paste={paste} /></button>
      {onOut && <button type="button" className="chat-chip-x" aria-label={tc.field.out} data-tip={tc.field.out} onClick={onOut}><Icon name="x" size={10} stroke={2} /></button>}
      {opener && (
        <Float label={name} opener={opener} width={620} onClose={() => setOpener(null)}>
          <pre className="chat-pasted mono">{shown}</pre>
          {shown.length < text.length && <div className="chat-rest">{tc.field.rest(text.length - shown.length)}</div>}
        </Float>
      )}
    </span>
  );
}
