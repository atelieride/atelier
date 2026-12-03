// What a window does for voice mode, once: keep the store's view in step with main's. Only where voice mode is offered
// (a Mac; the live demo's page isn't). A window opened in the middle of a conversation asks for the view it missed.
import type { VoiceView } from '@shared/api';
import { useApp } from '../store';

export function installVoice(): () => void {
  if (!window.atelier.voice.offered) return () => {};
  // Whether this Mac can run it at all (it can't change while the app runs): the menu, palette and button wait on it.
  // The speech model is left out: the helper isn't started for it, and a helper that hangs can't hide Talk.
  void window.atelier.voice.status({ model: false }).then((s) => useApp.getState().setVoiceAble(s.supported)).catch(() => {});
  void window.atelier.voice.view().then((v) => {
    // A change that already arrived is newer than this answer.
    if (useApp.getState().voice === null) useApp.getState().setVoice(v);
  }).catch(() => {});
  return window.atelier.on.voice((v: VoiceView) => {
    const st = useApp.getState();
    st.setVoice(v);
    // Why voice mode ended on its own, or what it needed: shown once.
    if (v.error) st.showToast(v.error);
  });
}
