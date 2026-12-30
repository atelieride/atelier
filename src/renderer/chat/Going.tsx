import { memo } from 'react';
import type { Pending } from '@shared/chat/pending';
import { commandOf } from '@shared/chat/text';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { Said } from './Bubble';
import { shortened } from './prompt';
import { Note } from './rows/Note';

/** A message on its way into the conversation: where it will be, as tall, and paler. A line for the shell is what it will be there. */
export const Going = memo(function Going({ message: { key, text, as, images } }: { message: Pending }) {
  const words = text ?? '', short = shortened(words);
  return (
    <article className="chat-turn is-going" data-turn={key}>
      {as === 'shell' ? <Note item={{ k: 'note', id: key, at: null, note: { t: 'shell', command: words, out: null } }} open={false} /> : (
        <div className="chat-me">
          {images.length > 0 && <div className="chat-pics">{images.map((i) => <span key={i.path} className="chat-pic">{i.thumb ? <img src={i.thumb} alt="" draggable={false} /> : <Icon name="image" size={16} />}</span>)}</div>}
          {words && <Said words={short === null ? words : `${short}…`} name={as === 'command' ? `/${commandOf(words)?.name}` : undefined}>{short !== null && <span className="chat-more">{tc.showAll}</span>}</Said>}
          <div className="chat-ops" />
        </div>
      )}
    </article>
  );
});
