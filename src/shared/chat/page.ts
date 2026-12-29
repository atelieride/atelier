// How a conversation is handed out, in turns: the same numbers for main, which reads them, and for the windows, which keep
// them.

/** What a window gets first. */
export const LAST = 40;
/** What comes before them, at a time. */
export const OLDER = 20;
/** At most, for a window that comes back to the middle of one. */
export const MOST = 300;
