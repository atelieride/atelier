import { useRef, useState } from 'react';
import type { Density } from '@shared/chat/work';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import type { MenuItem } from '../menu-model';
import { Choices } from './Choices';
import { DENSITIES, density, useDensity } from './density';

/** The conversation's own menu: how much of Claude's work it shows. */
export const densityMenu = (now: Density): MenuItem[] => [{
  id: 'chat-density', label: tc.menu.show, icon: 'eye', run: () => {},
  submenu: DENSITIES.map((d) => ({ id: `chat-density-${d}`, label: tc.density[d][0]!, icon: d === now ? 'check' as const : undefined, radio: true as const, checked: d === now, run: () => density.set(d) }))
}];

/** The eye beside the switch: how much of Claude's work the chat shows. `onClosed`: its choices have gone. */
export function Eye({ onClosed }: { onClosed?: () => void }) {
  const now = useDensity(), button = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false);
  const name = `${tc.density.label}: ${tc.density[now][0]}`;
  return (
    <>
      <button ref={button} type="button" className={`sb-btn icon chat-eye${open ? ' is-on' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={name} data-tip={open ? undefined : name} onClick={() => setOpen(true)}>
        <Icon name="eye" size={14} stroke={1.7} />
      </button>
      {open && <Choices<Density> label={tc.density.label} opener={button.current!} value={now} options={DENSITIES.map((d) => ({ value: d, label: tc.density[d][0]!, detail: tc.density[d][1]! }))} onPick={(d) => density.set(d)} onClose={() => { setOpen(false); onClosed?.(); }} />}
    </>
  );
}
