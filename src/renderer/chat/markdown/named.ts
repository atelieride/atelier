// What a piece of code in a line names: a file, a color. Whether the file is there is for who draws it to ask.
import { languageFor } from '@shared/languages';
import { isAbsPath } from '@shared/paths';
import { pathStyle, type PathStyle } from '@shared/platform';

/** Its line, as people and programs write it: `:12`, `:12:4`, `:12-20`, `#L12-L20`. */
const PLACE = /(?::(\d{1,7})(?:[-–]\d+|:\d+)?|#L(\d{1,7})(?:-L?\d+)?)$/;
/** Names, one in another; the first has no blanks in it, or a command would pass for a file. */
const PATH = /^(?:~\/|\.{1,2}\/|\/)?(?:[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*\/(?:[^/\\:*?"'<>|`=,;\n]+\/)*[^/\\:*?"'<>|`=,;\n]+|[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*)$/;
const PATH_WIN32 = /^(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\\/])?(?:[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*[\\/](?:[^/\\:*?"'<>|`=,;\n]+[\\/])*[^/\\:*?"'<>|`=,;\n]+|[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*)$/;
const PLAIN_NAME = /^(?:(?:Docker|Make|Gem|Rake|Proc|Just|Brew|Pod)file[\w.-]*|LICENSE|README|CHANGELOG|NOTICE|CODEOWNERS)$/;
/** Files with no language of their own that people name all the same. */
const OTHER = /\.(?:txt|log|csv|tsv|lock|pdf|png|jpe?g|gif|webp|avif|svg|ico|mp4|mov|webm|mp3|wav|zip|gz|plist|icns|map|snap|local|example)$/i;

/** The address of a file of this computer, `file:///tmp/a.ts`, as its path, still written as an address is; any other as it is. */
export function fromUrl(url: string, style: PathStyle = pathStyle()): string {
  const path = /^\s*file:\/\/(?:localhost)?(\/[^]*)$/i.exec(url)?.[1];
  return path === undefined ? url : style === 'win32' ? path.replace(/^\/(?=[a-z]:)/i, '') : path;
}

/** `said`: its line, as it is written after it. */
export function fileIn(code: string, style: PathStyle = pathStyle()): { path: string; line: number | null; said: string } | null {
  if (code.length > 300) return null;
  const m = PLACE.exec(code), as = m ? code.slice(0, m.index) : code, from = fromUrl(as, style);
  let path = from;
  if (from !== as) try { path = decodeURIComponent(from); } catch { return null; }
  if (!(style === 'win32' ? PATH_WIN32 : PATH).test(path)) return null;
  const name = path.split(/[\\/]/).at(-1)!, inFolder = name.length < path.length;
  if (/^v?\d+(?:\.\d+)*$/.test(name) || /^www\./i.test(path)) return null;
  // `user.name` alone is a word of a program; `src/user.name` is a file.
  if (!PLAIN_NAME.test(name) && !(inFolder ? /[^.]\.[A-Za-z\d]{1,10}$|^\.\w[\w.-]*$/.test(name) : /^\.\w[\w.-]*$/.test(name) || languageFor(name) !== null || OTHER.test(name))) return null;
  return { path, line: m ? Number(m[1] ?? m[2]) : null, said: m?.[0] ?? '' };
}

/** Where the files of a Mac are: a path that begins elsewhere, `/api/users.json`, is more often a page of a site. */
const ON_MAC = /^\/(?:Users|Volumes|Applications|Library|System|private|tmp|var|etc|opt|usr)\//;
/** Whether a path says by itself where on this computer its file is, whatever folder it is read from. */
export function awayFrom(path: string, style: PathStyle = pathStyle()): boolean {
  return /^~[\\/]/.test(path) || (style === 'win32' ? isAbsPath(path, style) : ON_MAC.test(path));
}

/** What tells a command from a path with blanks in it, where its program comes by its whole path: its place, its kind, what it is given. */
const RUN = /[\\/]s?bin[\\/].*\s|\.(?:sh|zsh|bash|py|rb|pl|js|mjs|ts|exe|cmd|bat|ps1)\s|\s--?\w|\s--\s/i;
/** `/usr/local/bin/node server.js`: a program, and what it is run on. */
export const isRun = (path: string): boolean => RUN.test(path);

const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|deg|rad|turn|grad)?`;
/** Three numbers with their units, and how much is seen through: a name, an address or another function in it would ask the page for something. */
const COLOR = new RegExp(String.raw`^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*${NUMBER}(?:(?:\s*,\s*|\s+)${NUMBER}){2}(?:\s*[,/]\s*${NUMBER})?\s*\)$`, 'i');
/** The words that can be written with the letters of a color: `#add` is a place in a page. */
const WORDS = /^#(?:ace|add|bad|bed|bee|cab|dab|dad|ebb|fab|fad|fed|fee|aced|babe|bade|bead|beef|cafe|cede|dead|deaf|deed|face|fade|feed|accede|beaded|bedded|decade|deface|efface|facade)$/i;

export function colorIn(code: string): string | null {
  if (COLOR.test(code)) return code;
  // #1234 is an issue.
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(code) && !/^#\d{3,4}$/.test(code) && !WORDS.test(code) ? code : null;
}
