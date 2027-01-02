// What a row does: it opens what it names, and has a menu.
import { toNative } from '@shared/paths';
import { copyText } from '../../clipboard';
import { t } from '../../i18n/en';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import type { MenuItem } from '../../menu-model';
import { useApp } from '../../store';
import { openFileAt } from '../files';
import { goThere } from '../there';
import type { Row } from './list';
import { folderOf, mentionsOf } from './lists';

/** A page in the person's browser, through main, which checks its address; a file in the editor, at the line it was named with last. */
export function openRow(terminalId: string, row: Row, side = false): void {
  if (row.url !== undefined) { void window.atelier.openUrl(row.url).catch(() => {}); return; }
  void openFileAt(row.path!, folderOf(row.path!, terminalId), row.line, side ? 'side' : undefined);
  // It may have gone since it was listed.
  mentionsOf(terminalId).check(row);
}

/** `at`: one of its mentions, which was asked about; else the last one. */
export function rowMenu(terminalId: string, row: Row, at = row.mentions[0]): MenuItem[] {
  const file = row.url === undefined;
  return [
    { id: 'open', label: file ? t.menu.open : tc.menu.openLink, ...(file ? {} : { icon: 'externalLink' as const }), disabled: row.gone, run: () => openRow(terminalId, row) },
    // A window of its own has no panes.
    ...(file && !useApp.getState().popout ? [{ id: 'open-to-side', label: t.menu.openToSide, icon: 'split' as const, hint: kbd('⌘⏎'), disabled: row.gone, run: () => openRow(terminalId, row, true) }] : []),
    'sep',
    { id: 'copy', label: file ? tc.menu.copyPath : tc.menu.copyLink, icon: 'copy', run: () => void copyText(file ? toNative(row.path!) : row.url!) },
    ...(at ? [{ id: 'show-in-chat', label: tc.mentioned.show, icon: 'comment' as const, run: () => goThere(terminalId, at) }] : [])
  ];
}
