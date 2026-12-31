// Answers from phones to sessions' requests (a row's Allow/Deny, an option chosen in a dialog), per terminal: one at a
// time, and once per wait. Two taps (or two phones) both reading the screen before the first key lands would both type
// it: the second would answer the dialog that comes next, or leave a stray key in Claude's prompt. And after "Yes" no
// hook arrives until the tool has run, so the session keeps waiting under the same key all that time: answered again,
// its Esc would interrupt the tool. A wait answered stays answered until the session's wait key changes, whichever
// way it was answered: the row answers a wait as a whole, an option chosen answers one page of its dialog (a question
// asked in several pages takes one answer per page).
// Other typing from a phone (a prompt, an interrupt, a menu closed) holds the terminal the same way, so it never goes
// in between an answer's keys, nor an answer in between its own.

/** Terminals remembered with the wait last answered in them, at most (the oldest go first). */
const REMEMBERED = 256;
/** Pages of one wait remembered as answered, at most (a question's pages, its review page). */
const PAGES = 16;
const BUSY = 'This request is being answered';

/** Who answers from elsewhere than this computer's windows. */
export type Answerer = 'phone' | 'voice';

/** What an answer goes to: the session's wait (its `ask`), and for an option chosen in its dialog, the dialog's page. */
export interface AnswerTo { ask: string; page?: string }

/**
 * How a terminal's wait was answered so far: by the row, and the pages of its dialog chosen in; `goesOn` while the
 * last answer let Claude's turn go on (a Yes: the tool runs under the same wait until its hook arrives), false after
 * one that stopped it at its prompt (a plain No). `by`: who gave that last one, and `at`: when.
 */
interface Answered { ask: string; row: boolean; pages: Set<string>; goesOn: boolean; by: Answerer | null; at: number }

/**
 * Whether choosing option `label` lets Claude's turn go on: every option but a plain No does (a Yes, a Yes that also
 * allows the rest of the session, a choice in a question), and a No does when it carries words for Claude (`text`),
 * which Claude reads and goes on with.
 */
export function goesOn(label: string, text?: string): boolean {
  return !!text?.trim() || !/^(no|deny|reject|cancel)\b/i.test(label.trim());
}

export class AnswerBook {
  /** Terminals an answer or other typing is on its way to, and which of the two. */
  private readonly busy = new Map<string, 'answer' | 'typing'>();
  /** The wait last answered, by terminal. */
  private readonly answered = new Map<string, Answered>();

  /**
   * An answer to terminal `id`'s wait starts: null, or why it can't (one on its way, or answered already: the whole
   * wait once anything answered it, a page once the row or that page did).
   */
  begin(id: string, to: AnswerTo): string | null {
    if (this.busy.has(id)) return BUSY;
    const a = this.answered.get(id);
    if (a?.ask === to.ask && (to.page === undefined || a.row || a.pages.has(to.page))) return 'This request was answered already';
    this.busy.set(id, 'answer');
    return null;
  }

  /**
   * That answer is over: a key of it was typed (it counts as given), or none was. `goesOn`: whether it lets Claude's
   * turn go on (a Yes) or stops it (a plain No). `by`: who gave it, when it came from elsewhere.
   */
  end(id: string, to: AnswerTo, typed: boolean, goesOn = true, by: Answerer | null = null): void {
    if (this.busy.get(id) === 'answer') this.busy.delete(id);
    if (!typed) return;
    const known = this.answered.get(id);
    const a: Answered = known?.ask === to.ask ? known : { ask: to.ask, row: false, pages: new Set<string>(), goesOn, by, at: 0 };
    Object.assign(a, { goesOn, by, at: Date.now() });
    if (to.page === undefined) a.row = true;
    else a.pages.add(to.page);
    if (a.pages.size > PAGES) a.pages.delete(a.pages.values().next().value!);
    this.answered.delete(id);
    this.answered.set(id, a);
    if (this.answered.size > REMEMBERED) this.answered.delete(this.answered.keys().next().value!);
  }

  /** Whether a key of an answer to terminal `id`'s wait `ask` went: by the row, or in a page of its dialog. */
  isAnswered(id: string, ask: string): boolean {
    return this.answered.get(id)?.ask === ask;
  }

  /**
   * Whether Claude's turn goes on under terminal `id`'s wait `ask`: false only once an answer that stopped it went (a
   * plain No); true when one that lets it go on did, or none did (the hooks then still tell).
   */
  goesOn(id: string, ask: string): boolean {
    const a = this.answered.get(id);
    return a?.ask !== ask || a.goesOn;
  }

  /** Who gave the last answer in terminal `id`, from a phone or by voice, and when; null: that one was given here, or there is none. */
  last(id: string): { by: Answerer; at: number } | null {
    const a = this.answered.get(id);
    return a?.by ? { by: a.by, at: a.at } : null;
  }

  /** Typing into terminal `id` that answers no wait starts: null, or why it can't (an answer or typing on its way). */
  hold(id: string): string | null {
    if (this.busy.has(id)) return BUSY;
    this.busy.set(id, 'typing');
    return null;
  }

  /** That typing is over. It frees the terminal only from a `hold`, never from an answer still typing. */
  release(id: string): void {
    if (this.busy.get(id) === 'typing') this.busy.delete(id);
  }
}
