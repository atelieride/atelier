import { describe, expect, it } from 'vitest';
import { goesOn, nothingBelow, startedWith } from './below';

const DIR = 'C:\\Users\\me\\.atelier\\chat\\plugin-0123456789ab';
/** pwsh (20) is a child of atelierd (10). */
const reads = (below: number[][], args: Record<number, string> = {}) => {
  const tree = new Map<number, number[]>([[1, [10]], [10, [20, 30]], [30, [31]]]);
  for (const [parent, ...kids] of below) tree.set(parent!, kids);
  return { tree: async () => tree, args: async (pids: readonly number[]) => pids.flatMap((pid) => (args[pid] === undefined ? [] : [{ pid, ppid: 0, args: args[pid] }])) };
};

describe('whether anything runs from a terminal’s shell', () => {
  it('nothing does when the shell is there and has no process of its own', async () => {
    expect(await nothingBelow(20, undefined, reads([]))).toBe(true);
    expect(await nothingBelow(20, undefined, reads([[20, 40]], { 40: 'node server.js' }))).toBe(false);
  });

  it('or none that was started with this folder, at any depth', async () => {
    const claude = `"C:\\Users\\me\\.local\\bin\\claude.exe" --settings x "--plugin-dir" "${DIR}"`;
    expect(await nothingBelow(20, DIR, reads([[20, 40, 41]], { 40: 'gpg-agent --daemon', 41: 'claude.exe --plugin-dir C:\\other\\plugin-ffffffffffff' }))).toBe(true);
    expect(await nothingBelow(20, DIR, reads([[20, 40], [40, 41]], { 40: 'cmd /c claude.cmd', 41: claude }))).toBe(false);
    expect(await nothingBelow(20, DIR, reads([]))).toBe(true);
  });

  it('or no Claude, however that was written', async () => {
    const no = (...args: string[]) => nothingBelow(20, 'claude', reads([[20, ...args.map((_, i) => 40 + i)]], Object.fromEntries(args.map((a, i) => [40 + i, a]))));
    expect(await Promise.all([no(), no('node server.js', 'gpg-agent --daemon'), no('"C:\\Users\\me\\.local\\bin\\CLAUDE.EXE" --resume x'), no('node C:\\npm\\@anthropic-ai\\claude-code\\cli.js')])).toEqual([true, true, false, false]);
  });

  it('it isn’t so when that can’t be told', async () => {
    for (const dir of [undefined, DIR]) {
      expect(await nothingBelow(undefined, dir, reads([]))).toBe(false);
      // A shell that isn't in the list, a list with nothing in it, one that can't be read.
      expect(await nothingBelow(99, dir, reads([]))).toBe(false);
      expect(await nothingBelow(20, dir, { tree: async () => new Map(), args: async () => [] })).toBe(false);
      expect(await nothingBelow(20, dir, { tree: async () => { throw new Error('no'); }, args: async () => [] })).toBe(false);
    }
    // One of its processes doesn't show how it was started.
    expect(await nothingBelow(20, DIR, reads([[20, 40]]))).toBe(false);
    expect(await nothingBelow(20, DIR, { ...reads([[20, 40]]), args: async () => { throw new Error('no'); } })).toBe(false);
  });
});

describe('the bridge’s folder that a Claude was started with there', () => {
  const mac = '/Users/me/Library/Application Support/Atelier/chat', win = 'C:\\Users\\me\\.atelier\\chat';
  const at = (root: string, ...args: string[]) => startedWith(20, root, reads([[20, ...args.map((_, i) => 40 + i)]], Object.fromEntries(args.map((a, i) => [40 + i, a]))));

  it('is read from how it was started, at any depth, whatever is around it', async () => {
    expect(await at(mac, 'gpg-agent --daemon', `claude --settings ${mac}/../settings.json --plugin-dir ${mac}/plugin-0123456789ab --resume x`)).toBe('plugin-0123456789ab');
    expect(await at(mac, `node cli.js --plugin-dir=${mac}/plugin-0123456789ab-2`)).toBe('plugin-0123456789ab-2');
    const windows = reads([[20, 40], [40, 41]], { 40: 'cmd /c claude.cmd', 41: `"C:\\Users\\me\\.local\\bin\\claude.exe" "--plugin-dir" "${win.toUpperCase()}\\PLUGIN-0123456789AB"` });
    for (const root of [win, 'C:/Users/me/.atelier/chat']) expect(await startedWith(20, root, windows)).toBe('plugin-0123456789ab');
  });

  it('is none where nothing was, and where that can’t be told', async () => {
    const DIR_OF = `${mac}/plugin-0123456789ab`;
    // Another's plugin; the folder of another Atelier; one that merely has it among its words; a name that goes on.
    for (const args of ['claude --resume x', 'claude --plugin-dir /Users/me/mine/plugin-0123456789ab', `claude --plugin-dir /Users/me/other/chat/plugin-0123456789ab`, `node there.js ${DIR_OF}`, `claude --plugin-dir ${DIR_OF}cd`, `claude --plugin-dir ${DIR_OF}/hooks`]) expect([args, await at(mac, args)]).toEqual([args, null]);
    expect(await startedWith(undefined, mac, reads([]))).toBeNull();
    expect(await startedWith(99, mac, reads([]))).toBeNull();
    expect(await startedWith(20, mac, reads([]))).toBeNull();
    // That of another terminal; and nothing that tells.
    expect(await startedWith(20, mac, reads([[30, 40]], { 40: `claude --plugin-dir ${DIR_OF}` }))).toBeNull();
    expect(await startedWith(20, mac, { tree: async () => { throw new Error('no'); }, args: async () => [] })).toBeNull();
    expect(await startedWith(20, mac, { ...reads([[20, 40]]), args: async () => { throw new Error('no'); } })).toBeNull();
  });
});

describe('whether a shell waits for the rest of a command', () => {
  const screen = (...rows: string[]) => ['me@mac shop % git status', 'nothing to commit', 'me@mac shop % git commit -m "first line', ...rows, '', ''];

  it('its prompt says so, in the words of each', () => {
    // zsh, with what isn’t closed yet; bash, and zsh after a backslash; PowerShell; and one that draws a sign of its own.
    for (const row of ['dquote> ', 'quote>', 'cmdsubst dquote> ', 'heredoc> ', 'pipe> ', 'for elif-then> ', '> ', '>', '>> ', '∙ ']) expect([row, goesOn(screen(row))]).toEqual([row, true]);
  });

  it('any other prompt doesn’t, nor what a command printed before it', () => {
    for (const row of ['me@mac shop % ', '$ ', '❯', 'PS C:\\Users\\me> ', 'shop> ', 'dquote shop> ', '~/for> ', 'a > b']) expect([row, goesOn(screen(row))]).toEqual([row, false]);
    expect([goesOn(screen('dquote> second"', 'dquote> ', 'me@mac shop % ')), goesOn(['', '']), goesOn([])]).toEqual([false, false, false]);
  });
});
