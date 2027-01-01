import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import type { MenuItem } from '../../menu-model';
import { openBelow } from '../../menus';
import { densityMenu } from '../Eye';
import { density } from '../density';
import { askFind, closeFind, useFindBox } from './open';

/** The conversation's own menu: looking for words in it, and how much of Claude's work it shows. */
export const chatMenu = (id: string): MenuItem[] => [{ id: 'chat-find', label: tc.find.item, icon: 'search', hint: kbd('⌘F'), run: () => askFind(id) }, 'sep', ...densityMenu(density.get())];

/** The lens beside the eye: opens the find box, and closes it, and `toPage` gives the keyboard back. `id`: null while there is nothing to look in. */
export function Lens({ id, toPage }: { id: string | null; toPage: () => void }) {
  const open = useFindBox(id ?? '')?.open === true;
  return (
    <button type="button" className={`sb-btn icon chat-lens${open ? ' is-on' : ''}`} aria-expanded={open} aria-label={tc.find.label} data-tip={tc.find.label} data-kbd={kbd('⌘F')} disabled={id === null} onClick={() => { if (id === null) return; if (closeFind(id)) toPage(); else askFind(id); }}>
      <Icon name="search" size={14} stroke={1.7} />
    </button>
  );
}

/** In a bar with no room for the eye and the lens (chat.css): one button, with what both of them hold. */
export const Both = ({ id }: { id: string }) => (
  <button type="button" className="sb-btn icon chat-both" aria-haspopup="menu" aria-label={tc.find.both} data-tip={tc.find.both} onClick={(e) => openBelow(e.currentTarget, chatMenu(id))}>
    <Icon name="more" size={15} stroke={2} />
  </button>
);
