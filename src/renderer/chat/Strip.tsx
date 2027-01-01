import { memo } from 'react';
import type { TurnDid } from '@shared/chat/types';
import type { TurnStrip } from '@shared/chat/strip';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { showChanges } from './changes';
import { useWhere } from './context';
import { CopyButton } from './CopyButton';
import { pathHere } from './files';
import { Lines, Tests, timeOf } from './rows/Step';

/** Files named in its tip. */
const NAMED = 12;

/** The files, by where they are in the project, and what isn't counted. */
function tipOf(did: TurnDid, unsure: number): string {
  const files = did.files.filter((f) => !f.unsure);
  return [
    tc.strip.files(files.length), ...files.slice(0, NAMED).map((f) => pathHere(f.path)), ...(files.length > NAMED ? [tc.strip.moreFiles(files.length - NAMED)] : []),
    ...(unsure > 0 ? [tc.strip.unsure(unsure)] : [])
  ].join('\n');
}

/** What a turn came to: the files it changed, its tests, its time, and on to the changes. `answer`: Claude's last words in it. */
export const Strip = memo(function Strip({ strip, did, answer }: { strip: TurnStrip; did: TurnDid; answer: string | null }) {
  const { files, added, removed, unsure, tests, ms } = strip, time = timeOf(ms), { past, terminalId } = useWhere();
  return (
    <div className="chat-strip" data-row="strip">
      <b data-tip={tipOf(did, unsure)}>{tc.strip.files(files)}</b>
      <Lines added={added} removed={removed} />
      {tests && <span className={tests.stale ? 'is-stale' : undefined} data-tip={tests.stale ? tc.strip.stale : undefined}><Tests tests={tests} /></span>}
      {time && <span>{time}</span>}
      <span className="chat-strip-end">
        {answer !== null && <CopyButton text={() => answer} label={tc.menu.copyAnswer} bare />}
        {!past && <button type="button" className="chat-btn" data-tip={tc.strip.showTip} onClick={() => { showChanges(did, terminalId); }}>
          <Icon name="changes" size={13} stroke={1.7} />{tc.strip.show}
        </button>}
      </span>
    </div>
  );
});
