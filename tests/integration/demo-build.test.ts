import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { build, type Plugin } from 'vite';
import { beforeAll, describe, expect, test } from 'vitest';
import { demoConfig, type DemoBuildStats } from '../../src/demo/compile/build';
import { BUILD_TIME_ONLY, graphViolations } from '../../src/demo/compile/guard';
import { SENSITIVE, SHOTS_ONLY, findBanned } from '../support/banned-strings';

// The website's live demo bundle: built here once with Vite's API into a temp folder, exactly
// as `npm run build:demo` builds it, then checked: nothing of main, the preload, atelierd or the build-time compiler;
// none of the state-detection functions (their output ships, never they); the first-paint budget; the page's CSP,
// noindex, manifest and licence notices; no sourcemaps and no comments.

// +3 KB for Find in Files: a result's file opened at its match (the store's action, the editor's hand-off to its module),
// and the send step limited to Claude sessions for its results.
// +5 KB for activities inside workspaces: the places model the store swaps views with (kept aside while off, read from a
// save), its strings, and the sidebar's activity group, menus and close confirm — off in the demo, but in its entry.
// +2 KB for the sidebar's own row order: the order model, the rows' reorder drag and caret, Move Up / Move Down.
// +4 KB for splits in both directions: the layout tree and its pixel layout, a strip per pane, dividers both ways,
// the commands in four directions and their strings.
// +1 KB for a session's artifacts: the background chip's count, the popover's Artifacts section, its menu and strings.
// +1 KB for an activity's own color (its pick and one-time conversion, Color › swatches) and Changes' ↓ that pulls.
// +1 KB for a project's color: its pick, the chip's Project Color › menu and command, the tint's styles and strings.
// +1 KB for a row's close question as a bubble beside it (its place, arrow, folding row) and a repository's counts
// that pull and push.
// +1 KB for Changes' Show › This activity and This session: the scope that follows the session in front, Show's list
// of choices and their notes.
// +1 KB of room for the chunk names, not for code: What's New's lazy chunk carries CHANGELOG.md, so its hash changes
// with every release's notes, and with it the names of the chunks the entry lists. Those names are random and compress
// poorly: one word of release notes moved the first paint by more than 100 bytes, enough to fail a budget met exactly.
// +1 KB for Remote Control: the wifi glyph on a session's row and bar, its URL check, the row's menu item and strings.
// +1 KB for iPhone access, off in the demo but in its entry: the store that follows main's status, the footer pill, the
// phone badges and the size note (their stylesheet, the phones' names, Settings › iPhone, the pairing sheet and what a
// window does for the phones load once access is on), a key pressed told apart from the terminal's own answers, the
// menu item, two glyphs, strings, and the names of those lazy chunks.
// +1 KB of room for the chunk names again: a one-character change in a module shared by several lazy chunks renamed
// all ninety of them, and the entry's list of names alone went 710 bytes heavier, past a budget met within 2 bytes.
// +2 KB for a new session's arrival: the dot's arc from the + to its row, the ring where it lands, the terminal's
// circular reveal, and the launch noted as where that navigation came from. The second KB is the chunk names again:
// a ten-byte change to the launch moved the first paint by 630 bytes.
// +1 KB for a pane split off: its content springing in from its side, the line it was split off on drawing, the pane's
// own background under it on its way, and the new pane told apart from a layout read back.
// +1 KB of room for the chunk names again: one more class in the waiting edge's selector moved the first paint by 218
// bytes, past a budget met within 79.
// +1 KB for twelve workspace colors instead of eight: four more tokens in every theme, the project color rules for
// them, their names and the pickers' order.
// +1 KB for two side containers: the arrangement of the six views between the Sidebar and the Second sidebar (its
// setting, the store's container-aware view actions), the views' roots both containers share, and the Second sidebar
// with its tab row — in the entry, since the Second sidebar is what draws Changes.
// +1 KB for moving views: the store's move, shift and reset actions with their Undo, and the views' context menu.
// +1 KB for the side containers' finish: Settings' Sidebar layout drawn with its section (a chunk of its own saved 160
// bytes, but its rows arrived late and pushed the rows under them down), its container heads and the keyboard kept on a
// row that moves; the tabs' badges in their accessible names; the views' menu icons; the Second sidebar's edge name.
// +1 KB for dragging a view's icon or tab between the sidebars: the press on an icon, a tab or a lone view's marked
// head, the carets the bar and the tab row draw, the drop strip, the store's drop, a touch rule, and the names of one
// more lazy chunk and its stylesheet. The drag itself (where a pointer lands among the drop zones, the chip) and its
// styles (chip, caret, glow, strip) come with the first press: 2.1 KB on their own. About 450 bytes over the first
// paint before it when measured, but the chunk names' random hashes and the identifiers the minifier renames move this
// entry by several hundred bytes either way: the rest of the KB is room for them.
// +3 KB for live dictation with Apple's recognizer: the engine kind and Apple's state in the status the demo's bridge
// answers, the controller's live path, the pill's pending slot and its styles, and Settings' engine and speech-model
// copy in en.ts; the rest is room for the chunk names.
// +1 KB for a diff's hunks found in one pass over its rows instead of a look back from each hunk (60 bytes in the
// entry, which draws Source Control's diffs), with the first paint 15 bytes under the budget before it; the rest is
// room for the chunk names.
// +2 KB for windows with more than one folder: the window's folders in the store, the chip a row, a result or a
// repository wears when it lives in an extra folder, Files' head button and the names of the chunks that load only
// with extra folders (Files' sections and their menu, the drop question); main's first paint was 1.2 KB under the
// budget before them, the rest is room for the chunk names.
// +1 KB for a right-click on a path in a terminal: the hovered link's Open, Reveal in Finder and Copy Path entries in
// the terminal's menu, and a right-click that no longer opens the link; 922 bytes over a first paint 382 bytes under
// the budget before them, chunk names included.
// +2 KB for sessions that sleep: the note over a sleeping session's last screen, its moon and lines in the rows, the
// tiles and the bar, Sleep in the menus and the palette, and what they say in en.ts; 2.1 KB over a first paint 0.5 KB
// under the budget before them.
// +1 KB for what the newer signals say: a request held up by a message being typed (its words in the row and the bar)
// and a session's effort in the model's tooltip; 48 bytes over the budget, the rest is room for the chunk names.
// +1 KB for Recap: the sheet's place in the store and the window, its line in the footer, its command, and the question
// it hands to Ask; 98 bytes over the budget, the rest is room for the chunk names (the sheet, its words and its styles
// load when it opens).
// +2 KB for a session's own worktree and Land: the switch's state in New Session, a worktree being set up in the rows and
// the bar, Land in Changes, the menus and the palette, and their words in en.ts; 1.2 KB over the budget (the row, the
// sheet, their words and their styles load when they open).
// +1 KB for the search in what was said: its rows in the resume: list and the asking behind them; 202 bytes over the
// budget, the rest is room for the chunk names (the conversations are read and searched in main).
// +1 KB for the chat in the live demo: its door in the bridge, what its sessions do in its words, its line in Things to
// try and the room that list makes for its field; 265 bytes over the budget, the rest is room for the chunk names (the
// chat, its player and the conversations load with the first one that opens).
// +1 KB for what a chat mentions: a seventh view between the two sidebars, that may not be there (its place, tab, number,
// menu and palette entry), and its button in a pop-out; 222 bytes over the budget, the rest is room for the chunk names
// (the list, its words and its styles load when it opens; the demo has the view hidden).
const BUDGET = 948 * 1024;
const SHARED = resolve('src/shared');
const INSTALL = resolve('src/demo/install.ts');

