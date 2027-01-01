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

/** An account that isn't there, signed in to: some of what Claude Code does it does with one alone. */
const ACCOUNT = {
  accountUuid: '00000000-0000-4000-8000-000000000001', emailAddress: 'me@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', organizationName: 'Made up', organizationRole: 'admin', workspaceRole: null,
  displayName: 'Me', hasExtraUsageEnabled: false, billingType: 'stripe_subscription', organizationType: 'claude_max', organizationRateLimitTier: 'default_claude_max_20x'
};
/** Signed in to one of a person's own, or to an organization's: that one's rules come before every plugin there. */
export type Account = 'own' | 'team';
const accountOf = (is: Account) => (is === 'own' ? ACCOUNT : { ...ACCOUNT, organizationType: 'claude_team', organizationRateLimitTier: 'default_raven' });

/**
 * What such a one is started by, on macOS: nothing it says leaves this computer, and it finds neither the keychain, where
 * it would keep its sign-in in place of the user's own, nor the user's own Claude Code.
 */
export const shut = (): readonly string[] => ['/usr/bin/sandbox-exec', '-p', [
  '(version 1)', '(allow default)', '(deny network-outbound)', '(allow network-outbound (remote ip "localhost:*"))', '(allow network-outbound (remote unix-socket))',
  ...['com.apple.SecurityServer', 'com.apple.securityd.xpc', 'com.apple.secd'].map((name) => `(deny mach-lookup (global-name "${name}"))`), '(deny process-exec (literal "/usr/bin/security"))',
  ...['Library/Keychains', '.claude', '.claude.json'].map((path) => `(deny file-read* file-write* (subpath ${JSON.stringify(join(homedir(), path))}))`)
].join('\n')];

/** Makes `home` one where Claude Code has been used before, which trusts `project`; gives what it finds there, for its environment. */
export function claudeHome(o: { home: string; project: string; api: string; version: string | null; settings?: object; signedIn?: Account }): Record<string, string> {
  for (const f of FOLDERS) mkdirSync(join(o.home, f), { recursive: true });
  const made = (...parts: string[]) => ['sk', 'ant', ...parts, 'made-up', '0'.repeat(40)].join('-'), key = made('api03');
  writeFileSync(join(o.home, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true, lastOnboardingVersion: o.version, theme: 'dark', numStartups: 5, ...(o.signedIn ? { oauthAccount: accountOf(o.signedIn) } : { customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] } }),
    projects: { [o.project.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 5, allowedTools: [] } }
  }));
  if (o.settings) writeFileSync(join(o.home, '.claude', 'settings.json'), JSON.stringify(o.settings));
  if (o.signedIn) {
    const signIn = { accessToken: made('oat01'), refreshToken: made('ort01'), expiresAt: Date.now() + 30 * 86_400_000, scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code', 'user:mcp_servers'], subscriptionType: o.signedIn === 'own' ? 'max' : 'team', rateLimitTier: accountOf(o.signedIn).organizationRateLimitTier };
    writeFileSync(join(o.home, '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: signIn }), { mode: 0o600 });
  }
  return {
    HOME: o.home, ...(WINDOWS
      ? { USERPROFILE: o.home, APPDATA: join(o.home, 'AppData', 'Roaming'), LOCALAPPDATA: join(o.home, 'AppData', 'Local'), TEMP: join(o.home, 'tmp'), TMP: join(o.home, 'tmp') }
      : { TMPDIR: join(o.home, 'tmp') }),
    ANTHROPIC_BASE_URL: o.api, ...(o.signedIn ? {} : { ANTHROPIC_API_KEY: key }),
    DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
  };
}

/** What a program needs of the computer it runs on, beside a home of its own. */
export const ofThisComputer = (): Record<string, string> => (WINDOWS
  ? { ...Object.fromEntries(['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'ProgramFiles', 'ProgramData', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS'].map((n) => [n, process.env[n] ?? ''])), USERNAME: 'me' }
  : { PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${dirname(process.execPath)}`, SHELL: '/bin/bash', USER: 'me' });
