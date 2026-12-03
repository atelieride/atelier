import { Suspense, lazy, type CSSProperties } from 'react';
import { useApp } from '../store';

// The view and its blob load when the voice first goes live: none of it is in the first bundle.
const VoiceHost = lazy(() => import('./VoiceHost').then((m) => ({ default: m.VoiceHost })));

/** Voice mode over a session's terminal area, mounted beside its Ask: nothing unless the voice is live on that terminal. */
export function VoiceMount({ terminalId, place }: { terminalId: string; place?: CSSProperties }) {
  const live = useApp((s) => s.voice?.terminalId === terminalId);
  return live ? <Suspense fallback={null}><VoiceHost terminalId={terminalId} place={place} /></Suspense> : null;
}
