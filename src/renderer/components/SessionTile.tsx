import { memo } from 'react';
import type { SessionState } from '@shared/session';
import type { TerminalInfo } from '@shared/protocol';
import { useApp } from '../store';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

/**
 * A session's tile when avatars are off: the Sessions view's glyph
 * in the box a plain terminal's tab already has, as the other tabs show their view's icon. Violet; amber while the
 * session waits for you, rose on an error; small ones keep a finished session's done dot, a sleeping one's a moon, as
 * small avatars do.
 */
export const SessionTile = memo(function SessionTile({ state, size, asleep = false }: { state?: SessionState | null; size: number; asleep?: boolean }) {
  return (
    <span className={`session-tile${state ? ` st-${state}` : ''}${asleep ? ' is-asleep' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon name="sessions" size={Math.round(size * 0.65)} stroke={2} />
      {state === 'done' && size < 18 && !asleep && <span className="av-done-dot" />}
      {asleep && <span className="av-moon"><Icon name="moon" size={size < 18 ? 8 : 9} stroke={2.2} /></span>}
    </span>
  );
});

/** Where a session's avatar sits beside its name (tabs, pane headers, the session bar): the avatar, or its tile when off. */
export function SessionGlyph({ term, state, size }: { term: Pick<TerminalInfo, 'title' | 'color' | 'asleep'>; state?: SessionState | null; size: number }) {
  const avatars = useApp((s) => s.settings.sessionAvatars);
  return avatars ? <Avatar title={term.title} color={term.color} state={state} size={size} asleep={!!term.asleep} /> : <SessionTile state={state} size={size} asleep={!!term.asleep} />;
}
