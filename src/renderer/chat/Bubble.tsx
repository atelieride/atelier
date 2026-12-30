import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatImage, ChatPrompt } from '@shared/chat/types';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { clockTime } from '../work-view';
import { CopyButton } from './CopyButton';
import { useWhere } from './context';
import { useNear } from './near';
import { useOpen } from './opened';
import { oneLine, promptWords, shortened } from './prompt';
import { copyItem, menuOn } from './rows/Line';

/** A picture of a prompt, small, its place kept while it is read; a click shows it as large as it is. */
function Picture({ image, label }: { image: ChatImage; label: string }) {
  const { terminalId, key, look } = useWhere();
  const box = useRef<HTMLButtonElement>(null), near = useNear(box);
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!near || src !== undefined || key === null) return;
    let here = true;
    const came = (s: string | null) => { if (here) setSrc(s); };
    window.atelier.chat.image(terminalId, key, image.id).then(came, () => came(null));
    return () => { here = false; };
  }, [near, src, key, terminalId, image.id]);
  if (src === null) return <span className="chat-pic is-gone" data-tip={tc.noPicture}><Icon name="imageOff" size={16} /><span>{label}</span></span>;
  return (
    <button ref={box} type="button" className="chat-pic" aria-label={label} disabled={!src} onClick={() => src && look({ src, label })}>
      {src ? <img src={src} alt="" draggable={false} /> : <Icon name="image" size={16} />}
    </button>
  );
}

/** Its words, a command's `name` as one. */
export const Said = ({ words, name, children }: { words: string; name?: string; children?: ReactNode }) => (
  <div className="chat-bub" dir="auto">{name && words.startsWith(name) ? <><code>{name}</code>{words.slice(name.length)}</> : words}{children}</div>
);

const when = (at: number) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** What the person wrote: a bubble at the right, its pictures over it, Copy and the time under. `id`: its turn's. */
export const Bubble = memo(function Bubble({ id, prompt, at }: { id: string; prompt: ChatPrompt; at: number | null }) {
  const { hold } = useWhere();
  const words = promptWords(prompt), short = shortened(words), name = prompt.command?.name;
  const [all, setAll] = useOpen(`prompt:${id}`, false);
  const shown = short !== null && !all ? `${short}…` : words;
  return (
    <div className="chat-me" data-row={`prompt:${id}`} onContextMenu={menuOn(() => (prompt.text ? [copyItem('prompt', tc.menu.copyMessage, prompt.text)] : []))}>
      {prompt.images.length > 0 && <div className="chat-pics">{prompt.images.map((i) => <Picture key={i.id} image={i} label={tc.picture(i.n)} />)}</div>}
      {words && (
        <Said words={shown} name={name}>
          {short !== null && <button type="button" className="chat-more" aria-expanded={all} onClick={() => { hold(); setAll(!all); }}>{all ? tc.showLess : tc.showAll}</button>}
        </Said>
      )}
      <div className="chat-ops">
        {prompt.text && <CopyButton text={() => prompt.text} label={tc.menu.copyMessage} />}
        {at !== null && <time dateTime={new Date(at).toISOString()} data-tip={when(at)}>{clockTime(at)}</time>}
      </div>
    </div>
  );
});

/**
 * The prompt over its answer once it has left the page: a line that stays at the top, and brings back to it. The keyboard
 * goes to the prompt itself.
 */
export function Pin({ prompt }: { prompt: ChatPrompt }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className="chat-pin">
      <div><button type="button" dir="auto" tabIndex={-1} data-tip={tc.toMessage} onClick={() => box.current?.closest('.chat-turn')?.scrollIntoView({ block: 'start' })}>{oneLine(prompt)}</button></div>
    </div>
  );
}
