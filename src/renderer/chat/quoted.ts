// The paths in a line for the shell. Claude Code runs it itself: on Windows in Git Bash, or in PowerShell where it is set to
// or finds no other, whatever the terminal's own shell is. So each is written there in a way that both of them read.
import { toCanonical, toNative } from '@shared/paths';
import { pathStyle } from '@shared/platform';
import { dropText } from '../terminal/drop';

/** What ends single quotes, or is no plain letter in double ones: PowerShell takes the typographic ones for those too. */
const SINGLE = /['\u2018-\u201b]/, DOUBLE = /[$`\u201c-\u201e]/;

function quoted(path: string): string {
  const its = toNative(path);
  if (!SINGLE.test(its)) return `'${its}'`;
  // (Of two backslashes there Git Bash makes one.)
  if (!DOUBLE.test(its)) return `"${toCanonical(its)}"`;
  // No way is left that both read: that of Git Bash, which is the first Claude Code looks for.
  return `'${its.replaceAll("'", "'\\''")}'`;
}

/** With a blank after each. One that would end the line is left out, as in the terminal, whose way it is on the Mac. */
export function lineText(paths: string[]): string {
  return pathStyle() === 'win32' ? paths.filter((p) => !/[\x00-\x1f\x7f]/.test(p)).map((p) => `${quoted(p)} `).join('') : dropText(paths);
}
