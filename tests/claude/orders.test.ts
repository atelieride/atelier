import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FromBridge, Order } from '@shared/chat/bridge';
import { describe, expect, it } from 'vitest';
import { claude, KIND, VERSION, type Claude } from './claude';
import { run, say } from './model';

/** What a prompt box could take for something else, or change. */
const TEXT = '/usr/bin/env fails, @nobody too: “così è” 👍🏽 e\u0301 `code` "a" \\ $HOME !x\n\n\tand a tab\n1. one\n#2 two';
type As = Extract<Order, { t: 'expect' }> extends infer E ? (E extends { t: unknown; text: unknown } ? Omit<E, 't' | 'text'> : never) : never;

const prompts = (c: Claude) => c.transcript().flatMap((r) => (r.type === 'user' && !r.isMeta && typeof r.message?.content === 'string' ? [r.message.content] : []));
const told = <T extends FromBridge['t']>(c: Claude, t: T) => c.said.filter((m): m is Extract<FromBridge, { t: T }> => m.t === t);
const status = (c: Claude) => c.said.findLast((m) => m.t === 'state' || m.t === 'now')?.status;
/** What Atelier does before its Enter: the checks held, the text in the box, what it expects of it. */
async function puts(c: Claude, text: string, how: As) {
  expect(await c.order({ t: 'hold' })).toEqual({ ok: true });
  expect(await c.order({ t: 'fill', text })).toEqual({ ok: true, text });
  expect(await c.order({ t: 'expect', text, ...how } as Order)).toEqual({ ok: true });
  c.said.length = 0;
}
const words: As = { as: 'words' };

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`what Atelier asks of the bridge in Claude Code ${VERSION}, %s`, (renderer) => {
  it('puts a text in Claude’s box as it is, and hears it go in with the Enter', async () => {
    const c = await claude({ renderer, script: { '/usr/bin/env fails': [[say('I look.')]] } });
    expect(c.bridges[0]!.can).toEqual(['write']);
    expect(await c.order({ t: 'read' })).toEqual({ ok: true, text: '' });
    await puts(c, `${TEXT} `, words);
    c.key('\r');
    await c.until('it went in', () => told(c, 'heard').length === 1);
    c.free();
    await c.until('its end', () => c.ends() === 1);
    expect(c.said.slice(0, 2)).toEqual([{ t: 'box', by: 'clear' }, { t: 'heard' }]);
    expect(told(c, 'stray')).toEqual([]);
    expect(await c.until('its line', () => prompts(c).length > 0 && prompts(c))).toEqual([TEXT]);
    expect(await c.order({ t: 'read' })).toEqual({ ok: true, text: '' });
  });

  it('stops what isn’t what was put there, and says what it was', async () => {
    const c = await claude({ renderer, script: { 'Do it': [[say('Done.')]] } });
    await puts(c, 'Do it ', words);
    c.key('x');
    await c.sleep(50);
    c.key('\r');
    await c.until('it is stopped', () => told(c, 'stray').length === 1);
    c.free();
    await c.until('it rests', () => status(c) === 'idle');
    expect(told(c, 'stray')).toEqual([{ t: 'stray', text: 'Do it x' }]);
    // Claude Code puts a prompt back by itself: a command, no.
    expect(told(c, 'box')).toEqual([{ t: 'box', by: 'clear' }, { t: 'box', by: 'engine' }]);
    expect(await c.order({ t: 'read' })).toEqual({ ok: true, text: 'Do it x' });
    // A command where words were meant, and one Claude Code would have completed to another.
    for (const [text, how, stray] of [['/context ', words, '/context'], ['/comp ', { as: 'command', name: 'comp', args: '' }, '/compact']] as const) {
      await puts(c, text, how as As);
      c.key('\r');
      await c.until('it is stopped', () => told(c, 'stray').length === 1);
      c.free();
      await c.until('it rests', () => status(c) === 'idle');
      expect([told(c, 'stray'), told(c, 'heard')]).toEqual([[{ t: 'stray', text: stray }], []]);
      expect(await c.order({ t: 'read' })).toEqual({ ok: true, text: '' });
    }
    expect([c.ends(), prompts(c).filter((p) => !p.startsWith('<'))]).toEqual([0, []]);
    // It goes on as ever.
    await c.type('Do it');
    await c.until('its answer', () => c.ends() === 1);
  });

  it('lets a command go with its words; and knows the project’s own', async () => {
    const c = await claude({ renderer, files: { '.claude/commands/tidy.md': '---\ndescription: Tidy a file\n---\nTidy $ARGUMENTS and say so.\n' }, script: { 'Tidy my cart.md': [[say('It is tidy.')]] } });
    const { commands } = await c.order({ t: 'commands' });
    expect(commands).toContainEqual({ name: 'tidy', about: expect.stringContaining('Tidy a file'), from: expect.any(String) });
    expect(commands!.map((x) => x.name)).toEqual(expect.arrayContaining(['clear', 'compact', 'context', 'model', 'usage']));
    await puts(c, '/tidy my cart.md ', { as: 'command', name: 'tidy', args: 'my cart.md' });
    c.key('\r');
    await c.until('it went in', () => told(c, 'heard').length === 1);
    c.free();
    await c.until('its answer', () => c.ends() === 1);
    await c.until('it rests', () => status(c) === 'idle');
    await puts(c, '/cost ', { as: 'command', name: 'usage', args: '' });
    c.key('\r');
    await c.until('it went in', () => told(c, 'heard').length === 1);
    c.free();
    expect(told(c, 'stray')).toEqual([]);
    // Another conversation of the same session: it still takes orders.
    c.key('\x1b');
    await c.sleep(500);
    const first = c.session()!.session_id;
    await puts(c, '/clear ', { as: 'command', name: 'clear', args: '' });
    c.key('\r');
    await c.until('another session', () => c.session()!.session_id !== first);
    await c.until('it went in', () => told(c, 'heard').length === 1);
    c.free();
    expect(await c.order({ t: 'read' })).toEqual({ ok: true, text: '' });
    expect(c.bridges).toHaveLength(1);
  });

  it('keeps a permission check waiting while Atelier’s keys go by', async () => {
    const c = await claude({ renderer, script: { 'Make a file': [[run('touch made.txt', 'Make a file')], [say('Made.')]] } });
    await c.type('Make a file');
    await c.until('Claude at work', () => c.said.some((m) => m.t === 'turn'));
    expect(await c.order({ t: 'hold' })).toEqual({ ok: true });
    await c.until('the call', () => c.said.some((m) => m.t === 'row'));
    await c.sleep(1000);
    expect([status(c), /Do you want to proceed/.test(c.screen())]).toEqual(['busy', false]);
    // The mode goes round meanwhile, and nothing is answered by its key.
    c.key('\x1b[Z');
    await c.until('another mode', () => told(c, 'mode').at(-1)?.mode === 'acceptEdits');
    c.key('\x1b[Z');
    await c.until('another mode', () => told(c, 'mode').at(-1)?.mode === 'plan');
    c.free();
    await c.until('its request', () => status(c) === 'waiting');
    // Something is open over the box: nothing is put there.
    expect(await c.order({ t: 'read' })).toEqual({ ok: false, why: 'dialog' });
    expect(await c.order({ t: 'fill', text: 'x' })).toEqual({ ok: false, why: 'dialog' });
  });

  it('asks what a mode on the way would allow, where the round stops there', async () => {
    const c = await claude({ renderer, script: { 'Make a file': [[run('touch made.txt', 'Make a file')], [say('Made.')]] } });
    await c.type('Make a file');
    await c.until('Claude at work', () => c.said.some((m) => m.t === 'turn'));
    expect(await c.order({ t: 'hold' })).toEqual({ ok: true });
    await c.until('the call', () => c.said.some((m) => m.t === 'row'));
    c.key('\x1b[Z');
    await c.until('a mode that makes files by itself', () => told(c, 'mode').at(-1)?.mode === 'acceptEdits');
    c.free(true);
    // Its hooks are asked first here, and only then the person: a line that is let go leaves it there.
    await c.until('it is asked', () => c.asks.length === 1);
    c.asks[0]!.line.destroy();
    await c.until('its dialog', () => status(c) === 'waiting' && /Do you want to proceed/.test(c.screen()));
    expect([c.ends(), existsSync(join(c.project, 'made.txt')), /Atelier was changing something/.test(c.screen())]).toEqual([0, false, true]);
  });

  it('lets what was in line go in, though Atelier’s text is in the box; and says of a text that it is in line', async () => {
    const c = await claude({ renderer, args: ['--allowedTools', 'Bash'], script: { 'Wait a little': [[run('sleep 4', 'Wait a little')], [say('Waited.')]] } });
    await c.type('Wait a little');
    await c.until('its command', () => c.said.some((m) => m.t === 'row'));
    // It waits for the turn to be over.
    await c.type('/context');
    await c.until('it is in line', () => told(c, 'box').length === 2);
    await puts(c, 'And tidy up ', words);
    await c.until('what was in line has gone in', () => c.ends() === 1 && c.said.findLastIndex((m) => m.t === 'end') < c.said.findLastIndex((m) => m.t === 'state' && m.status === 'busy'), 20_000);
    await c.sleep(300);
    expect([told(c, 'stray'), told(c, 'heard'), await c.order({ t: 'read' })]).toEqual([[], [], { ok: true, text: 'And tidy up ' }]);
    c.free();
    await c.order({ t: 'fill', text: '' });
    await c.until('it rests', () => status(c) === 'idle');
    await c.type('Wait a little');
    await c.until('its command', () => told(c, 'turn').length === 1 && c.said.some((m) => m.t === 'row'));
    await puts(c, 'And tidy up ', words);
    c.key('\r');
    await c.until('it is in line', () => told(c, 'heard').length === 1);
    expect(told(c, 'heard')).toEqual([{ t: 'heard', waits: true }]);
    c.free();
    await c.until('its end', () => c.ends() === 1, 20_000);
  });

  it('lets what was in line go in once Claude rests, though Atelier’s own Enter was the last, and brought nothing yet', async () => {
    const c = await claude({ renderer, script: { '': [[say('Yes.')]] } });
    await c.type('!sleep 2');
    await c.until('the command runs', () => status(c) === 'busy');
    // Behind one of the shell's nothing is told but that the box was emptied.
    await c.type('First of all');
    await c.until('it is in line', () => told(c, 'box').length === 2);
    await puts(c, 'And then this ', words);
    c.key('\r');
    await c.until('both have gone in', () => prompts(c).includes('And then this'), 20_000);
    expect([told(c, 'stray'), told(c, 'heard'), prompts(c).filter((p) => !p.startsWith('<'))]).toEqual([[], [], ['First of all', 'And then this']]);
    c.free();
  });

  it('gives a line to the shell, whose box shows it without its mark', async () => {
    const c = await claude({ renderer, script: { '': [] } });
    expect(await c.order({ t: 'hold' })).toEqual({ ok: true });
    c.key('\x1b[200~!echo one\x1b[201~');
    await c.until('the box', async () => (await c.order({ t: 'read' })).text === 'echo one');
    expect(await c.order({ t: 'fill', text: '\necho two', add: true })).toEqual({ ok: true, text: 'echo one\necho two' });
    expect(await c.order({ t: 'expect', text: 'echo one\necho two', as: 'shell' })).toEqual({ ok: true });
    c.said.length = 0;
    c.key('\r');
    await c.until('it ran', () => /two/.test(c.screen()) && prompts(c).some((p) => p.includes('<bash-stdout>one\ntwo</bash-stdout>')));
    c.free();
    expect([told(c, 'stray'), told(c, 'heard'), told(c, 'box')]).toEqual([[], [], [{ t: 'box', by: 'clear' }]]);
  });
});
