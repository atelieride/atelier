// The permission mode as the chat tells it: which one, in what words, and those that can be chosen here. Pure.
import type { ChosenMode } from '@shared/api';
import type { LiveState } from '@shared/chat/live';
import type { TerminalInfo } from '@shared/protocol';
import { permissionModeLabel } from '@shared/session-view';
import { tchat as tc } from '../../i18n/chat';
import type { GlyphName } from '../glyphs';

/** In the order Claude Code goes through them. One that asks and checks nothing is shown, and never offered. */
export const MODES: readonly ChosenMode[] = ['default', 'acceptEdits', 'plan', 'auto'];

/** Claude Code's own word for it, as it changes; with nobody to tell that, the one of Claude's last step. Null: it isn't known. */
export function modeNow({ session, asleep }: Pick<TerminalInfo, 'session' | 'asleep'>, live: LiveState): string | null {
  if (asleep) return null;
  return (live.bridge === 'on' ? live.mode : null) ?? session?.permissionMode ?? null;
}

const NAMES: Record<string, string> = tc.mode.names, DOES: Record<string, string> = tc.mode.does;
const GLYPHS: Record<string, GlyphName> = { default: 'lock', acceptEdits: 'edit', plan: 'plan', auto: 'bolt', bypassPermissions: 'warning' };

/** `does`: null for one this version doesn't know. */
export const modeLook = (mode: string): { name: string; does: string | null; glyph: GlyphName } =>
  ({ name: NAMES[mode] ?? permissionModeLabel(mode), does: DOES[mode] ?? null, glyph: GLYPHS[mode] ?? 'lock' });
