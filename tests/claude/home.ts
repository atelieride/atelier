// The Claude Code these checks run, and a home made up for it: nothing of the user's is read or written, and its model is
// on this computer (model.ts).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { claudeCandidates } from '../../src/main/claude-bin';

export const WINDOWS = process.platform === 'win32';
/** The one installed on this computer, or the one CLAUDE_BIN names. */
export const BIN = process.env.CLAUDE_BIN ?? claudeCandidates({ home: homedir(), path: process.env.PATH ?? '', atelierHome: '/nonexistent', platform: WINDOWS ? 'win32' : 'darwin', appData: process.env.APPDATA, localAppData: process.env.LOCALAPPDATA }).find((c) => existsSync(c)) ?? null;
/** What speaks for the bridge on Windows. */
export const LINE = WINDOWS ? resolve(__dirname, '../../vendor/bin/atelier-line.exe') : null;

const FOLDERS = ['.claude', 'tmp', ...(WINDOWS ? ['AppData/Roaming', 'AppData/Local'] : [])];

/** Makes `home` one where Claude Code has been used before, which trusts `project`; gives what it finds there, for its environment. */
export function claudeHome(o: { home: string; project: string; api: string; version: string | null; settings?: object }): Record<string, string> {
  for (const f of FOLDERS) mkdirSync(join(o.home, f), { recursive: true });
  const key = ['sk', 'ant', 'api03', 'made-up', '0'.repeat(40)].join('-');
  writeFileSync(join(o.home, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true, lastOnboardingVersion: o.version, theme: 'dark', numStartups: 5, customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] },
    projects: { [o.project.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 5, allowedTools: [] } }
  }));
  if (o.settings) writeFileSync(join(o.home, '.claude', 'settings.json'), JSON.stringify(o.settings));
  return {
    HOME: o.home, ...(WINDOWS
      ? { USERPROFILE: o.home, APPDATA: join(o.home, 'AppData', 'Roaming'), LOCALAPPDATA: join(o.home, 'AppData', 'Local'), TEMP: join(o.home, 'tmp'), TMP: join(o.home, 'tmp') }
      : { TMPDIR: join(o.home, 'tmp') }),
    ANTHROPIC_BASE_URL: o.api, ANTHROPIC_API_KEY: key,
    DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
  };
}

/** What a program needs of the computer it runs on, beside a home of its own. */
export const ofThisComputer = (): Record<string, string> => (WINDOWS
  ? { ...Object.fromEntries(['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'ProgramFiles', 'ProgramData', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS'].map((n) => [n, process.env[n] ?? ''])), USERNAME: 'me' }
  : { PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${dirname(process.execPath)}`, SHELL: '/bin/bash', USER: 'me' });
