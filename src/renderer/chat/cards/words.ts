// What a request's card says: what is asked and by whom, all of what would be allowed, and what came of an answer. Names
// and words that aren't Atelier's own are here with their marks (shown.ts). Pure.
import type { AnsweredIn, Ask, Offer, Replied } from '@shared/chat/asks';
import { fileName, skillName, small } from '@shared/chat/step-words';
import type { Hunk } from '@shared/chat/types';
import type { LanguageId } from '@shared/languages';
import { tchat as tc } from '../../i18n/chat';
import type { Off } from './answers';
import { shown } from './shown';

export type Permission = Extract<Ask, { k: 'permission' }>;
export type Plan = Extract<Ask, { k: 'plan' }>;

/** Who asks; null: Claude itself. */
export function asker(who: string | null): string | null {
  if (who === null) return null;
  const name = shown(skillName(who.trim()), 'code');
  return name ? tc.cards.agent(name) : tc.cards.anAgent;
}

/** What a step asked for would do, in a line. */
export function titleOf({ tool, what: w }: Permission): string {
  const is = tc.cards.ask, code = (s: string) => shown(s, 'code');
  switch (w.t) {
    case 'run': return w.background ? is.start : is.run;
    case 'edit': return is[tool === 'Write' ? 'write' : 'edit'](code(fileName(w.path)));
    case 'read': return is[w.media === 'image' ? 'look' : 'read'](code(fileName(w.path)));
    case 'search': return w.words ? is.search : is.list;
    case 'web': return w.query === null ? is.page : is.web;
    case 'mcp': return is.use(code(`${w.service}: ${small(w.tool)}`));
    case 'code': return is.code;
    case 'skill': return is.skill(code(skillName(w.name)));
    case 'message': return is.message(code(w.to));
    case 'stop': return is.stop;
    case 'other': return is.use(code(tool));
  }
}

/** What the session waits for, above its card. */
export function waitsFor(ask: Ask): string {
  const is = tc.cards.asks;
  switch (ask.k) {
    case 'permission': case 'something': return tc.asked.waits;
    case 'question': return ask.questions.length === 1 ? is.question : is.questions(ask.questions.length);
    case 'plan': return is.plan;
  }
}

/** Of a request nobody can tell more of. */
export const somethingFor = (who: string | null): string => `${asker(who) ?? tc.cards.anAgent} ${tc.cards.something}`;

/** What a card's box shows. 'code': as it is run, letter by letter; 'words': what somebody reads. */
export type Holds =
  | { t: 'code'; text: string; lang: LanguageId | null }
  | { t: 'words'; text: string }
  | { t: 'change'; hunks: readonly Hunk[]; path: string; added: number; removed: number };
/** `over`: the path it is about. `more`: what else it is given, in a box of its own. `whole`: it is all there; what isn't can't be allowed by what is seen of it. */
export interface Held { over: string | null; is: Holds | null; more: Holds | null; note: string | null; whole: boolean }

/** All of what would be allowed. */
export function held({ tool, what: w, more = '' }: Permission): Held {
  const code = (text: string | null, lang: LanguageId | null = null): Holds | null => (text?.trim() ? { t: 'code', text, lang } : null);
  const words = (text: string): Holds | null => (text.trim() ? { t: 'words', text } : null);
  const all = (is: Holds | null, o: Partial<Held> = {}): Held => ({ over: null, is, more: words(more), note: null, whole: is !== null, ...o });
  switch (w.t) {
    case 'run': return all(code(w.command, 'shellscript'));
    case 'code': return all(code(w.code, 'javascript'));
    case 'edit': {
      const writes = tool === 'Write', { path, hunks } = w;
      if (hunks.length === 0) return all(null, { over: path, note: writes ? tc.cards.emptyFile : null, whole: writes });
      const count = (sign: string) => hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === sign).length, 0);
      return all({ t: 'change', hunks, path, added: count('+'), removed: count('-') }, { over: path, note: writes ? tc.cards.wholeFile : null, whole: !w.cut });
    }
    case 'read': return all(code(w.path), { note: w.from === null ? null : tc.cards.lines(w.from, w.to) });
    case 'search': return w.words ? all(code(w.words), { over: w.where }) : all(code(w.where));
    case 'web': return all(w.query === null ? code(w.url) : words(w.query));
    // It may be given nothing at all.
    case 'mcp': case 'other': return all(words(w.input), { whole: true });
    case 'skill': return all(w.name ? code([`/${w.name}`, w.args].filter(Boolean).join(' ')) : null);
    case 'message': return all(words([w.about, w.text].filter(Boolean).join('\n\n')));
    // Which one it is may be all that is said of it.
    case 'stop': return w.what === null ? all(words(more), { more: null }) : all(code(w.what));
  }
}

/** What Claude Code offers to allow from now on: what, for whom, and where that is kept; and the mode the session goes to. */
export function offerWords({ words, kept, edits }: Offer): { label: string; tip: string } {
  const its = shown(words, 'code');
  if (edits) return { label: tc.cards.edits(its), tip: tc.cards.kept.edits };
  return kept === null ? { label: tc.cards.session(its), tip: tc.cards.kept.session } : { label: tc.cards.always(its, tc.cards.where[kept]), tip: tc.cards.kept[kept] };
}

/** What comes of a denial, by who asks: an agent goes on whatever it is told, Claude itself only by words. */
export const denialOf = (who: string | null) => tc.cards.denial[who === null ? 'claude' : 'agent'];

type Into = 'acceptEdits' | 'default' | 'auto';
/** The modes a plan may go on in: those Claude Code offers for it, `then` with its own dialog's in its order, where Auto is the first. */
export function intoModes({ then, auto }: Plan): Into[] {
  const its: Into[] = auto ? ['auto'] : [];
  return then ? [...its, ...then] : ['acceptEdits', 'default', ...its];
}

/** What each figure stands for: the third for the one that says no, as in the terminal. More than its dialogs have, and a no with nothing to say yes to, have none. */
export const byFigure = <T>(ways: readonly T[], no: T): T[] => (ways.length === 0 ? [] : [...ways.slice(0, 2), no]);

/** Of a request that is gone; null: here, or nowhere. */
export const whereAnswered = (is: AnsweredIn): string | null => (is === 'chat' || is === 'over' ? null : tc.cards.answered[is]);

/** Why an answer did nothing; null: it did. The answer itself may have been lost. */
export function notIn(came: Replied | null): string | null {
  if (came?.ok) return null;
  if (came?.why === 'gone') { const where = came.in && whereAnswered(came.in); return where ? tc.cards.first(where) : tc.cards.noMore; }
  return `${tc.cards.not}: ${came === null ? tc.why.lost : came.why === 'changed' ? tc.cards.changed : tc.why[came.why]}`;
}

/** Why Claude still goes on by itself at the reset. One that isn't seen to wait may be off already, or tell of it in words that are new. */
export const stillOn = (why: NonNullable<Off['not']>): string => (why === 'idle' ? tc.limit.unseen : `${tc.limit.stillOn}: ${tc.why[why]}`);
