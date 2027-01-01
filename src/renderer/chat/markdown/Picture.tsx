import { useMemo, useState } from 'react';
import { fileName } from '@shared/chat/step-words';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { classifyHref } from '../../markdown/links';
import { useLocalImage } from '../../markdown/local-image';
import { addressTip } from '../address';
import { useWhere } from '../context';
import { openFileAt } from '../files';
import { hostOf } from '../rows/Links';
import { useFound } from './found';
import { fromUrl } from './named';
import { useReading } from './reading';

/**
 * A picture in the text. The project's is shown, and opens large; one from elsewhere is never asked for by itself: it says
 * where it is, with a button for the browser. One written in the text itself isn't drawn: a few lines of it can hold the
 * whole window, every time the conversation opens. `linked`: it is inside a link, which has the click.
 */
export function Picture({ src, alt, linked }: { src: string; alt: string; linked: boolean }) {
  const { cwd, look } = useWhere(), { near, whole } = useReading();
  const to = useMemo(() => classifyHref(fromUrl(src)), [src]);
  const path = to.kind === 'file' ? to.path : null, page = to.kind === 'url' ? to.url : null;
  const found = useFound(path, cwd, near), local = useLocalImage(found?.path ?? null);
  const [bad, setBad] = useState<string | null>(null);
  const shown = found && local.kind === 'ok' ? local.src : null;
  const label = alt.trim() || (path !== null ? fileName(path) : page !== null ? hostOf(page) : tc.picture(null));
  if (shown !== null && shown !== bad) {
    const img = <img src={shown} alt={linked ? label : ''} draggable={false} onError={() => setBad(shown)} />;
    // What it is said to be is in no other place.
    const said = whole && alt.trim() ? <small className="chat-shot-alt" aria-hidden="true">{alt.trim()}</small> : null;
    return <>{linked ? img : <button type="button" className="chat-shot" aria-label={label} onClick={() => look({ src: shown, label })}>{img}</button>}{said}</>;
  }
  return (
    <span className="chat-pic-off" data-tip={page !== null ? addressTip(page) : path ?? (/^\s*data:/i.test(src) ? tc.words.written : undefined)}>
      <Icon name="image" size={15} /><span>{label}</span>
      {page !== null && alt.trim() && <span className="mono">{hostOf(page)}</span>}
      {!linked && page !== null && <button type="button" className="chat-btn" onClick={() => void window.atelier.openUrl(page).catch(() => {})}>{tc.words.inBrowser}</button>}
      {!linked && path !== null && <button type="button" className="chat-btn" onClick={() => void openFileAt(path, cwd)}>{tc.body.openFile}</button>}
    </span>
  );
}
