import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { keepPaneKeyboard } from '../pane-focus';
import { ChatSwitch } from './ChatSwitch';
import { resume } from './resume';

/**
 * Over the conversation of a session that is over, where its terminal has no session bar any more: as tall, so that the
 * conversation stays where it is. Which one it is only where the terminal's own name doesn't say it.
 */
export function Over({ term, toField }: { term: TerminalInfo; toField: () => void }) {
  const title = term.over?.title;
  return (
    <div className="session-bar chat-over" role="group" aria-label={tc.over.label} onMouseDown={keepPaneKeyboard}>
      {title !== term.title && <span className="chat-over-t" dir="auto">{title}</span>}
      <span className="sb-activity">{tc.over.ended}</span>
      <button type="button" className="chat-btn" aria-label={tc.over.resume} data-tip={tc.over.resumeTip} onClick={() => { void resume(term.id); toField(); }}><Icon name="resume" size={12} stroke={1.9} /><span>{tc.over.resume}</span></button>
      <ChatSwitch term={term} />
    </div>
  );
}
