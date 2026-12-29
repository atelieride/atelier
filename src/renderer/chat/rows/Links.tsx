import type { ReactNode } from 'react';
import { copyText } from '../../clipboard';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { menuOn } from './Line';

const open = (url: string) => void window.atelier.openUrl(url).catch(() => {});
export const linkMenu = (url: string) => () => [
  { id: 'chat-open-link', label: tc.menu.openLink, icon: 'externalLink' as const, run: () => open(url) },
  { id: 'chat-copy-link', label: tc.menu.copyLink, icon: 'copy' as const, run: () => void copyText(url) }
];

/** Selected by a drag that ended on it: that is no click. */
export const dragged = (el: Element) => { const s = window.getSelection(); return !!s && !s.isCollapsed && (el.contains(s.anchorNode) || el.contains(s.focusNode)); };

/** A page: it opens in the person's browser, through main, which checks its address; where it leads is in its tip, whatever it says. `among`: in the middle of other words. */
export function Link({ url, among, children }: { url: string; among?: boolean; children: ReactNode }) {
  return (
    <a className={`chat-link${among ? ' is-among' : ''}`} href={url} data-tip={url} draggable={false} onContextMenu={menuOn(linkMenu(url))} onAuxClick={(e) => e.preventDefault()}
      onClick={(e) => { e.preventDefault(); if (e.detail === 0 || !dragged(e.currentTarget)) open(url); }}>
      {children}{!among && <Icon name="externalLink" size={11} stroke={1.8} />}
    </a>
  );
}

export const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; } };

/** The pages a search found: what each is called, and whose it is. */
export function Links({ links }: { links: readonly { title: string; url: string }[] }) {
  return (
    <ul className="chat-links">
      {links.map((l, i) => <li key={i}><Link url={l.url}>{l.title}</Link><span className="mono">{hostOf(l.url)}</span></li>)}
    </ul>
  );
}
