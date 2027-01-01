import type { TerminalInfo } from '@shared/protocol';
import { Icon, type IconName } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { kbd } from '../kbd';
import { radioNext } from '../radio';
import { useApp } from '../store';
import { focusTerminal } from '../terminal/focus';
import type { Face } from './faces';
import { Eye } from './Eye';
import { Both, Lens } from './find/Lens';
import { chatFront } from './slice';
import './chat.css';

const FACES: readonly { face: Face; label: string; icon: IconName; tip: string }[] = [
  { face: 'chat', label: tc.chat, icon: 'comment', tip: tc.chatTip },
  { face: 'terminal', label: tc.terminal, icon: 'terminal', tip: tc.terminalTip }
];

/**
 * The session bar's Chat | Terminal: the same session's two faces. One Tab stop, the arrows switch. In a narrow bar the
 * words give way to icons (chat.css); it is shown only while the chat is on. With the chat in front, how much it shows.
 */
export function ChatSwitch({ term }: { term: TerminalInfo }) {
  const face: Face = useApp((s) => (chatFront(s, term.id) ? 'chat' : 'terminal'));
  const show = (f: Face) => useApp.getState().setFace(term.id, f);
  return (
    <>
      {/* Before the switch, which stays where it is when the face changes. */}
      {face === 'chat' && <><Eye /><Lens id={term.id} toPage={() => focusTerminal(term.id)} /><Both id={term.id} /></>}
      <div className={`chat-switch${term.asleep ? ' is-asleep' : ''}`} role="radiogroup" aria-label={tc.faces} onKeyDown={(e) => {
        const next = radioNext(FACES.map((f) => f.face), face, e.key);
        if (next === null) return;
        e.preventDefault();
        if (next === face) return;
        show(next);
        // The face that comes in front takes the keyboard; whoever moves by arrows stays on the switch.
        const side = e.currentTarget.querySelector<HTMLElement>(`[data-face="${next}"]`);
        requestAnimationFrame(() => side?.focus());
      }}>
        {FACES.map((f) => (
          <button key={f.face} type="button" role="radio" aria-checked={f.face === face} aria-label={f.label} tabIndex={f.face === face ? 0 : -1} data-face={f.face} data-tip={f.tip} data-kbd={kbd('⌘⌥J')} onClick={() => show(f.face)}>
            <Icon name={f.icon} size={13} stroke={1.8} /><span>{f.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}
