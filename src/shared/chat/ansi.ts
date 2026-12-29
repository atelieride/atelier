// The output of a command as a terminal shows it: lines of pieces of text, each with its look. Colors are names of the
// palette, or values. A line written over (a progress bar) is as it was left; what is no text and no look is left out.
// Pure.

export interface Span {
  text: string;
  /** 'red', 'bright-red'…, a number of the 256 colors ('16' to '255'), or '#rrggbb'. */
  fg?: string;
  bg?: string;
  bold?: true;
  dim?: true;
  italic?: true;
  under?: true;
  strike?: true;
  inverse?: true;
}
type Look = Omit<Span, 'text'>;
/** One place of a line: a character, or null under the second half of a wide one. */
interface Cell { t: string; look: Look; key: string; wide: boolean }

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const palette = (n: number): string | undefined => (n < 8 ? NAMES[n] : n < 16 ? `bright-${NAMES[n - 8]}` : n < 256 ? String(n) : undefined);
const hex = (rgb: number[]) => (rgb.length === 3 && rgb.every((n) => n >= 0 && n < 256) ? `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}` : undefined);

/** A color given by several numbers: `5;n` or `2;r;g;b`, and how many of them it took. */
function colorOf(p: number[]): { color: string | undefined; took: number } {
  if (p[0] === 5) return { color: palette(p[1] ?? -1), took: 2 };
  if (p[0] === 2) return { color: hex(p.slice(1, 4)), took: 4 };
  return { color: undefined, took: 0 };
}

const FLAGS: Record<number, keyof Look> = { 1: 'bold', 2: 'dim', 3: 'italic', 4: 'under', 7: 'inverse', 9: 'strike', 21: 'under' };
const ENDS: Record<number, (keyof Look)[]> = { 22: ['bold', 'dim'], 23: ['italic'], 24: ['under'], 27: ['inverse'], 29: ['strike'], 39: ['fg'], 49: ['bg'] };

/** The look after a `CSI … m`. */
function looked(was: Look, params: string): Look {
  const look: Look = { ...was };
  const set = (k: 'fg' | 'bg', color: string | undefined) => { if (color) look[k] = color; };
  const parts = params.split(';');
  for (let i = 0; i < parts.length; i++) {
    const sub = parts[i]!.split(':').map((s) => (s === '' ? 0 : Number(s)));
    const n = sub[0]!;
    if (n === 0) for (const k of Object.keys(look) as (keyof Look)[]) delete look[k];
    else if (n === 38 || n === 48) {
      const k = n === 38 ? 'fg' : 'bg';
      // With colons its numbers are all here, a color space's before the values it may have.
      if (sub.length > 1) set(k, colorOf(sub[1] === 2 && sub.length > 5 ? [2, ...sub.slice(3)] : sub.slice(1)).color);
      else { const { color, took } = colorOf(parts.slice(i + 1, i + 5).map(Number)); set(k, color); i += took; }
    } else if (n === 4 && sub[1] === 0) delete look.under;
    else if (FLAGS[n]) (look as Record<string, unknown>)[FLAGS[n]] = true;
    else if (ENDS[n]) for (const k of ENDS[n]) delete look[k];
    else if (n >= 30 && n < 38) look.fg = NAMES[n - 30]!;
    else if (n >= 40 && n < 48) look.bg = NAMES[n - 40]!;
    else if (n >= 90 && n < 98) look.fg = `bright-${NAMES[n - 90]}`;
    else if (n >= 100 && n < 108) look.bg = `bright-${NAMES[n - 100]}`;
  }
  return look;
}

