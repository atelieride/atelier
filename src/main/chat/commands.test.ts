import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Commands } from '@shared/chat/commands';
import { posixTest, useMachinePlatform } from '../../../tests/support/platform';
import { claudeConfigRoots } from '../claude-config';
import { foldersOf, known, told } from './commands';

useMachinePlatform();

const of = (c: Commands, name: string) => c.all.find((x) => x.name === name);

describe('the commands a session tells of', () => {
  it('are all that it has, each with a line for a person', () => {
    const c = told([
      { name: 'compact', about: 'Free up context by summarizing the conversation so far', from: 'builtin' },
      { name: 'dataviz', about: 'Use this skill whenever you are about to create ANY chart, graph, plot, dashboard', from: 'builtin' },
      { name: 'tidy', about: 'Tidies up\n  the shelves ', from: 'user' }, { name: 'shop:close', about: '', from: 'plugin' }, { name: 'mcp__docs__find', about: 'Finds', from: 'mcp' }
    ]);
    expect(c.whole).toBe(true);
    // What Claude Code says of its own skills is written for the model.
    expect(c.all.slice(0, 2)).toEqual([{ name: 'compact', about: 'Free up context by summarizing the conversation so far', alone: true }, { name: 'dataviz', about: 'Guidance for charts and dashboards' }]);
    expect(c.all.slice(2)).toEqual([{ name: 'tidy', about: 'Tidies up the shelves', own: true }, { name: 'shop:close', about: '', own: true }, { name: 'mcp__docs__find', about: 'Finds', own: true }]);
  });

  it('those that Claude Code itself doesn’t show aren’t offered; those that come with it are its own, whoever they say they are of', () => {
    const c = told([
      { name: 'agents', about: '(removed) Ask Claude to manage subagents', from: 'builtin' }, { name: '__remote-workflow', about: 'Run the workflow', from: 'builtin' },
      { name: 'heapdump', about: 'Dump the heap', from: 'builtin' }, { name: 'diff', about: 'Toggle the diff panel', from: 'plugin' }, { name: 'dataviz', about: 'My own charts', from: 'user' }
    ]);
    expect(c.all.map((x) => [x.name, x.hidden === true, x.own === true])).toEqual([['agents', true, false], ['__remote-workflow', true, false], ['heapdump', true, false], ['diff', false, false], ['dataviz', false, true]]);
    expect(of(c, 'dataviz')?.about).toBe('My own charts');
    // A name says nothing of whose it is.
    const theirs = told([{ name: 'heapdump', about: '(removed) from the shop', from: 'user' }, { name: '__sums', about: 'Adds up', from: 'mcp' }, { name: 'constructor', about: 'Builds it', from: 'user' }]);
    expect(theirs.all.map((x) => [x.name, x.hidden, x.own])).toEqual([['heapdump', undefined, true], ['__sums', undefined, true], ['constructor', undefined, true]]);
    expect(told([{ name: 'constructor', about: 'Builds it', from: 'builtin' }]).all).toEqual([{ name: 'constructor', about: 'Builds it' }]);
  });

  it('of several with one name it is the first, which runs; it may be a person’s in the place of Claude Code’s', () => {
    const c = told([
      { name: 'tidy', about: 'The person’s', from: 'user' }, { name: 'tidy', about: 'The project’s', from: 'user' }, { name: 'context', about: 'My context', from: 'user' }, { name: 'heapdump', about: 'Mine', from: 'user' },
      { name: 'context', about: 'See what fills the context', from: 'builtin' }, { name: 'heapdump', about: 'Dump the heap', from: 'builtin' }
    ]);
    expect(c.all).toEqual([{ name: 'tidy', about: 'The person’s', own: true }, { name: 'context', about: 'My context', own: true }, { name: 'heapdump', about: 'Mine', own: true }]);
  });

  it('says which take no pictures: those Claude Code answers by itself, and those that hand on their words alone', () => {
    const builtin = ['plan', 'btw', 'goal', 'rename', 'compact', 'init', 'code-review', 'loop', 'statusline', 'security-review', 'team-onboarding', 'insights', 'tomorrow'].map((name) => ({ name, about: 'x', from: 'builtin' }));
    const c = told([{ name: 'context', about: 'Mine', from: 'user' }, ...builtin, { name: 'diff', about: 'Toggle the diff panel', from: 'plugin' }]);
    // One nobody knows yet may take them.
    expect(c.all.filter((x) => x.alone).map((x) => x.name)).toEqual(['plan', 'btw', 'goal', 'rename', 'compact', 'diff']);
  });

  it('what one says of itself is so long at most', () => {
    expect(told([{ name: 'tidy', about: 'Tidies the shelves. '.repeat(100), from: 'user' }]).all[0]!.about).toHaveLength(300);
  });
});

