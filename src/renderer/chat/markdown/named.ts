// What a piece of code in a line names: a file, a color. Whether the file is there is for who draws it to ask.
import { languageFor } from '@shared/languages';
import { pathStyle, type PathStyle } from '@shared/platform';

/** Its line, as people and programs write it: `:12`, `:12:4`, `:12-20`, `#L12-L20`. */
const PLACE = /(?::(\d{1,7})(?:[-–]\d+|:\d+)?|#L(\d{1,7})(?:-L?\d+)?)$/;
/** Names, one in another; the first has no blanks in it, or a command would pass for a file. */
const PATH = /^(?:~\/|\.{1,2}\/|\/)?(?:[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*\/(?:[^/\\:*?"'<>|`=,;\n]+\/)*[^/\\:*?"'<>|`=,;\n]+|[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*)$/;
const PATH_WIN32 = /^(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\\/])?(?:[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*[\\/](?:[^/\\:*?"'<>|`=,;\n]+[\\/])*[^/\\:*?"'<>|`=,;\n]+|[^\s/\\:*?"'<>|`$=,;-][^\s/\\:*?"'<>|`=,;]*)$/;
const PLAIN_NAME = /^(?:(?:Docker|Make|Gem|Rake|Proc|Just|Brew|Pod)file[\w.-]*|LICENSE|README|CHANGELOG|NOTICE|CODEOWNERS)$/;
/** Files with no language of their own that people name all the same. */
const OTHER = /\.(?:txt|log|csv|tsv|lock|pdf|png|jpe?g|gif|webp|avif|svg|ico|mp4|mov|webm|mp3|wav|zip|gz|plist|icns|map|snap|local|example)$/i;

export function fileIn(code: string, style: PathStyle = pathStyle()): { path: string; line: number | null; said: string } | null {
  if (code.length > 300) return null;
  const m = PLACE.exec(code), path = m ? code.slice(0, m.index) : code;
  if (!(style === 'win32' ? PATH_WIN32 : PATH).test(path)) return null;
  const name = path.split(/[\\/]/).at(-1)!, inFolder = name.length < path.length;
  if (/^v?\d+(?:\.\d+)*$/.test(name) || /^www\./i.test(path)) return null;
  // `user.name` alone is a word of a program; `src/user.name` is a file.
  if (!PLAIN_NAME.test(name) && !(inFolder ? /[^.]\.[A-Za-z\d]{1,10}$|^\.\w[\w.-]*$/.test(name) : /^\.\w[\w.-]*$/.test(name) || languageFor(name) !== null || OTHER.test(name))) return null;
  return { path, line: m ? Number(m[1] ?? m[2]) : null, said: m?.[0] ?? '' };
}

/** Only numbers and their units: a name, an address or another function in it would ask the page for something. */
const COLOR = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.+-][\d\s.,%/+-]*(?:deg|rad|turn|grad)?[\d\s.,%/+-]*\)$/i;

export function colorIn(code: string): string | null {
  if (COLOR.test(code)) return code;
  // #1234 is an issue.
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(code) && !/^#\d{3,4}$/.test(code) ? code : null;
}
