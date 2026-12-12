// Moving a Claude session, a workspace or an activity to another window: the target's question, the toasts and the
// refusals. Loaded with the first such move or question rather than with en.ts. Same rules as en.ts: written for macOS,
// in Windows' words there.
import type { MoveRefusal } from '@shared/move-parcel';
import { currentPlatform } from '@shared/platform';
import { localize } from '@shared/windows-words';
import { t } from './i18n/en';

const n = (k: number, one: string, many: string) => (k === 1 ? `1 ${one}` : `${k} ${many}`);

const strings = {
  ask: {
    title: (name: string) => `Move “${name}” to this window?`,
    from: (window: string) => `From ${window}`,
    turnsOn: 'Turns on workspaces in this window',
    sessions: (k: number) => (k === 1 ? '1 Claude session: it keeps running, nothing restarts' : `${k} Claude sessions: they keep running, nothing restarts`),
    others: (terminals: number, files: number, split: boolean) => {
      const parts = [terminals ? n(terminals, 'terminal', 'terminals') : '', files ? n(files, 'file tab', 'file tabs') : ''].filter(Boolean).join(' and ');
      if (!parts) return split ? 'In their split' : '';
      return split ? `${parts}, with their split` : parts;
    },
    adds: (name: string) => `Adds the folder ${name}`,
    addsWhy: 'Files, Find, Source Control and Changes here will show it.',
    cancel: 'Cancel',
    move: 'Move'
  },
  arrived: (name: string, window: string) => `Moved “${name}” here from ${window}`,
  /** Remove › Move to …: done, to that window or the folder's own. */
  movedOut: (name: string, window: string | null) => (window ? `Moved what used “${name}” to “${window}”` : `Moved what used “${name}” to its own window`),
  moveBack: 'Move Back',
  failed: (name: string) => `Couldn’t move “${name}” to that window.`,
  refusal: (why: MoveRefusal): string => {
    switch (why.reason) {
      case 'session-folder': return `“${why.session}” works in ${why.folder}, which that window doesn’t have.`;
      case 'starting': return `“${why.session}” is still starting. Move it once it’s ready.`;
      case 'unsaved': return `Save “${why.file}” first, then move it.`;
      case 'popout': return 'Move its pop-out windows back first.';
      case 'limit': return why.what === 'workspaces' ? 'That window has as many workspaces as it can hold.' : 'That workspace has as many activities as it can hold.';
      case 'holds-primary': return `“${why.folder}” holds that window’s folder: open it in its own window instead.`;
      case 'absorbs': return `“${why.folder}” holds “${why.inner}”, a folder that window has already.`;
      case 'add': return why.refusal === 'too-many' ? 'That window has as many folders as it can hold.' : `That window can’t add “${why.folder}”.`;
      case 'pending': return t.moveWin.pending;
    }
  }
};

/** Windows names its own places and tools. macOS: as written. */
export const tm = currentPlatform() === 'win32' ? localize(strings) : strings;
