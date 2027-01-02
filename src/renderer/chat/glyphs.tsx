import type { ReactNode } from 'react';
import type { ChatItem } from '@shared/chat/types';
import type { ToolItem } from '@shared/chat/work';
import { Icon, type IconName } from '../components/Icon';

/** The conversation's own, drawn as the app's icons are. */
const OWN = {
  globe: <><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2 2 3 4.3 3 7s-1 5-3 7c-2-2-3-4.3-3-7s1-5 3-7z" /></>,
  helper: <><rect x="4" y="7" width="12" height="9" rx="2.6" /><path d="M10 4v3M7.8 11v1.4M12.2 11v1.4M2.4 11v2M17.6 11v2" /></>,
  issue: <><circle cx="10" cy="10" r="6.6" /><path d="M10 10h.01" /></>,
  /** This computer. */
  screen: <><rect x="3" y="4" width="14" height="9.5" rx="1.6" /><path d="M7.5 16.5h5M10 13.5v3" /></>,
  task: <><rect x="4" y="4" width="12" height="12" rx="2.4" /><path d="M7.2 10.2l2 2 3.8-4.2" /></>,
  plan: <><rect x="4" y="4" width="12" height="12" rx="1.6" /><path d="M7 8h6M7 11.5h4" /></>
} satisfies Record<string, ReactNode>;
export type GlyphName = IconName | keyof typeof OWN;

export function Glyph({ name, size = 14 }: { name: GlyphName; size?: number }) {
  if (!Object.hasOwn(OWN, name)) return <Icon name={name as IconName} size={size} stroke={1.6} />;
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {OWN[name as keyof typeof OWN]}
    </svg>
  );
}

export function glyphOf(i: ToolItem | Extract<ChatItem, { k: 'agent' | 'thinking' }>): GlyphName {
  if (i.k === 'agent') return 'helper';
  if (i.k === 'thinking') return 'clock';
  switch (i.what.t) {
    case 'read': return i.what.media === 'image' ? 'image' : 'file';
    case 'search': return i.what.words ? 'search' : 'folderOpen';
    case 'edit': return i.what.plan ? 'list' : 'edit';
    case 'run': return 'terminal';
    case 'web': return 'globe';
    case 'mcp': return 'plug';
    case 'code': return 'code';
    case 'skill': return 'bolt';
    case 'message': return 'comment';
    case 'stop': return 'stop';
    case 'other': return 'sliders';
  }
}
