// Code reads as it is written: a sign in it that nobody sees, and that turns the letters after it around, is drawn as its
// number (⟨U+202E⟩) and turns nothing. It is still there, so that what is copied is what was said.
import type { ReactNode } from 'react';
import { tchat as tc } from '../i18n/chat';
import { mark } from './cards/shown';

/** Among words only those that turn any letter: with the others some languages are written. */
const TURNS = { code: /([\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069])/, words: /([\u202d\u202e])/ };

export const straight = (s: string, as: keyof typeof TURNS = 'code'): ReactNode => (
  TURNS[as].test(s) ? s.split(TURNS[as]).map((t, n) => (n % 2 === 1 ? <span key={n} className="chat-odd" data-sign={mark(t)} data-tip={tc.cards.mark}>{t}</span> : t)) : s
);
