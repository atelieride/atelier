// The chat's strings, loaded with its lazy chunks rather than with en.ts: the live demo's first paint has no room for
// them. Same rules as en.ts: written for macOS, short, sentence case.
export const tchat = {
  chat: 'Chat',
  terminal: 'Terminal',
  /** The switch in the session bar, and its two sides' tips. */
  faces: 'Show this session as',
  chatTip: (keys: string) => `The conversation, formatted  ${keys}`,
  terminalTip: (keys: string) => `Claude Code itself  ${keys}`,
  region: 'Conversation',
  showChat: 'Show chat',
  showTerminal: 'Show terminal',
  /** The chat's view crashed: the terminal took its place. */
  broke: 'The chat stopped working. The terminal has the whole session.',
  empty: 'No messages yet',
  emptyHint: 'What you and Claude write appears here'
};
