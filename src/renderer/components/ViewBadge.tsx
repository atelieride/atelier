import type { ViewId } from '@shared/sidebar-views';
import { shownChangeCount } from '../changes-scope';
import { useMentionedCount } from '../chat/mount';
import { t } from '../i18n/en';
import { useRisingKey } from '../motion';
import { counts } from '../selectors';
import { pullLabel, toPull } from '../sync';
import { useApp, type AppState } from '../store';

/** What a view has to pull, by working tree: Source Control's, while its dot is on. */
const pullOf = (s: AppState) => (s.settings.scmPullDot ? toPull(s.repos, s.project ? [s.project.root, s.project.realRoot] : []) : []);

/**
 * What a view's badge says, in words, for its tab's accessible name ('' while it shows nothing): the sessions waiting,
 * Services' errors, what Source Control has to pull, Changes' count, how many things the chat mentions.
 */
export function badgeWords(s: AppState, view: ViewId): string {
  if (view === 'sessions') { const n = counts(s.terminals).waiting; return n ? t.waitingCount(n) : ''; }
  if (view === 'services') return s.services.some((p) => p.errors > 0) ? t.sideViews.errors : '';
  if (view === 'scm') { const items = pullOf(s); return items.length ? pullLabel(items) : ''; }
  if (view === 'changes') { const n = shownChangeCount(s); return n ? t.sideViews.changed(n) : ''; }
  if (view === 'mentioned') return s.mentionedCount ? t.sideViews.named(s.mentionedCount) : '';
  return '';
}

/**
 * What a view signals about itself, the same wherever its button is (the activity bar or the Second sidebar's tab):
 * Sessions a pulsing amber dot while a session waits, Services a rose dot on errors, Source Control a quiet dot with
 * commits to pull, Changes the number of changed files shown, Mentioned how many things its chat names.
 */
export function ViewBadge({ view }: { view: ViewId }) {
  const waiting = useApp((s) => (view === 'sessions' ? counts(s.terminals).waiting : 0));
  const waitKey = useRisingKey(waiting);
  const svcErrors = useApp((s) => view === 'services' && s.services.some((p) => p.errors > 0));
  const toPullHere = useApp((s) => view === 'scm' && pullOf(s).length > 0);
  // The count follows Changes' Show: this workspace's, this activity's or this session's files when one is chosen.
  const changed = useApp((s) => (view === 'changes' ? shownChangeCount(s) : 0));
  const mentioned = useMentionedCount(view === 'mentioned');
  return (
    <>
      {toPullHere && <span className="act-dot is-pull" />}
      {waiting > 0 && <span key={waitKey} className="act-dot is-waiting pulse" />}
      {svcErrors && <span className="act-dot is-error" />}
      {changed > 0 && <span className="act-count">{changed}</span>}
      {mentioned > 0 && <span className="act-count">{mentioned.toLocaleString('en-US')}</span>}
    </>
  );
}
