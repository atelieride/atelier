// Settings › Chat: whether there is one; then what a new session shows first, and how wide its chat is.
import type { Settings } from '@shared/settings';
import { Segmented } from '../components/Segmented';
import { Row } from '../components/SettingRow';
import { Toggle, opts } from '../components/Settings';
import { tchat as tc } from '../i18n/chat';
import { kbd } from '../kbd';

const set = (patch: Partial<Settings>) => void window.atelier.settings.set(patch);

export function ChatSettings({ s }: { s: Settings }) {
  const { on, news, mentioned, width } = tc.settings;
  return (
    <>
      <Row label={on.label} hint={on.hint}><Toggle label={on.label} value={s.chatView} onChange={(v) => set({ chatView: v })} /></Row>
      {s.chatView && (
        <>
          <Row label={news.label} hint={news.hint(kbd('⌘⌥J'))}><Segmented label={news.label} value={s.newSessionsIn} options={opts(news.in)} onChange={(v) => set({ newSessionsIn: v })} /></Row>
          <Row label={mentioned.label} hint={mentioned.hint}><Toggle label={mentioned.label} value={s.chatMentioned} onChange={(v) => set({ chatMentioned: v })} /></Row>
          <Row label={width.label} hint={width.hint}><Segmented label={width.label} value={s.chatWidth} options={opts(width.is)} onChange={(v) => set({ chatWidth: v })} /></Row>
        </>
      )}
    </>
  );
}
