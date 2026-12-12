// The window's folders' strings: loaded with the Files sections, the drop question and their menus rather than with
// en.ts, so a window with one folder pays nothing for them. Same rules as en.ts: written for macOS, in Windows' words
// there.
import type { AddRefusal } from '@shared/folders';
import { currentPlatform } from '@shared/platform';
import { localize } from '@shared/windows-words';
import { t } from './i18n/en';

const strings = {
  ...t.winFolders,
  remove: 'Remove Folder from Window…',
  findIn: 'Find in Folder…',
  ownWindow: 'Open in Its Own Window',
  color: 'Color',
  added: (name: string) => `Added “${name}” to this window`,
  absorbed: (name: string, inner: string) => `Adds “${name}”, which holds “${inner}”`,
  removed: (name: string) => `Removed “${name}” from this window`,
  missing: 'missing',
  missingTip: 'This folder is not on the disk now (an unplugged drive, or it was moved).',
  sectionMenu: (name: string) => `Actions for ${name}`,
  fold: (name: string) => `Fold ${name}`,
  unfold: (name: string) => `Unfold ${name}`,
  refused: {
    'inside-window': 'Already in this window',
    'holds-primary': 'Holds this window\'s folder: open it in its own window instead',
    'in-git': 'Can\'t add this folder: it is inside a repository\'s .git',
    'disk-root': 'Can\'t add a whole disk',
    home: 'Can\'t add your home folder',
    'not-a-folder': 'Can\'t add this folder',
    'too-many': 'Can\'t add more folders to this window'
  } satisfies Record<AddRefusal, string>,
  window: {
    title: 'Folders in This Window',
    tag: 'Window\'s folder',
    add: 'Add Folder…',
    chipLabel: (extras: number) => `Folders in This Window: ${extras + 1}`
  },
  removeAsk: {
    title: (name: string) => `Remove “${name}” from this window?`,
    inUse: 'In use here:',
    sessions: (n: number) => (n === 1 ? '1 session' : `${n} sessions`),
    terminals: (n: number) => (n === 1 ? '1 terminal' : `${n} terminals`),
    places: (n: number) => (n === 1 ? '1 workspace starting here' : `${n} workspaces starting here`),
    files: (n: number) => (n === 1 ? '1 open file' : `${n} open files`),
    unsaved: (n: number) => `${n} unsaved`,
    more: (n: number) => `+${n}`,
    resume: 'Stopped sessions stay under Resume.',
    move: 'Move to Its Own Window',
    moveLater: 'Moving what uses a folder to another window isn\'t available yet',
    stop: 'Stop and Remove'
  },
  drop: {
    title: (name: string) => `Add “${name}” to this window?`,
    body: (window: string) => `Its files, sessions and repositories show here next to ${window}.`,
    own: 'Open in Its Own Window',
    add: 'Add to Window'
  }
};

/** Windows names its own places and tools. macOS: as written. */
export const tf = currentPlatform() === 'win32' ? localize(strings) : strings;
