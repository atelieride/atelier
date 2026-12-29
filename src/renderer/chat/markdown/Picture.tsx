import { useMemo, useState } from 'react';
import { fileName } from '@shared/chat/step-words';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { classifyHref } from '../../markdown/links';
import { useLocalImage } from '../../markdown/local-image';
import { useWhere } from '../context';
import { openFileAt } from '../files';
import { hostOf } from '../rows/Links';
import { useFound } from './found';
import { useReading } from './reading';

/**
 * A picture in the text. The project's is shown, and opens large; one from elsewhere is never asked for by itself: it says
 * where it is, with a button for the browser. `linked`: it is inside a link, which has the click.
 */
export function Picture({ src, alt, linked }: { src: string; alt: string; linked: boolean }) {
  const { cwd, look } = useWhere(), { near } = useReading();
  const here = /^data:image\//i.test(src), to = useMemo(() => (here ? null : classifyHref(src)), [here, src]);
  const path = to?.kind === 'file' ? to.path : null, page = to?.kind === 'url' ? to.url : null;
  const found = useFound(path, cwd, near), local = useLocalImage(found?.path ?? null);
  const [bad, setBad] = useState<string | null>(null);
  const shown = here ? src : found && local.kind === 'ok' ? local.src : null;
  const label = alt.trim() || (path !== null ? fileName(path) : page !== null ? hostOf(page) : tc.picture(null));
  if (shown !== null && shown !== bad) {
    const img = <img src={shown} alt={linked ? label : ''} draggable={false} onError={() => setBad(shown)} />;
    return linked ? img : <button type="button" className="chat-shot" aria-label={label} onClick={() => look({ src: shown, label })}>{img}</button>;
  }
  return (
    <span className="chat-pic-off" data-tip={page ?? path ?? undefined}>
      <Icon name="image" size={15} /><span>{label}</span>
      {page !== null && alt.trim() && <span className="mono">{hostOf(page)}</span>}
      {!linked && page !== null && <button type="button" className="chat-btn" onClick={() => void window.atelier.openUrl(page).catch(() => {})}>{tc.words.inBrowser}</button>}
      {!linked && path !== null && <button type="button" className="chat-btn" onClick={() => void openFileAt(path, cwd)}>{tc.body.openFile}</button>}
    </span>
  );
}
