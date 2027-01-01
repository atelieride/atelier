import type { FocusEvent, ReactNode } from 'react';
import { copyText } from '../../clipboard';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { useApp } from '../../store';
import { addressTip } from '../address';
import { menuOn } from './Line';

const open = (url: string) => void window.atelier.openUrl(url).catch(() => {});
export const linkMenu = (url: string) => () => [
  { id: 'chat-open-link', label: tc.menu.openLink, icon: 'externalLink' as const, run: () => open(url) },
  { id: 'chat-copy-link', label: tc.menu.copyLink, icon: 'copy' as const, run: () => void copyText(url) }
];

/** Selected by a drag that ended on it: that is no click. */
export const dragged = (el: Element) => { const s = window.getSelection(); return !!s && !s.isCollapsed && (el.contains(s.anchorNode) || el.contains(s.focusNode)); };

type Tip = ReturnType<typeof useApp.getState>['linkTip'];
export const tellTip = (tip: Tip) => { if (useApp.getState().linkTip !== tip) useApp.getState().setLinkTip(tip); };

/** What leads somewhere says where with the keyboard on it too, as its tip does under the pointer. */
export const tells = (tip: string) => ({
  onFocus: ({ currentTarget: el }: FocusEvent<HTMLElement>) => {
    if (!el.matches(':focus-visible')) return;
    // Once the page has come to it.
    requestAnimationFrame(() => {
      if (document.activeElement !== el) return;
      const { left, right, bottom } = el.getBoundingClientRect();
      tellTip({ text: tip, x: (left + right) / 2, y: bottom - 10 });
    });
  },
  onBlur: () => tellTip(null)
});

/** A page: it opens in the person's browser, through main, which checks its address; where it leads is in its tip, whatever it says. `among`: in the middle of other words. `at`: what a search finds its words by. */
export function Link({ url, among, at, children }: { url: string; among?: boolean; at?: string; children: ReactNode }) {
  const tip = addressTip(url);
  return (
    <a className={`chat-link${among ? ' is-among' : ''}`} href={url} data-part={at} data-tip={tip} draggable={false} {...tells(tip)} onContextMenu={menuOn(linkMenu(url))} onAuxClick={(e) => e.preventDefault()}
      onClick={(e) => { e.preventDefault(); if (e.detail === 0 || !dragged(e.currentTarget)) open(url); }}>
      {children}{!among && <Icon name="externalLink" size={11} stroke={1.8} />}
    </a>
  );
}

export const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; } };

/** The pages a search found: what each is called, and whose it is. `of`: the row they are in. */
export function Links({ links, of }: { links: readonly { title: string; url: string }[]; of: string }) {
  return (
    <ul className="chat-links">
      {links.map((l, i) => <li key={i}><Link url={l.url} at={`${of}|link:${i}`}>{l.title}</Link><span className="mono" data-part={`${of}|host:${i}`}>{hostOf(l.url)}</span></li>)}
    </ul>
  );
}