/** One code after ESC: `CSI params final`, a string closed by BEL or ST (or never), or a short one. */
// eslint-disable-next-line no-control-regex
const CODE = /\x1b(?:\[([0-?]*)[ -/]*([@-~])|[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\|$)|\[[0-?]*[ -/]*$|[ -/]*[0-~]?)/y;
/** Text up to the next thing that isn't. */
// eslint-disable-next-line no-control-regex
const RUN = /[^\x00-\x1f\x7f-\x9f]+/y;
// eslint-disable-next-line no-control-regex
const PLAIN = /^[^\x00-\x08\x0b-\x1f\x7f-\x9f\t]*$/;
const WIDE = /\p{Emoji_Presentation}|\ufe0f|[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{20000}-\u{3fffd}]/u;
const NONE: Look = {};
/** The farthest a code moves: further than any screen, near enough to cost nothing. */
const FAR = { x: 2000, y: 2000 };
let graphemes: Intl.Segmenter | null = null;
// eslint-disable-next-line no-control-regex
const charsOf = (s: string): Iterable<string> => (/^[\x20-\x7e]*$/.test(s) ? s : Array.from((graphemes ??= new Intl.Segmenter()).segment(s), (g) => g.segment));

export function ansiLines(text: string): Span[][] {
  const s = text.replace(/\r\n/g, '\n');
  if (PLAIN.test(s)) return trimmed(s.split('\n').map((l) => (l ? [{ text: l }] : [])));
  let rows: (Cell | null | undefined)[][] = [[]];
  let [x, y] = [0, 0];
  let look = NONE, key = '';
  const row = () => { while (rows.length <= y) rows.push([]); return rows[y]!; };
  /** Half of a wide character written over leaves a blank. */
  const free = (r: (Cell | null | undefined)[], at: number) => {
    if (r[at] === null && at > 0) r[at - 1] = undefined;
    if (r[at]?.wide) r[at + 1] = undefined;
  };
  const write = (t: string) => {
    const wide = t.length > 0 && t > '\u10ff' && WIDE.test(t);
    const r = row();
    free(r, x);
    if (wide) { free(r, x + 1); r[x + 1] = null; }
    r[x] = { t, look, key, wide };
    x += wide ? 2 : 1;
  };
  for (let i = 0; i < s.length;) {
    const c = s.charCodeAt(i);
    if (c === 0x1b) {
      CODE.lastIndex = i;
      const m = CODE.exec(s);
      i = m ? CODE.lastIndex : i + 1;
      const [, params = '', final] = m ?? [];
      if (!final) continue;
      const n = Number(params.split(';')[0]) || 0;
      const r = row();
      switch (final) {
        case 'm': if (/^[\d;:]*$/.test(params)) { look = looked(look, params); key = Object.keys(look).sort().map((k) => `${k}=${String(look[k as keyof Look])}`).join(); } break;
        case 'A': y = Math.max(0, y - (n || 1)); break;
        case 'B': y = Math.max(y, Math.min(y + (n || 1), FAR.y)); break;
        case 'C': x = Math.max(x, Math.min(x + (n || 1), FAR.x)); break;
        case 'D': x = Math.max(0, x - (n || 1)); break;
        case 'E': y = Math.max(y, Math.min(y + (n || 1), FAR.y)); x = 0; break;
        case 'F': y = Math.max(0, y - (n || 1)); x = 0; break;
        case 'G': x = Math.min(Math.max(0, n - 1), FAR.x); break;
        case 'K':
          if (n === 0) { free(r, x); r.length = Math.min(r.length, x); } else if (n === 1) for (let j = 0; j <= x; j++) { free(r, j); r[j] = undefined; } else r.length = 0;
          break;
        case 'J':
          if (n === 0) { free(r, x); r.length = Math.min(r.length, x); rows.length = y + 1; } else if (n >= 2) { rows = [[]]; x = y = 0; }
          break;
      }
      continue;
    }
    if (c === 0x0a) { y++; x = 0; row(); } else if (c === 0x0d) x = 0; else if (c === 0x08) x = Math.max(0, x - 1); else if (c === 0x09) x += 8 - (x % 8);
    RUN.lastIndex = i;
    if (!RUN.test(s)) { i++; continue; }
    for (const t of charsOf(s.slice(i, RUN.lastIndex))) write(t);
    i = RUN.lastIndex;
  }
  return trimmed(rows.map((r) => {
    const out: Span[] = [];
    let last: string | null = null;
    for (const cell of r) {
      if (cell === null) continue;
      const [t, k] = cell ? [cell.t, cell.key] : [' ', ''];
      if (k === last) out[out.length - 1]!.text += t; else out.push({ text: t, ...(cell?.look ?? NONE) });
      last = k;
    }
    return out;
  }));
}

function trimmed(lines: Span[][]): Span[][] {
  let n = lines.length;
  while (n > 0 && lines[n - 1]!.length === 0) n--;
  return n === lines.length ? lines : lines.slice(0, n);
}