async function buildDemo(plugins: Plugin[] = []): Promise<{ out: string; stats: DemoBuildStats }> {
  const out = join(mkdtempSync(join(tmpdir(), 'atl-demo-')), 'demo-app');
  let stats: DemoBuildStats | null = null;
  // As `npm run build:demo` runs: Vite (and the React plugin's JSX transform) take production from NODE_ENV, which
  // vitest sets to 'test' — a development build would embed this machine's file paths.
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({ ...demoConfig({ outDir: out, onStats: (s) => { stats = s; }, plugins }), configFile: false, logLevel: 'silent' });
  } finally { process.env.NODE_ENV = env; }
  if (!stats) throw new Error('the build reported no stats');
  return { out, stats };
}

const brotli = (b: Buffer) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;

describe('demo build', () => {
  let out = '';
  let stats: DemoBuildStats;
  beforeAll(async () => { ({ out, stats } = await buildDemo()); }, 180_000);

  test('the graph is the renderer, the bridge and the compiled world — nothing else of the app', () => {
    const ids = stats.modules.map((m) => m.id);
    expect(ids).toContain(resolve('src/renderer/main.tsx'));
    expect(ids).toContain(INSTALL);
    expect(ids).toContain('\0virtual:demo-world');
    expect(stats.modules.some((m) => m.worker)).toBe(true); // the workers' graphs are checked too
    expect(graphViolations(stats.modules)).toEqual([]);
  });

  test("the shared modules the renderer uses are there, but not the build-time functions' exports", () => {
    const session = stats.modules.find((m) => m.id === join(SHARED, 'session.ts'));
    expect(session, 'shared/session.ts is in the bundle (the renderer uses describeTool)').toBeDefined();
    for (const m of stats.modules) for (const name of BUILD_TIME_ONLY) expect(m.exports, `${name} in ${m.id}`).not.toContain(name);
  });

  test('first paint within the budget (entry, its static imports, their CSS; brotli)', () => {
    const { manifest } = stats;
    const size = manifest.firstPaint.reduce((sum, f) => sum + brotli(readFileSync(join(out, f))), 0);
    const fonts = manifest.fonts.reduce((sum, f) => sum + readFileSync(join(out, f)).length, 0);
    console.log(`demo first paint: ${(size / 1024).toFixed(0)} KB brotli (+ fonts ${(fonts / 1024).toFixed(0)} KB woff2)`);
    expect(manifest.firstPaint[0]).toBe(manifest.entry);
    expect(manifest.firstPaint.some((f) => f.endsWith('.css'))).toBe(true);
    expect(manifest.fonts).toHaveLength(4);
    // The only themes with Poppins are out of the demo: its faces and their module stay out too.
    expect(readdirSync(join(out, 'assets')).filter((f) => /poppins/i.test(f))).toEqual([]);
    expect(size).toBeLessThanOrEqual(BUDGET);
  }, 120_000); // brotli at quality 11 over ~2.7 MB: seconds, more under a loaded full run

  // A side view's drag comes with the first press (view-drag-run.ts and its stylesheet): its styles are in the bundle for
  // that press to load, and none of them weighs on the first paint.
  test("a side view's drag styles come with its chunk, out of the first paint", () => {
    const css = (files: string[]) => files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(out, f), 'utf8')).join('\n');
    const first = css(stats.manifest.firstPaint);
    const all = css(readdirSync(join(out, 'assets')).map((f) => `assets/${f}`));
    for (const sel of ['.view-drag-chip', '.is-view-dragging', '.is-drop-target', '.is-drop-refused', '.dock-drop-strip']) {
      expect(first, sel).not.toContain(sel);
      expect(all, sel).toContain(sel);
    }
  });

  test('manifest.json is what the site reads, every file in it exists', () => {
    const m = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
    expect(m).toEqual(stats.manifest);
    for (const f of [...m.firstPaint, ...m.fonts]) expect(existsSync(join(out, f)), f).toBe(true);
    expect(m.entry).toMatch(/^assets\/index-[\w-]+\.js$/);
  });

  test("the page: CSP without network, noindex, the demo's title, scripts from files only", () => {
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('<title>Atelier | Live demo</title>');
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
    expect(html).toContain(`src="/demo-app/${stats.manifest.entry}"`);
  });

  test('licenses.txt carries the bundled packages and the app’s own notices', () => {
    const text = readFileSync(join(out, 'licenses.txt'), 'utf8');
    for (const name of ['react@', 'react-dom@', '@xterm/xterm@', '@codemirror/view@', 'zustand@', '@shikijs/core@', 'vite@']) expect(text).toContain(`==== ${name}`);
    expect(text).toContain('MIT License');
    expect(text).toContain('==== OFL-InstrumentSans ====');
    expect(text).not.toMatch(/\/Users\//);
  });

  test('no sourcemaps, no comments (licence headers included: they travel in licenses.txt)', () => {
    const files = readdirSync(join(out, 'assets'));
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
    for (const f of files.filter((x) => /\.(js|css)$/.test(x))) {
      const text = readFileSync(join(out, 'assets', f), 'utf8');
      expect(text, f).not.toContain('sourceMappingURL');
      expect(text, f).not.toMatch(/\/\*[!*]|@license|@preserve/);
      // No path of the machine that built it (a development JSX transform embeds file names).
      expect(text, f).not.toContain(resolve('.'));
    }
  });

  test("React's production build, as `npm run build:demo` ships it (vitest's NODE_ENV=test must not leak in)", () => {
    const entry = readFileSync(join(out, stats.manifest.entry), 'utf8');
    expect(entry).not.toContain('should have a unique "key" prop');
  });

  // The site's dist guard (site/tests/build/guard.test.ts) scans demo-app/ too; failing here first names the source.
  // licenses.txt is third-party notices: their authors' addresses (gmail…) are theirs to publish, the rest still applies.
  // Every other file never names the author either (SHOTS_ONLY): the site's footer does on purpose, the demo never.
  test('nothing sensitive in the bundle (the site guard’s SENSITIVE list, and no author outside the notices)', () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const hits = walk(out).filter((f) => /\.(html|js|css|json|txt)$/.test(f)).flatMap((f) => {
      const patterns = f.endsWith('licenses.txt') ? SENSITIVE.filter((p) => !/gmail/.test(p.source)) : [...SENSITIVE, ...SHOTS_ONLY];
      return findBanned(readFileSync(f, 'utf8'), patterns).map((h) => `${f.slice(out.length + 1)}: ${h}`);
    });
    expect(hits).toEqual([]);
  });

  test('dictation is not bundled: no AudioWorklet, no getUserMedia', () => {
    const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    expect(js).not.toContain('audioWorklet');
    expect(js).not.toContain('getUserMedia');
  });

  // The notification chime and dictation's tones are swapped for silent ones: a page on the site never makes a sound.
  test('the demo is silent: no AudioContext, no oscillator', () => {
    const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    expect(js.includes('AudioContext')).toBe(false);
    expect(js.includes('createOscillator')).toBe(false);
  });
});

