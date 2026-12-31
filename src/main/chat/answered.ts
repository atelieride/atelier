// Which of Claude's calls were let go or refused from Atelier. The transcript says so of what is typed in the terminal alone:
// an answer given on a request's line reads there as one of a hook's. ATELIER_HOME/chat/answers.json holds the call's id,
// which answer, from where and when; what the call was about, and any word said of it, is nowhere but in the transcript.
import { GIVEN, type Answered } from '@shared/chat/asks';
import { z } from 'zod';
import { Book } from './book';

/** So many are kept of a session, and of all of them: those of the sessions answered longest ago go first. */
const OF_ONE = 500, OF_ALL = 2000;
const answeredSchema: z.ZodType<Answered> = z.object({ call: z.string().min(1).max(200), a: z.enum(GIVEN).optional(), from: z.enum(['chat', 'phone', 'voice']), at: z.number().int().min(0) }).strict();
/** One that can't be read is left out alone. */
const allSchema = z.array(z.unknown()).transform((all): readonly Answered[] => all.flatMap((x) => { const one = answeredSchema.safeParse(x); return one.success ? [one.data] : []; }));
const NONE: readonly Answered[] = [];

/** By the session they are of. */
export class AnsweredBook extends Book<readonly Answered[]> {
  constructor(home: string) { super(home, 'answers.json', allSchema); }

  /** Those of a session, as they came: the same list until there is one more. */
  of(session: string): readonly Answered[] { return this.get(session) ?? NONE; }

  add(session: string, one: Answered): void {
    this.set(session, [...this.of(session), one].slice(-OF_ONE));
    const last = (id: string) => this.of(id).at(-1)?.at ?? 0, others = this.ids().filter((id) => id !== session).sort((a, b) => last(b) - last(a));
    let left = OF_ALL - this.of(session).length;
    const kept = others.filter((id) => (left -= this.of(id).length) >= 0);
    if (kept.length < others.length) this.keep(new Set([session, ...kept]));
  }
}
