import { expect, test } from 'vitest';
import { afterSetUp, claudeCommand, claudeResumeCommand, commandAfterSetUp, shellQuote, withConfigDir } from './shell';

test('shellQuote', () => {
  expect(shellQuote('simple')).toBe("'simple'");
  expect(shellQuote("it's")).toBe("'it'\\''s'");
  expect(shellQuote('$(rm -rf ~) `x` "y"')).toBe("'$(rm -rf ~) `x` \"y\"'");
  expect(shellQuote('/Users/x/Library/Application Support/Atelier')).toBe("'/Users/x/Library/Application Support/Atelier'");
});
test('claudeCommand', () => {
  expect(claudeCommand()).toBe('claude');
  expect(claudeCommand('   ')).toBe('claude');
  expect(claudeCommand("Rename the user's file")).toBe("claude --name='Rename the user'\\''s file'");
  expect(claudeCommand('a\nb')).toBe("claude --name='a b'");
  // a name starting with '-' stays the value of --name, it does not become an option (e.g. -p would skip the hooks)
  expect(claudeCommand('-p')).toBe("claude --name='-p'");
  // no control character reaches the terminal (it would be a keypress: ESC, ^C, ^U…)
  expect(claudeCommand('a\x1b[2Jb\x03c\x7f')).toBe("claude --name='a[2Jbc'");
});
test('claudeCommand with the new-session settings', () => {
  expect(claudeCommand(undefined, { model: 'default', permissionMode: 'inherit' })).toBe('claude');
  expect(claudeCommand(undefined, { model: 'sonnet', permissionMode: 'inherit' })).toBe('claude --model sonnet');
  // "Ask" must really be passed: without the flag Claude would use the default mode from the user's settings (e.g. auto).
  expect(claudeCommand(undefined, { model: 'default', permissionMode: 'default' })).toBe('claude --permission-mode default');
  expect(claudeCommand(undefined, { model: 'default', permissionMode: 'auto' })).toBe('claude --permission-mode auto');
  expect(claudeCommand('Fix', { model: 'opus', permissionMode: 'plan' })).toBe("claude --name='Fix' --model opus --permission-mode plan");
  expect(claudeCommand(undefined, { model: 'default', permissionMode: 'acceptEdits' })).toBe('claude --permission-mode acceptEdits');
  // out-of-list values (never valid when coming from normalized settings) do not enter the command
  expect(claudeCommand(undefined, { model: 'x; rm -rf ~' as never, permissionMode: 'bypassPermissions' as never })).toBe('claude');
});
test('claudeResumeCommand: a session id only, with the new-session settings', () => {
  const id = '0b5c8f0e-1111-4222-8333-944455556666';
  expect(claudeResumeCommand(id)).toBe(`claude --resume '${id}'`);
  expect(claudeResumeCommand(id, { model: 'opus', permissionMode: 'plan' })).toBe(`claude --resume '${id}' --model opus --permission-mode plan`);
  expect(claudeResumeCommand(id, { model: 'default', permissionMode: 'inherit' })).toBe(`claude --resume '${id}'`);
  // Never anything but a UUID on the command line.
  expect(() => claudeResumeCommand("x'; rm -rf ~")).toThrow();
  expect(() => claudeResumeCommand(`${id}\n`)).toThrow();
});

