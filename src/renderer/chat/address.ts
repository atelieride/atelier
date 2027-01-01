// An address as its link's tip tells it: that alone says where a link of Claude's leads, whatever its words are. Pure.
import { tchat as tc } from '../i18n/chat';

/** Nobody sees it, or it turns around the letters after it. */
const HIDDEN = /[\p{C}\p{Z}\u034f\u115f\u1160\u17b4\u17b5\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;
/** Characters of it a tip has room for. */
const MOST = 300;
const coded = (c: string): string => { try { return encodeURIComponent(c); } catch { return '%EF%BF%BD'; } };

/** A path as a tip tells it: its blanks are its own. */
export const seen = (path: string): string => path.replace(HIDDEN, (c) => (c === ' ' ? c : coded(c)));

export function addressTip(url: string): string {
  const all = url.replace(HIDDEN, coded), told = all.length > MOST ? `${all.slice(0, MOST)}…` : all;
  try {
    const { protocol, host, username, password } = new URL(url);
    // Behind a name and a password it only looks like another site's, as with letters of another alphabet.
    return username || password || !all.toLowerCase().startsWith(`${protocol}//${host}`) ? `${told}\n${tc.words.opens(host)}` : told;
  } catch { return told; }
}