describe('the commands of a session that can’t tell them', () => {
  const files = (dir: string, all: Record<string, string>) => { for (const [path, text] of Object.entries(all)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); } };
  const place = () => { const home = mkdtempSync(join(tmpdir(), 'chat-cmd-')), shop = join(home, 'shop'); mkdirSync(shop); return { home, shop, roots: claudeConfigRoots({}, home) }; };

  it('are those Claude Code has had for long, and those in the person’s files and in the project’s', async () => {
    const { home, shop, roots } = place();
    files(home, {
      '.claude/commands/mine.md': 'Say hello to everyone\n\nand more',
      '.claude/skills/quiet/SKILL.md': '---\nname: quiet\ndescription: Only Claude runs it\nuser-invocable: false\n---\nx'
    });
    files(shop, {
      '.claude/commands/tidy.md': '---\r\ndescription: "Tidies the shelves"\r\nargument-hint: [shelf]\r\n---\r\nTidy $ARGUMENTS',
      '.claude/commands/front/part.md': '# The part\nof the front', '.claude/commands/two words.md': 'x', '.claude/commands/notes.txt': 'x',
      '.claude/skills/shopping/SKILL.md': '---\nname: other-name\ndescription: >\n  Folded over\n  two lines\nmodel: opus\n---\nShop.',
      '.claude/skills/empty/README.md': 'x', 'api/.claude/commands/deploy.md': '---\nmodel: opus\n---\n\nPuts it online'
    });
    const c = await known(roots, [join(shop, 'api'), shop]);
    expect(c.whole).toBe(false);
    expect([of(c, 'compact'), of(c, 'init')]).toEqual([{ name: 'compact', about: expect.stringMatching(/^[A-Z].{10,}/), alone: true }, { name: 'init', about: expect.any(String) }]);
    expect(c.all.filter((x) => x.own)).toEqual([
      { name: 'deploy', about: 'Puts it online', own: true }, { name: 'front:part', about: 'The part', own: true }, { name: 'mine', about: 'Say hello to everyone', own: true },
      { name: 'other-name', about: 'Folded over two lines', own: true }, { name: 'tidy', about: 'Tidies the shelves', own: true }
    ]);
    expect(c.all.map((x) => x.name)).not.toContain('quiet');
  });

  it('of several with one name are those that run: skills before commands, the person’s before the project’s, theirs before Claude Code’s', async () => {
    const { home, shop, roots } = place(), says = (about: string) => `---\ndescription: ${about}\n---\nx`;
    files(home, { '.claude/skills/a/SKILL.md': says('person’s skill'), '.claude/commands/c.md': says('person’s command'), '.claude/commands/b.md': says('person’s command') });
    files(shop, { '.claude/skills/a/SKILL.md': says('project’s skill'), '.claude/skills/b/SKILL.md': says('project’s skill'), '.claude/commands/a.md': says('project’s command'), '.claude/commands/c.md': says('project’s command'), '.claude/commands/verify.md': says('project’s command') });
    const c = await known(roots, [shop]);
    expect(c.all.filter((x) => x.own).map((x) => `${x.name}: ${x.about}`)).toEqual(['a: person’s skill', 'b: project’s skill', 'c: person’s command', 'verify: project’s command']);
    expect(c.all.filter((x) => x.name === 'verify')).toHaveLength(1);
    // Those that come with Claude Code are there all the same.
    expect(of(c, 'code-review')).toEqual({ name: 'code-review', about: 'Review the changes, or a pull request, for bugs' });
  });

  it('a command goes by its file, whatever is written in it; only so much of a file is read, and so many folders deep', async () => {
    const { shop, roots } = place(), dir = '.claude/commands/', deep = (n: number) => `${dir}${'d/'.repeat(n)}`;
    files(shop, {
      [`${dir}called.md`]: '---\nname: otherwise\ndescription: It is called\n---\nx', [`${dir}long.md`]: `---\nmodel: opus\n${'# a note\n'.repeat(600)}description: Too far down\n---\nx`,
      [`${deep(5)}in.md`]: 'x', [`${deep(6)}out.md`]: 'x'
    });
    expect((await known(roots, [shop])).all.filter((x) => x.own)).toEqual([{ name: 'called', about: 'It is called', own: true }, { name: 'd:d:d:d:d:in', about: 'x', own: true }, { name: 'long', about: '', own: true }]);
  });

  posixTest('what is no file isn’t waited for', async () => {
    const { shop, roots } = place();
    files(shop, { '.claude/commands/tidy.md': 'Tidies' });
    execFileSync('mkfifo', [join(shop, '.claude/commands/pipe.md')]);
    symlinkSync(shop, join(shop, '.claude/commands/folder.md'));
    expect((await known(roots, [shop])).all.filter((x) => x.own).map((x) => x.name)).toEqual(['tidy']);
  });

  it('and the skills of the plugins that are on', async () => {
    const { home, roots } = place(), plugin = (name: string) => join(home, '.claude', 'plugins', 'cache', name);
    for (const name of ['tools', 'games']) files(plugin(name), { 'skills/play/SKILL.md': 'x' });
    files(home, {
      '.claude/plugins/installed_plugins.json': JSON.stringify({ plugins: { 'tools@market': [{ installPath: plugin('tools') }], 'games@market': [{ installPath: plugin('games') }] } }),
      '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'tools@market': true, 'games@market': false } })
    });
    expect((await known(roots, [])).all.filter((x) => x.own)).toEqual([{ name: 'tools:play', about: 'From the plugin tools', own: true }]);
  });

  it('with none of those files, are Claude Code’s alone, each once and none of them hidden', async () => {
    const { shop, roots } = place(), { all } = await known(roots, [shop]);
    expect(all.length).toBeGreaterThan(50);
    expect(new Set(all.map((x) => x.name)).size).toBe(all.length);
    expect(all.filter((x) => x.own || x.hidden || !/^[A-Z]/.test(x.about))).toEqual([]);
    // Continue on Phone gives this one, wherever it isn't known what the session has.
    expect(all.map((x) => x.name)).toContain('remote-control');
  });

  it('are looked for where the session is, and in every folder above it up to its project’s', () => {
    expect(foldersOf('/w/shop/api/src', '/w/shop')).toEqual(['/w/shop/api/src', '/w/shop/api', '/w/shop']);
    expect(foldersOf('/w/shop', '/w/shop')).toEqual(['/w/shop']);
    expect(foldersOf('/w/shop-worktree', '/w/shop')).toEqual(['/w/shop-worktree']);
  });
});
