import type { Picture } from '@shared/chat/pending';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';

/** As small as it is told among words. */
export const Thumb = ({ of: { thumb } }: { of: Picture }) => (thumb ? <img src={thumb} alt="" draggable={false} /> : <Icon name="image" size={13} stroke={1.7} />);

/** A picture of the message being written: its look and its name, large at a click, and out of it. */
export function Pictured({ picture, onLook, onOut }: { picture: Picture; onLook: () => void; onOut: () => void }) {
  return (
    <span className="chat-chip is-picture">
      <button type="button" data-tip={`${picture.name}\n${tc.field.look}`} onClick={onLook}><Thumb of={picture} /><span>{picture.name}</span></button>
      <button type="button" className="chat-chip-x" aria-label={tc.field.out} data-tip={tc.field.out} onClick={onOut}><Icon name="x" size={10} stroke={2} /></button>
    </span>
  );
}
