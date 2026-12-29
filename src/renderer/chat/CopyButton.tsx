import { useEffect, useState } from 'react';
import { copyText } from '../clipboard';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';

/** Copies, and says so for a moment. `label`: what it copies, for who doesn't see where it stands. `bare`: only its icon, which says it in its tip. */
export function CopyButton({ text, label = tc.menu.copy, bare = false }: { text: () => string; label?: string; bare?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(id);
  }, [done]);
  return (
    <button type="button" className={`chat-copy${done ? ' is-done' : ''}`} aria-label={label} data-tip={bare ? done ? tc.copied : label : undefined} onClick={() => void copyText(text()).then(() => setDone(true), () => {})}>
      <Icon name={done ? 'check' : 'copy'} size={12} stroke={1.8} />{!bare && (done ? tc.copied : tc.menu.copy)}
    </button>
  );
}
