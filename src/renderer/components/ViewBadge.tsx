import type { ViewId } from '@shared/sidebar-views';
import { shownChangeCount } from '../changes-scope';
import { useRisingKey } from '../motion';
import { counts } from '../selectors';
import { toPull } from '../sync';
import { useApp } from '../store';

/**
 * What a view signals about itself, the same wherever its button is (the activity bar or the Second sidebar's tab):
 * Sessions a pulsing amber dot while a session waits, Services a rose dot on errors, Source Control a quiet dot with
 * commits to pull, Changes the number of changed files shown.
 */
export function ViewBadge({ view }: { view: ViewId }) {
  const waiting = useApp((s) => (view === 'sessions' ? counts(s.terminals).waiting : 0));
  const waitKey = useRisingKey(waiting);
  const svcErrors = useApp((s) => view === 'services' && s.services.some((p) => p.errors > 0));
  const toPullHere = useApp((s) => view === 'scm' && s.settings.scmPullDot && toPull(s.repos, s.project ? [s.project.root, s.project.realRoot] : []).length > 0);
  // The count follows Changes' Show: this workspace's, this activity's or this session's files when one is chosen.
  const changed = useApp((s) => (view === 'changes' ? shownChangeCount(s) : 0));
  return (
    <>
      {toPullHere && <span className="act-dot is-pull" />}
      {waiting > 0 && <span key={waitKey} className="act-dot is-waiting pulse" />}
      {svcErrors && <span className="act-dot is-error" />}
      {changed > 0 && <span className="act-count">{changed}</span>}
    </>
  );
}
