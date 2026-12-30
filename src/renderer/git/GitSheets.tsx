// The git sheets: the store's one gitSheet at a time, mounted once in App. Nothing shows in Read-only (a sheet open when
// the setting changes goes away). They load once the window has drawn, never with the first paint: the first one that
// opens has the keyboard at once.
import { late, useAhead } from '../late';
import { useApp } from '../store';

const Sheet = late(() => import('./Sheets').then((m) => m.Sheet));

export function GitSheets() {
  const sheet = useApp((s) => s.gitSheet);
  const on = useApp((s) => s.settings.gitActions === 'on');
  useAhead(Sheet, on);
  return sheet && on ? <Sheet sheet={sheet} /> : null;
}
