/**
 * An event for the e2e's fake Claude (tests/e2e/fake-claude.pl), as it goes into its terminal. Typed out, it would be
 * a person's typing to all that looks for that: what the chat types there at that moment gives way to it.
 */
export const fakeEvent = (what: string): string => `\x1b]ev:${what}\x07\n`;
