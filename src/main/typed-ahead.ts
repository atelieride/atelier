// What was typed at a session while its Claude was coming back, typed into its prompt once a fresh read of the screen
// shows the prompt there and empty: never into a dialog Claude opens with, nor into the shell when it leaves again. An
// Enter goes only once the prompt shows the text it sends, as the prompts of the phones do.
import { NEW_LINE, isEnter, typedText } from '@shared/sleep';
import type { PromptState } from './remote/dialog';

/** What a read of the screen says. */
export interface PromptView {
  /** A dialog or a menu waits for an answer. */
  asks: boolean;
  prompt: PromptState;
  /** The prompt holds this text and nothing else. */
  holds(text: string): boolean;
}

export interface TypeAheadDeps {
  read(): Promise<PromptView>;
  /** The Claude that came back is still there. */
  there(): boolean;
  write(data: string): void;
}

/** Between two reads: the prompt is usually there at once; each read costs atelierd a screen. */
const LOOK_MS = [100, 150, 250, 400];
/** A Claude that shows no prompt and asks nothing for this long: what was typed is given back. */
const PROMPT_MS = 10_000;
/** The prompt shows what was typed within this long, or its Enter doesn't go. */
const SHOWN_MS = 3000;

const pause = (n: number) => new Promise<void>((r) => setTimeout(r, LOOK_MS[Math.min(n, LOOK_MS.length - 1)]));

/**
 * Types `typed`, taking out of it what went (what is typed meanwhile joins its end): empty when all of it is in the
 * prompt or sent, else what never got there. `asks` says when a dialog comes and goes: what is typed then answers it.
 */
export async function typeAhead(typed: string[], o: TypeAheadDeps, asks: (on: boolean) => void): Promise<void> {
  if (!await promptReady(o, asks)) return;
  while (typed.length > 0) {
    const text: string[] = [];
    while (typed.length > 0 && !isEnter(typed[0]!)) { const d = typed.shift()!; text.push(d); o.write(d); }
    if (typed.length === 0) return;
    const shown = await shows(typedText(text), o);
    if (!o.there()) return;
    typed.shift();
    if (shown) o.write('\r');
    // Its text stays in the prompt for someone to look at; what follows starts a line there, and sends nothing either.
    else { leaveUnsent(typed, o); return; }
  }
}

function leaveUnsent(typed: string[], o: TypeAheadDeps): void {
  while (typed.length > 0 && isEnter(typed.at(-1)!)) typed.pop();
  if (typed.length > 0) o.write(NEW_LINE);
  for (const d of typed.splice(0)) o.write(isEnter(d) ? NEW_LINE : d);
}

/** Resolves true once the prompt is there and empty; false when it never is. */
async function promptReady(o: TypeAheadDeps, asks: (on: boolean) => void): Promise<boolean> {
  let until = Date.now() + PROMPT_MS;
  for (let n = 0; ; n++) {
    const view = await o.read().catch(() => null);
    if (!view || !o.there()) return false;
    asks(view.asks);
    if (view.asks) until = Date.now() + PROMPT_MS;
    else if (view.prompt !== 'none') return view.prompt === 'empty';
    else if (Date.now() >= until) return false;
    await pause(n);
  }
}

async function shows(text: string, o: TypeAheadDeps): Promise<boolean> {
  const until = Date.now() + SHOWN_MS;
  for (let n = 0; ; n++) {
    await pause(n);
    const view = await o.read().catch(() => null);
    if (!view || !o.there() || view.asks) return false;
    if (view.holds(text)) return true;
    if (Date.now() >= until) return false;
  }
}
