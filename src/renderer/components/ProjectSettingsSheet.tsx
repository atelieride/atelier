import { useEffect, useRef, useState } from 'react';
import { accountById, hasAccounts } from '@shared/claude-accounts';
import { cleanSetUp, SET_UP_MAX, type OwnWorktree } from '@shared/own-worktree';
import type { ProjectSettings } from '@shared/project-settings';
import type { ClaudeModel } from '@shared/settings';
import { THEMES, themeOf, type ThemeId } from '@shared/themes';
import { useAppAccounts } from '../accounts';
import { SheetFrame } from '../git/SheetFrame';
import { t } from '../i18n/en';
import { tp } from '../i18n/project';
import { ownOf, ownWorktreeOf, setOwn, setUpHere } from '../project-own';
import { useApp } from '../store';
import { Icon } from './Icon';
import { MenuSelect, Row } from './SettingRow';
import '../project-settings.css';

// Project Settings…: what this window's project has of its own. Every entry starts as the app's, and says what that is;
// a choice applies at once.

const close = () => useApp.getState().setProjectSettingsOpen(false);

/** One entry: the app's setting first, then the choices. */
function Entry<K extends keyof ProjectSettings>({ entry, label, hint, app, options }: { entry: K; label: string; hint: string; app: string; options: { value: string; label: string }[] }) {
  const own = useApp((s) => ownOf(s)[entry]);
  return (
    <Row label={label} hint={hint}>
      <MenuSelect label={label} value={own ?? ''} options={[{ value: '', label: tp.app(app) }, ...options]}
        onChange={(v) => setOwn({ [entry]: v === '' ? undefined : v })} />
    </Row>
  );
}

/** What sets a new worktree up: kept on Enter, on leaving the field and as the sheet closes. */
function SetUp() {
  const kept = useApp(setUpHere);
  const off = useApp((s) => ownWorktreeOf(s) === 'off');
  const [text, setText] = useState(kept);
  const save = useRef(() => {});
  save.current = () => { const v = cleanSetUp(text); if (v !== kept) setOwn({ setUp: v || undefined }); };
  useEffect(() => () => save.current(), []);
  return (
    <Row label={tp.setUp} hint={tp.setUpHint} disabled={off}>
      <input type="text" className="proj-input mono" aria-label={tp.setUp} placeholder={tp.setUpExample} value={text} maxLength={SET_UP_MAX} disabled={off} spellCheck={false} autoCapitalize="off" autoCorrect="off"
        onChange={(e) => setText(e.target.value)} onBlur={() => save.current()} onKeyDown={(e) => { if (e.key === 'Enter') save.current(); }} />
    </Row>
  );
}

export function ProjectSettingsSheet() {
  const s = useApp((x) => x.settings);
  const name = useApp((x) => x.project?.name);
  const accounts = useAppAccounts();
  if (name === undefined) return null;
  return (
    <SheetFrame title={tp.title} icon="settings" className="proj-sheet" onClose={close}
      aside={<>
        <span className="proj-name">{name}</span>
        <button type="button" className="proj-close" aria-label={tp.close} onClick={close}><Icon name="x" size={13} stroke={2} /></button>
      </>}>
      <div className="proj-rows">
        {hasAccounts(accounts) && (
          <Entry entry="account" label={tp.account} hint={tp.accountHint} app={(accountById(accounts, accounts.newSession) ?? accounts.list[0]!).name}
            options={accounts.list.map((a) => ({ value: a.id, label: a.name }))} />
        )}
        <Entry entry="theme" label={tp.theme} hint={tp.themeHint} app={themeOf(s.theme).name} options={THEMES.map((th): { value: ThemeId; label: string } => ({ value: th.id, label: th.name }))} />
        <Entry entry="model" label={tp.model} hint={tp.modelHint} app={t.set.models[s.claudeModel]}
          options={Object.entries(t.set.models).map(([value, label]) => ({ value: value as ClaudeModel, label }))} />
        <Entry entry="worktree" label={tp.worktree} hint={tp.worktreeHint} app={t.set.ownWorktreeOptions[s.sessionWorktree]}
          options={Object.entries(t.set.ownWorktreeOptions).map(([value, label]) => ({ value: value as OwnWorktree, label }))} />
        <SetUp />
      </div>
      <p className="proj-note">{tp.note}</p>
    </SheetFrame>
  );
}
