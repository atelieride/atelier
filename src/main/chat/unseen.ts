// What the chat types to a Claude that has no bridge, or one whose bridge only tells: its screen is all there is to go by,
// as it is for a phone. Every key goes right after a read that shows it is safe, and nothing waits here.
import { waitKind } from '@shared/session-view';
import { commandOf, folds, prepared, undirected } from '@shared/chat/text';
import { claudeWorking, promptHolds } from '../remote/dialog';
import type { SessionControl } from '../session-control/control';
import { ANSWER_FIRST, NO_PROMPT, TYPED, type Refusal } from '../session-control/host';
import { IMAGE_NOT_REACHED, WORKING } from '../session-control/outbox';
import { NOT_WORKING, typedLately, typeStop } from '../session-control/typing';
import { not, pause, type Not, type Shut } from './hand';
import type { Unseen } from './pending';

/** Its screen can't be read. */
const UNREAD: Refusal = { code: 'failed', message: 'The terminal can\'t be read.' };
/** Words that end Claude Code. */
const LEAVES = /^(?:exit|quit|:w?q!?)$/;

export function unseen(control: () => SessionControl): Unseen {
  const because = (c: SessionControl, id: string, r: Refusal): Shut | 'busy' | 'draft' => {
    if (r === ANSWER_FIRST) return waitKind(c.host.terminal(id)?.session ?? null) === null ? 'menu' : 'request';
    if (r === NO_PROMPT) return 'menu';
    if (r === TYPED) return 'draft';
    if (r === UNREAD) return 'silent';
    return r.code === 'not-found' || r.code === 'invalid' ? 'gone' : 'busy';
  };
  /**
   * After its Enter: it went in once the box let go of it, and didn't get it back. Known only when Claude is seen to work
   * on it, or a moment later: till then what rests there is the Claude from before it, and the next one would be typed
   * too soon.
   */
  const went = async ({ terms, timing }: SessionControl, id: string, its: string, pictures: number): Promise<{ ok: true } | Not<'typed' | 'unsure'>> => {
    const from = Date.now();
    for (let left: number | null = null; ; await pause(timing.chatMs)) {
      const view = await terms.screenView(id).catch(() => null), now = Date.now();
      if (!view) return not('unsure');
      if (promptHolds(view, its, pictures)) { if (now - from >= timing.enterCapMs) return not('typed'); continue; }
      left ??= now;
      if (claudeWorking(view) || now - left >= 2 * timing.enterMs) return { ok: true };
    }
  };
  return {
    async say(id, { text, as, images }) {
      const c = control(), its = prepared(undirected(text), as);
      // Whichever names it knows, Claude Code would take these for a command, and nothing would stop it. Not what it has a label for.
      if (as === 'words' && images.length === 0 && !folds(its) && (commandOf(its) || LEAVES.test(its.trim()))) return not('command');
      if (c.outbox.waiting(id) > 0 || typedLately(c, id)) return not('busy');
      let typed = false;
      const all = `${as === 'shell' ? '!' : ''}${its}`;
      const r = await c.typing(id, 'a message', (type) => c.outbox.type(id, all, images.map((path) => ({ path })), (key) => { typed = true; type(key); }, as === 'command'), () => UNREAD);
      if (!r) return went(c, id, all, images.length);
      if (r === WORKING) return not('working');
      if (r === IMAGE_NOT_REACHED) return not('image');
      const why = because(c, id, r);
      return not(typed && why !== 'gone' ? 'typed' : why);
    },
    async stop(id) {
      const c = control();
      if (typedLately(c, id)) return not('busy');
      const r = await c.typing(id, 'a stop', (type) => typeStop({ host: c.host, terms: c.terms, timing: c.timing, alive: () => true }, id, type), () => UNREAD);
      return r ? not(r === NOT_WORKING ? 'idle' : because(c, id, r)) : { ok: true };
    }
  };
}
