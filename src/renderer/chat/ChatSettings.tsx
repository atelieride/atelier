// Settings › Chat: what a new session shows first, and how wide its chat is.
import type { Settings } from '@shared/settings';
import { Segmented } from '../components/Segmented';
import { Row } from '../components/SettingRow';
import { opts } from '../components/Settings';
import { tchat as tc } from '../i18n/chat';
import { kbd } from '../kbd';

const set = (patch: Partial<Settings>) => void window.atelier.settings.set(patch);

export function ChatSettings({ s }: { s: Settings }) {
  const { news, width } = tc.settings;
  return (
    <>
      <Row label={news.label} hint={news.hint(kbd('⌘⌥J'))}><Segmented label={news.label} value={s.newSessionsIn} options={opts(news.in)} onChange={(v) => set({ newSessionsIn: v })} /></Row>
      <Row label={width.label} hint={width.hint}><Segmented label={width.label} value={s.chatWidth} options={opts(width.is)} onChange={(v) => set({ chatWidth: v })} /></Row>
    </>
  );
}
