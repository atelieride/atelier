// Which sessions show their chat in place of their terminal: terminal ids, saved in localStorage like the pins, the same
// for a project's window and its pop-outs.

export type Face = 'terminal' | 'chat';

export const KEY = 'atelier.chat.faces';
/** Terminals come and go: the ones chosen longest ago are forgotten past this many. */
export const MAX_FACES = 200;

/** From the saved value (whatever it contains) to terminal ids. */
export function parseFaces(raw: string | null): string[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
  } catch { return []; }
}

export function loadFaces(): string[] {
  try { return parseFaces(localStorage.getItem(KEY)); } catch { return []; }
}

/** Saves the choices; false when storage refused them (full, or none at all): they hold in this window only. */
export function saveFaces(ids: string[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(ids)); return true; } catch { return false; }
}

/** `id` shows `face`: the terminals that show their chat, the last one chosen at the end. The same list when nothing changes. */
export function withFace(ids: string[], id: string, face: Face): string[] {
  if (face === 'terminal' && !ids.includes(id)) return ids;
  const rest = ids.filter((x) => x !== id);
  return face === 'chat' ? [...rest, id].slice(-MAX_FACES) : rest;
}

/** A resumed session is a new terminal: its face moves to the new id. */
export function relinkFace(ids: string[], from: string, to: string): string[] {
  const i = ids.indexOf(from);
  if (i < 0 || from === to) return ids;
  return ids.map((x, j) => (j === i ? to : x)).filter((x, j) => x !== to || j === i);
}
