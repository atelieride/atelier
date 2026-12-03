import { tvoice as tv } from '../i18n/voice';

/**
 * The last exchange only: what the person said (live while they speak, a caret at its end) and what the voice said.
 * Not a chat log: nothing is kept once voice mode ends.
 */
export function Captions({ you, claude, hearing }: { you: string; claude: string; hearing: boolean }) {
  if (!you && !claude) return null;
  return (
    <div className="vv-caps" aria-live="polite">
      {you && (
        <div className="vv-cap is-you">
          <span className="vv-who">{tv.you}</span>
          <span className="vv-cap-txt">{you}{hearing && <i className="vv-caret" aria-hidden="true" />}</span>
        </div>
      )}
      {claude && (
        <div className="vv-cap is-claude">
          <span className="vv-who">{tv.claude}</span>
          <span className="vv-cap-txt">{claude}</span>
        </div>
      )}
    </div>
  );
}
