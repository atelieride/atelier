// The git sheets: the store's one gitSheet at a time, mounted once in App. Nothing shows in Read-only (a sheet open when
// the setting changes goes away). They load when one opens, never with the first paint.
import { late } from '../late';
import { useApp } from '../store';

const Sheet = late(() => import('./Sheets').then((m) => m.Sheet));

export function GitSheets() {
  const sheet = useApp((s) => s.gitSheet);
  const on = useApp((s) => s.settings.gitActions === 'on');
  return sheet && on ? <Sheet sheet={sheet} /> : null;
}
