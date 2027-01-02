// What a session's chat mentions, over a window of its own.
import { tchat as tc } from '../../i18n/chat';
import { Float } from '../Float';
import { MentionedList } from './MentionedList';

export function MentionedPopover({ terminalId, opener, onClose }: { terminalId: string; opener: HTMLElement; onClose: () => void }) {
  return (
    <Float label={tc.mentioned.here} opener={opener} width={360} onClose={onClose}>
      {/* A right click in it is its own: one around it closes it. */}
      <div className="mn-pop" onContextMenu={(e) => e.stopPropagation()}><div className="mn-pop-head">{tc.mentioned.here}</div><MentionedList terminalId={terminalId} focused onGone={onClose} /></div>
    </Float>
  );
}
