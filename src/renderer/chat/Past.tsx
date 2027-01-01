import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PastRead } from '@shared/api';
import { accountById, accountOf } from '@shared/claude-accounts';
import { isImeComposing } from '@shared/keys';
import { useAccounts } from '../accounts';
import { AccountChip } from '../components/AccountChip';
import { Icon } from '../components/Icon';
import { relativeCwd } from '../folders';
import { SheetFrame } from '../git/SheetFrame';
import { conversationHint } from '../history';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { useAloud } from './aloud';
import { onCopy } from './clean';
import { Conversation, type Page } from './Conversation';
import { Eye } from './Eye';
import { Lens } from './find/Lens';
import { askFind, closeFind, findThere, isFindKey } from './find/open';
import { resumePast } from './resume';
import type { PastAsk } from './slice';
import { useChat } from './use-chat';
import { stepOf } from './way';
import './chat.css';

const close = (): void => useApp.getState().readPast(null);
/** The keyboard is on nothing of the sheet's: what had it went. */
const nowhere = (): boolean => { const at = document.activeElement; return !at || at === document.body || at.getAttribute('role') === 'dialog'; };

/** What was said, by the name main reads it by. Found by some words of it, it opens where they are: the last message of whoever said them. */
function Said({ past, page, ask: { who, snippet, ranges } }: { past: PastRead; page: RefObject<Page | null>; ask: PastAsk }) {
  const [chat, feed] = useChat(past.id), [region, aloud] = useAloud(), [its] = useState(() => ranges?.[0] && snippet?.slice(...ranges[0]));
  const toPage = useCallback(() => page.current?.focus(), [page]);
  useLayoutEffect(() => { if (its) findThere(past.id, its, who === 'you' ? 'mine' : 'claude'); }, [past.id, its, who]);
  useEffect(() => { if (nowhere()) toPage(); }, [toPage]);
  // The keys of a chat, wherever in the sheet the keyboard is, but in what is open over it.
  useEffect(() => {
    const sheet = region.current!.closest('[role="dialog"]');
    const onKey = (e: KeyboardEvent): void => {
      const at = e.target as Element;
      if (e.defaultPrevented || isImeComposing(e) || (at !== document.body && at.closest('[role="dialog"], [role="menu"]') !== sheet)) return;
      const step = at.matches('input') ? null : stepOf(e);
      if (isFindKey(e)) askFind(past.id); else if (step !== null) page.current?.message(step); else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); closeFind(past.id); };
  }, [past.id, page, region]);
  return (
    <>
      <Conversation ref={page} terminalId={past.id} chat={chat} feed={feed} alive={false} cwd={past.cwd} aloud={aloud} toField={toPage} past />
      <div ref={region} className="sr-only" aria-live="polite" aria-relevant="additions" />
    </>
  );
}

/** When it was last at work, where it ran, on which branch, and whose it is. */
function Facts({ past, dir }: { past: PastRead | undefined; dir: string | undefined }) {
  const root = useApp((s) => s.project?.root), real = useApp((s) => s.project?.realRoot), [now] = useState(() => Date.now());
  const hint = past && conversationHint(past, now), folder = past && relativeCwd(past.cwd, root, real);
  return (
    <div className="chat-past-facts">
      {hint && <span className={hint.active ? 'is-live' : undefined} data-tip={hint.active ? t.historyActiveTip : undefined}>{hint.active && <i className="live-dot" aria-hidden="true" />}{hint.text}</span>}
      {folder && <span className="cwd-chip mono" data-tip={past.cwd}><bdi dir="ltr">{folder}</bdi></span>}
      {past?.branch && <span className="branch-chip mono" data-tip={past.branch}><Icon name="git" size={10} stroke={1.8} /><span>{past.branch}</span></span>}
      <AccountChip configDir={dir} />
    </div>
  );
}

/**
 * A past conversation, over the window: what a session's chat shows, read with no Claude and no terminal. Reading is all
 * there is to it, until it is resumed.
 */
export function Past({ ask }: { ask: PastAsk }) {
  const accounts = useAccounts(), home = useApp((s) => s.claudeDefaultDir);
  const account = ask.account ?? (home ? accountOf(ask.configDir, accounts, home)?.id : undefined);
  // Undefined: main is still looking for it. Null: there is none.
  const [past, setPast] = useState<PastRead | null>(), page = useRef<Page>(null);
  useEffect(() => {
    let on = true;
    void window.atelier.chat.past(ask.sessionId, account).catch(() => null).then((p) => { if (on) setPast(p); });
    return () => { on = false; };
  }, [ask.sessionId, account]);

  // What comes forward in the window meanwhile, or the palette over it, is what was asked for last.
  const front = useApp((s) => s.activeKey()), palette = useApp((s) => s.paletteOpen), was = useRef(front);
  useEffect(() => { if (palette || front !== was.current) close(); }, [front, palette]);

  const back = () => { setTimeout(() => { if (nowhere()) page.current?.focus(); }, 0); }, toPage = () => page.current?.focus();
  const aside = (
    <>
      {past !== null && <Facts past={past} dir={ask.configDir ?? accountById(accounts, ask.account)?.dir} />}
      <Eye onClosed={back} />
      <Lens id={past?.id ?? null} toPage={toPage} />
      <button type="button" className="chat-btn" aria-label={tc.over.resume} data-tip={tc.past.resumeTip} onClick={() => void resumePast(ask)}><Icon name="resume" size={12} stroke={1.9} /><span>{tc.over.resume}</span></button>
      <button type="button" className="sb-btn icon" aria-label={tc.close} data-tip={tc.close} data-kbd="Esc" onClick={close}><Icon name="x" size={12} stroke={2} /></button>
    </>
  );
  return (
    <SheetFrame title={ask.title} tip={ask.title} icon="comment" onClose={close} onEscape={() => { if (past && closeFind(past.id)) toPage(); else close(); }} className={`chat-past${past === null ? ' is-none' : ''}`} aside={aside}>
      {/* A key the page took is not the sheet's to take again. */}
      <div className="chat-past-in" data-chat={past?.id} onCopy={onCopy} onKeyDown={(e) => { if (e.defaultPrevented) e.stopPropagation(); }}>
        {past ? <Said key={past.id} past={past} page={page} ask={ask} /> : past === null ? <div className="chat-empty"><b>{tc.past.none}</b><span>{tc.past.noneHint}</span></div> : <div className="chat-empty is-late">{tc.loading}</div>}
      </div>
    </SheetFrame>
  );
}
