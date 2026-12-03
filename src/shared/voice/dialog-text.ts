// A voice dialog's words as one text, for the voice, the brain and the view alike: a module of its own, so the window
// gets it without the router and its word lists.

/** The dialog's words as the screen shows them: its title, then its question. */
export function dialogText(dialog: { title: string; question?: string }): string {
  return dialog.question === undefined ? dialog.title : `${dialog.title}\n${dialog.question}`;
}
