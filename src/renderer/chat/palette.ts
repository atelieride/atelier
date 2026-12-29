// The terminal's colors, by the names the output's reader gives them. Pure.
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const LEVELS = [0, 95, 135, 175, 215, 255];
const hex = (...rgb: number[]) => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;

/** A CSS color: the theme's own for the first sixteen, as the terminal has them. */
export function colorOf(name: string): string {
  if (name.startsWith('#')) return name;
  const bright = name.startsWith('bright-'), at = NAMES.indexOf(bright ? name.slice(7) : name);
  if (at >= 0) return `var(--ansi-${bright ? at + 8 : at})`;
  const n = Number(name) - 16;
  if (n >= 216) { const grey = 8 + (n - 216) * 10; return hex(grey, grey, grey); }
  return hex(LEVELS[Math.floor(n / 36)]!, LEVELS[Math.floor(n / 6) % 6]!, LEVELS[n % 6]!);
}
