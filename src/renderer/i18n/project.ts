// The Project Settings sheet's words, apart from en.ts so they load with it (lazy) and stay out of the live demo's first
// paint. The commands' names and the note in Settings stay in en.ts.
export const tp = {
  title: 'Project settings',
  close: 'Close',
  /** The first choice of every entry: the app's own setting, with what it is now. */
  app: (value: string) => `App setting · ${value}`,
  account: 'Claude account',
  accountHint: 'New sessions here start with it.',
  theme: 'Theme',
  themeHint: 'What this project’s windows wear.',
  model: 'Model for new sessions',
  modelHint: 'Past conversations resumed here use it too.',
  worktree: 'Own worktree for new sessions',
  worktreeHint: 'A git worktree and a new branch for each session.',
  setUp: 'Set up a worktree with',
  setUpHint: 'Runs in a new worktree before Claude, which starts only if it went well.',
  setUpExample: 'npm ci',
  note: 'Kept in Atelier on this computer, never in the project’s files.'
};