// Mutation checks: the guard runs inside the build itself (the page's and each worker's generateBundle), so
// `npm run build:demo` — hence the site build and its deploy — fails, naming what broke the rule. It must catch a
// build-time function reaching the bundle directly, through a module the runtime imports (Rollup keeps a function
// another kept function calls: its export is rendered), or inside a worker's graph.
describe('demo build guard (mutations)', () => {
  const TRIGGERS_WORKER = resolve('src/renderer/terminal/triggers.worker.ts');
  /** Adds `code` to the top of `top` (install.ts by default) and `extra` to the end of a shared module, in this build only. */
  const inject = (code: string, file?: string, extra?: string, top = INSTALL): Plugin => ({
    name: 'test-inject', enforce: 'pre',
    transform(src, id) {
      if (id === top) return `${code}\n${src}`;
      if (file && id === join(SHARED, file)) return `${src}\n${extra}`;
      return null;
    }
  });
  /** The real config (no onStats: what vite.demo.config.ts builds), with the injections. */
  const buildPlain = async (plugins: Plugin[], workerPlugins: Plugin[] = []): Promise<string> => {
    const out = join(mkdtempSync(join(tmpdir(), 'atl-demo-')), 'demo-app');
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await build({ ...demoConfig({ outDir: out, plugins, workerPlugins }), configFile: false, logLevel: 'silent' });
    } finally { process.env.NODE_ENV = env; }
    return out;
  };

  test('a runtime import of reduceHook fails the build itself, naming the function; nothing is written', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'atl-demo-')), 'demo-app');
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const run = build({ ...demoConfig({ outDir: out, plugins: [inject("import { reduceHook } from '@shared/session';\nconsole.log(reduceHook(null, {}, 0));")] }), configFile: false, logLevel: 'silent' })
      .finally(() => { process.env.NODE_ENV = env; });
    await expect(run).rejects.toThrow(/demo build: code that must not ship[\s\S]*build-time function reduceHook from .*src\/shared\/session\.ts/);
    expect(existsSync(join(out, 'index.html'))).toBe(false);
  }, 180_000);

  test('backgroundWork reached through another shared function fails the build too', async () => {
    await expect(buildPlain([inject(
      "import { probeWork } from '@shared/background';\nconsole.log(probeWork());", 'background.ts',
      'export function probeWork() { return backgroundWork({ background: { items: [], crons: [] } } as never, null, 0, { countAsWork: true }); }'
    )])).rejects.toThrow(/build-time function backgroundWork/);
  }, 180_000);

  test('a backend-only shared module (a path, whatever it exports) fails the build', async () => {
    await expect(buildPlain([inject("import { TIMELINE_SHOWN } from '@shared/transcript';\nconsole.log(TIMELINE_SHOWN, String(Math.random()));")]))
      .rejects.toThrow(/backend-only shared module: src\/shared\/transcript\.ts/);
  }, 180_000);

  test('a build-time function inside a worker fails the build', async () => {
    await expect(buildPlain([], [inject("import { parseInfo } from '@shared/redis';\nconsole.log(parseInfo(String(self)));", undefined, undefined, TRIGGERS_WORKER)]))
      .rejects.toThrow(/build-time function parseInfo/);
  }, 180_000);
});
