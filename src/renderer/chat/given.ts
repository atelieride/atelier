// What a person gives the chat's field that is no text: pasted, dropped, or chosen. A picture goes with the message, any
// other file is named in it. In a line for the shell each of them is a path.
import { MAX_PICTURES, type Picture } from '@shared/chat/pending';
import { isCleanAbsPath, toCanonical } from '@shared/paths';
import { profileShellKind } from '@shared/shell-kind';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { mentionOf as written } from '../mention';
import { useApp } from '../store';
import { dropText } from '../terminal/drop';
import { add } from './adding';
import { drafts } from './draft';
import { hereOf, mentionOf, placing } from './places';
import { asData, small } from './small';

/** `path`: as the system writes it; null: it is no file on this computer (a screenshot, a picture out of a web page). `file`: what is in it; null: main reads it. */
export interface Given { path: string | null; name: string; file: Blob | null }
interface OnDisk extends Given { path: string }

export const filesOf = (files: Iterable<File>): Given[] => [...files].map((file) => ({ path: window.atelier.pathForFile(file), name: file.name, file }));
/** A file of the window's own lists. */
export const rowOf = (path: string): Given => ({ path, name: path.slice(path.lastIndexOf('/') + 1), file: null });

/** Those Claude Code takes for one. */
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;
/** What a picture that never had a name comes with. */
const NAMELESS = 'image.png';

/** Null: it has no path that Claude Code would read a picture at. */
function onDisk(g: Given): OnDisk | null {
  const path = g.path && toCanonical(g.path);
  return !path || (PICTURE.test(g.name) && (!isCleanAbsPath(path) || path.includes('\\'))) ? null : { ...g, path };
}

/** It becomes a file of Atelier's. Null: it can't, and it is said. */
async function kept(id: string, g: Given): Promise<OnDisk | null> {
  const file = g.file ?? (g.path && await read(g.path)) ?? null;
  const its = file && await file.arrayBuffer().then((all) => window.atelier.chat.keepPicture(id, new Uint8Array(all))).catch(() => null);
  if (its && 'path' in its) return { path: its.path, name: g.name === NAMELESS ? tc.field.picture : g.name, file };
  useApp.getState().showToast(its ? t.imageTooLarge : tc.field.noPicture);
  return null;
}

/** Puts them in what is being written there, in this order. */
export function give(id: string, all: readonly Given[]): void {
  const its = all.map(onDisk);
  if (its.includes(null)) drafts.expects(id, Promise.all(all.map((g, i) => its[i] ?? kept(id, g))).then((them) => put(id, them.filter((g) => g !== null))));
  else put(id, its as OnDisk[]);
}

function put(id: string, all: readonly OnDisk[]): void {
  const { shell } = drafts.get(id), isPicture = ({ path }: OnDisk): boolean => !shell && PICTURE.test(path), others = all.filter((g) => !isPicture(g)).map((g) => g.path);
  attach(id, all.filter(isPicture));
  if (others.length > 0) add(id, shell ? quoted(id, others) : others.map((path) => mention(id, path)).join(''), 'line');
}

function mention(id: string, path: string): string {
  const here = hereOf(id, useApp.getState()), place = here && placing(here, true)(path, false);
  return place ? mentionOf(place, here) : written(path);
}
const quoted = (id: string, paths: string[]): string => dropText(paths, profileShellKind(useApp.getState().terminals.find((x) => x.id === id)?.profile));

/** The pictures themselves, by their paths, for as long as one of the drafts has them. */
const files = new Map<string, Blob>();

function attach(id: string, all: readonly OnDisk[]): void {
  const { images } = drafts.get(id), had = new Set(images.map((i) => i.path)), its = all.filter(({ path }) => !had.has(path) && had.add(path)), fit = its.slice(0, Math.max(0, MAX_PICTURES - images.length));
  if (fit.length < its.length) useApp.getState().showToast(tc.field.tooMany);
  if (fit.length > 0) drafts.set(id, { images: [...images, ...fit.map(({ path, name }): Picture => ({ path, name, thumb: null }))] });
  const there = new Set(drafts.all().flatMap((d) => d.images.map((i) => i.path)));
  for (const path of files.keys()) if (!there.has(path)) files.delete(path);
  for (const g of fit) void draw(id, g);
}

/** How it looks comes when it is drawn. */
async function draw(id: string, { path, file }: OnDisk): Promise<void> {
  const its = file ?? await read(path);
  if (!its) return;
  files.set(path, its);
  const thumb = await small(its);
  drafts.set(id, { images: drafts.get(id).images.map((i) => (i.path === path ? { ...i, thumb } : i)) });
}

async function read(path: string): Promise<Blob | null> {
  const its = await window.atelier.files.readImage(path).catch(() => null);
  if (its?.kind !== 'image') return null;
  const all = atob(its.data), bytes = new Uint8Array(all.length);
  for (let i = 0; i < all.length; i++) bytes[i] = all.charCodeAt(i);
  return new Blob([bytes], { type: its.mime });
}

/** For an image to show it: as large as it is, or as small as it was drawn. Null: neither can be. */
export async function looksOf({ path, thumb }: Picture): Promise<string | null> {
  const its = files.get(path);
  return (its && await asData(its).catch(() => null)) ?? thumb;
}
