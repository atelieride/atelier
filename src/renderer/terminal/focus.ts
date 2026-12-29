// Focus a terminal from modules that must not load xterm (the registry sets the real focuser at startup).
let focuser: (id: string) => void = () => {};

export function setTerminalFocuser(fn: (id: string) => void): void {
  focuser = fn;
}

/** What is in front of a terminal, which is hidden behind it: the keyboard meant for that one goes there. */
const covers = new Map<string, () => void>();

/** Returns its undo. */
export function coverTerminal(id: string, focus: () => void): () => void {
  covers.set(id, focus);
  return () => { if (covers.get(id) === focus) covers.delete(id); };
}

export function focusTerminal(id: string): void {
  (covers.get(id) ?? (() => focuser(id)))();
}

// Whether the program in front of a terminal enabled bracketed paste (Claude and zsh do); false until the registry says.
let pasteProbe: (id: string) => boolean = () => false;

export function setBracketedProbe(fn: (id: string) => boolean): void {
  pasteProbe = fn;
}

export function isBracketed(id: string): boolean {
  return pasteProbe(id);
}

// When a terminal last received output (ms since the epoch; 0: never, or not mounted). The registry sets it.
let outputProbe: (id: string) => number = () => 0;

export function setOutputProbe(fn: (id: string) => number): void {
  outputProbe = fn;
}

export function lastOutputAt(id: string): number {
  return outputProbe(id);
}