// Claude accounts: another account starts with CLAUDE_CONFIG_DIR before claude, the default without it.
const SID = '89fcf8ea-a6ad-4f29-a390-922953c50a6c';
const plain = { model: 'default', permissionMode: 'inherit' } as const;
test('another account: CLAUDE_CONFIG_DIR before claude, quoted so nothing is interpreted', () => {
  expect(claudeCommand('x', { ...plain, configDir: "/a b/it's $(x)" })).toBe(`CLAUDE_CONFIG_DIR='/a b/it'\\''s $(x)' claude --name='x'`);
  expect(claudeResumeCommand(SID, { ...plain, configDir: '/d' })).toBe(`CLAUDE_CONFIG_DIR='/d' claude --resume '${SID}'`);
  expect(withConfigDir(`claude --resume '${SID}'`, '/d')).toBe(`CLAUDE_CONFIG_DIR='/d' claude --resume '${SID}'`);
});
test('the default account: byte-identical to before', () => {
  expect(claudeCommand('x', { model: 'opus', permissionMode: 'plan', configDir: undefined })).toBe(`claude --name='x' --model opus --permission-mode plan`);
  expect(claudeResumeCommand(SID, { model: 'opus', permissionMode: 'plan', configDir: undefined })).toBe(`claude --resume '${SID}' --model opus --permission-mode plan`);
  expect(withConfigDir('claude', undefined)).toBe('claude');
});
// Launch flags: after Atelier's own, every token quoted on its own.
test('launch flags: quoted one by one, after the settings flags', () => {
  expect(claudeCommand('x', { model: 'opus', permissionMode: 'auto', flags: [['--add-dir', "/a b/it's $(x)"], ['--verbose']] }))
    .toBe(`claude --name='x' --model opus --permission-mode auto '--add-dir' '/a b/it'\\''s $(x)' '--verbose'`);
  expect(claudeCommand('x', { ...plain, flags: [] })).toBe(`claude --name='x'`);
  expect(claudeCommand('x', { ...plain, configDir: '/d', flags: [['--ide']] })).toBe(`CLAUDE_CONFIG_DIR='/d' claude --name='x' '--ide'`);
  expect(claudeResumeCommand(SID, { model: 'opus', permissionMode: 'plan', flags: [['--ide']] })).toBe(`claude --resume '${SID}' --model opus --permission-mode plan '--ide'`);
});
test('launch flags: with --dangerously-skip-permissions Atelier leaves out its own --permission-mode', () => {
  expect(claudeCommand('x', { model: 'default', permissionMode: 'auto', flags: [['--dangerously-skip-permissions']] })).toBe(`claude --name='x' '--dangerously-skip-permissions'`);
  expect(claudeResumeCommand(SID, { model: 'default', permissionMode: 'plan', flags: [['--dangerously-skip-permissions']] })).toBe(`claude --resume '${SID}' '--dangerously-skip-permissions'`);
  expect(claudeCommand('x', { model: 'default', permissionMode: 'auto', flags: [['--dangerously-skip-permissions=true']] })).not.toContain('--permission-mode');
  // A value that merely reads like it doesn't count.
  expect(claudeCommand('x', { model: 'default', permissionMode: 'auto', flags: [['--append-system-prompt', '--dangerously-skip-permissions']] })).toContain('--permission-mode auto');
});
test('a config dir that is not a clean absolute path is refused', () => {
  for (const d of ['rel', '/a\nb', '/a/../b', '']) expect(() => claudeCommand('x', { ...plain, configDir: d }), d).toThrow();
});
test('a worktree set up first: Claude starts only when it went well, and is still known as what is launched', () => {
  const claude = claudeCommand("a '; } && b (c) && d", { ...plain, configDir: '/d' });
  const here = (setUp: string, command: string) => afterSetUp(setUp, command, '/w', '/w');
  expect(here('', claude)).toBe(claude);
  expect(here(' ; ', claude)).toBe(claude);
  expect(here('npm ci; true', 'claude')).toBe("{ npm ci; true; } && cd '/w' && claude");
  expect(here('npm ci ; ', 'claude')).toBe("{ npm ci; } && cd '/w' && claude");
  expect(here('npm run watch &', 'claude')).toBe("{ npm run watch & } && cd '/w' && claude");
  for (const setUp of ['npm ci', 'x &', 'cd a', 'a || exit 1', 'set -e; a', '{ a; } && b', '(a) && claude mcp list && b']) for (const root of ["/w'; } && x", '/w']) {
    expect(commandAfterSetUp(afterSetUp(setUp, claude, root, "/w'; } && x")), setUp).toMatch(/claude /);
    expect(commandAfterSetUp(afterSetUp(setUp, 'vim', root, '/w')), setUp).toBe(setUp.includes('claude') ? "claude mcp list && b; } && cd '/w' && vim" : null);
  }
  expect(commandAfterSetUp(afterSetUp('cd a', claude, '/w', "/w'; } && x"))).toBe(claude);
  expect(commandAfterSetUp(afterSetUp('set -e; a', claude, '/w', "/w'; } && x"))).toBe(claude);
  for (const line of ['claude', 'npm ci; claude', claude, "{ npm ci; } && vim"]) expect(commandAfterSetUp(line), line).toBeNull();
});
test('a set-up that ends in a comment, would end the shell or starts at the worktree\'s root leaves Claude where it starts', () => {
  const here = (setUp: string) => afterSetUp(setUp, 'claude', '/w', '/w');
  expect(here('npm ci # the lock file\'s')).toBe("{ npm ci; } && cd '/w' && claude");
  expect(here('# nothing yet')).toBe('claude');
  expect(here(`echo "a # b" 'c # d' e#f \\# g`)).toBe(`{ echo "a # b" 'c # d' e#f \\# g; } && cd '/w' && claude`);
  expect(here(`echo $'it\\'s # x' # y`)).toBe(`{ echo $'it\\'s # x'; } && cd '/w' && claude`);
  expect(here('cd web || exit 1; npm ci')).toBe("(cd web || exit 1; npm ci); [ $? -eq 0 ] && cd '/w' && claude");
  expect(here('set -eu; npm ci')).toBe("(set -eu; npm ci); [ $? -eq 0 ] && cd '/w' && claude");
  expect(here('find . -exec chmod +x {} \\;')).toBe("{ find . -exec chmod +x {} \\;; } && cd '/w' && claude");
  expect(here('echo a \\\\;')).toBe("{ echo a \\\\; } && cd '/w' && claude");
  expect(here('echo a\\&')).toBe("{ echo a\\&; } && cd '/w' && claude");
  expect(afterSetUp('npm ci', 'claude', "/it's/w", "/it's/w/api")).toBe(`cd '/it'\\''s/w' && { npm ci; } && cd '/it'\\''s/w/api' && claude`);
});
