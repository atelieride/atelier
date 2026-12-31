// What the chat types to a Claude that has no bridge, or one whose bridge only tells: its screen is all there is to go by,
// as it is for a phone. Every key goes right after a read that shows it is safe, and nothing waits here.
import { waitKind } from '@shared/session-view';
import { commandOf, folds, prepared, undirected } from '@shared/chat/text';
import { claudeWorking, promptHolds, promptState, readDialog } from '../remote/dialog';
import type { SessionControl } from '../session-control/control';
import { ANSWER_FIRST, NO_PROMPT, TYPED, type Refusal } from '../session-control/host';
import { IMAGE_NOT_REACHED, sessionOf, waits, WORKING } from '../session-control/outbox';
import { ESC, NOT_WORKING, typedLately, typeStop } from '../session-control/typing';
import { LOOK_MS, not, pause, URGENT_MS, type Not, type Shut } from './hand';
import { isCalledOff, isWaiting } from './limit';
import { NEXT } from './mode';
import type { Unseen } from './pending';

/** Its screen can't be read. */
const UNREAD: Refusal = { code: 'failed', message: 'The terminal can\'t be read.' };
/** Words that end Claude Code. */
const LEAVES = /^(?:exit|quit|:w?q!?)$/;

/** Two Esc closer than this clear what is written in Claude's box, or open its menu. */
const APART_MS = 1000;
/** So long after a key of the person's, the screen shows what came of it. */
const QUIET_MS = 300;

export function unseen(control: () => SessionControl): Unseen {
  /** The last Esc that went. */
  let last: { id: string; at: number } | null = null;
  const shut = (c: SessionControl, id: string, r: Refusal): Shut | 'busy' => {
    if (r === ANSWER_FIRST) return waitKind(c.host.terminal(id)?.session ?? null) === null ? 'menu' : 'request';
    if (r === NO_PROMPT) return 'menu';
    if (r === UNREAD) return 'silent';
    return r.code === 'not-found' || r.code === 'invalid' ? 'gone' : 'busy';
  };
  const because = (c: SessionControl, id: string, r: Refusal): Shut | 'busy' | 'draft' => (r === TYPED ? 'draft' : shut(c, id, r));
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
      if (as === 'shell' && images.length > 0) return not('pictures');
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
    // Whoever types there, a person's own stop waits for them only so long.
    async stop(id) {
      const c = control(), from = Date.now();
      for (; typedLately(c, id, QUIET_MS); await pause(LOOK_MS)) if (Date.now() - from >= URGENT_MS) return not('busy');
      const r = await c.typing(id, 'a stop', async (type) => {
        if (last?.id === id) await pause(last.at + APART_MS - Date.now());
        const is = await typeStop({ host: c.host, terms: c.terms, timing: c.timing, alive: () => true }, id, type, { typed: true, quietMs: QUIET_MS });
        if (!is) last = { id, at: Date.now() };
        return is;
      }, () => UNREAD, URGENT_MS);
      return r ? not(r === NOT_WORKING ? 'idle' : because(c, id, r)) : { ok: true };
    },
    async next(id) {
      const c = control();
      if (typedLately(c, id)) return not('busy');
      const r = await c.typing(id, 'the next mode', async (type) => {
        const view = await c.terms.screenView(id), t = sessionOf(c.host, id);
        if ('code' in t) return t;
        if (waits(c.host, t)) return ANSWER_FIRST;
        // Nor where something else has it, drawn and told by nobody.
        if (promptState(view) === 'none') return NO_PROMPT;
        type(NEXT);
        return null;
      }, () => UNREAD);
      return r ? not(shut(c, id, r)) : { ok: true };
    },
    async unwait(id) {
      const c = control();
      if (typedLately(c, id)) return not('busy');
      const r = await c.typing(id, 'a wait called off', async (type) => {
        const view = await c.terms.screenView(id), t = sessionOf(c.host, id);
        if ('code' in t) return t;
        if (waits(c.host, t) || readDialog(view, null)) return ANSWER_FIRST;
        if (claudeWorking(view) || !isWaiting(view.lines)) return NOT_WORKING;
        // The Esc would be the draft's.
        if (promptState(view) !== 'empty' || typedLately(c, id)) return TYPED;
        type(ESC);
        return await isCalledOff(() => c.terms.screenView(id)) ? null : UNREAD;
      }, () => UNREAD);
      return r ? not(r === NOT_WORKING ? 'idle' : because(c, id, r)) : { ok: true };
    }
  };
}
