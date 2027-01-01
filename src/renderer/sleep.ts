// Sleep and wake a Claude session: the store's slice. Choosing a sleeping session wakes it (store.ts: select); main does
// the rest, whoever types into one included.
import type { SleepRefusal } from '@shared/sleep';
import type { AppState } from './store';
import { chatFront } from './chat/slice';
import { t } from './i18n/en';

/**
 * Whether choosing a session wakes it: not one whose last wake failed, whose screen says why, nor one that shows its
 * chat, where all of it can be read as it is and writing wakes it.
 */
export function wakesWhenChosen(s: Pick<AppState, 'settings' | 'chatFaces' | 'terminals'>, id: string): boolean {
  const a = s.terminals.find((x) => x.id === id)?.asleep;
  return !!a && !a.waking && !a.failed && !chatFront(s, id);
}

export interface SleepSlice {
  /** What was typed for the sessions whose last wake came to nothing, by terminal: main keeps it for the next one. */
  keptText: Record<string, string>;
  /** Resumes the conversation in its terminal; nothing for a session awake, or on its way back. */
  wakeSession(id: string): void;
  /** Ends its processes, its row and tab where they are; a toast says why it can't. */
  sleepSession(id: string): void;
  /** Every session that can sleep and is on no screen; a toast says how many went. */
  sleepIdle(): void;
}

/** Main's or atelierd's own words, out of Electron's "Error invoking remote method…". */
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');

export function createSleepSlice(get: () => AppState): SleepSlice {
  const termOf = (id: string) => get().terminals.find((x) => x.id === id);
  return {
    keptText: {},
    wakeSession: (id) => {
      const a = termOf(id)?.asleep;
      // Main tells how it ends (sleep-notice.ts): to every way of waking one, typing and the phone included.
      if (a && !a.waking) void window.atelier.terminals.wake(id).catch(() => {});
    },
    sleepSession: (id) => {
      void window.atelier.terminals.sleep(id).catch((e: unknown) => {
        const why = t.sleep.refused[reasonOf(e) as SleepRefusal];
        // Asleep already is what was asked for.
        if (reasonOf(e) !== 'asleep') get().showToast(why ?? t.sleep.failed, undefined, why ? 'info' : undefined);
      });
    },
    sleepIdle: () => {
      void window.atelier.terminals.sleepIdle().then((n) => get().showToast(n > 0 ? t.sleep.slept(n) : t.sleep.noneIdle, undefined, 'info'), () => get().showToast(t.sleep.failed));
    }
  };
}
