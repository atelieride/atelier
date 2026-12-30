import { Icon, type IconName } from '../../components/Icon';

/** A button beside what it is about. Where there is no room for its words its mark stands for them: the tip has both. */
export const Act = ({ icon, words, tip, keys, onClick }: { icon: IconName; words: string; tip: string; keys?: string; onClick: () => void }) => (
  <button type="button" className="chat-btn" aria-label={words} data-tip={`${words}\n${tip}`} data-kbd={keys} onClick={onClick}><Icon name={icon} size={12} stroke={1.8} /><span>{words}</span></button>
);
