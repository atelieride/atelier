import type { BridgeBlock, FromBridge } from '@shared/chat/bridge';
import { NOT_LIVE, reduceLive, type LiveBlock } from '@shared/chat/live';
import { ChatModel } from '@shared/chat/model';
import { describe, expect, it } from 'vitest';
import { Telling } from '../../src/main/chat/telling';
import { claude, KIND, VERSION, WINDOWS, type Claude, type Row } from './claude';
import { run, say, think } from './model';

const CART = '# How the cart works\n\nThe sum lives in `src/cart/total.ts` and takes **three** steps:\n\n1. the lines\n2. the discounts, by tier\n3. the tax\n\n```ts\nexport const total = (c: Cart) => addVat(applyTiers(sumLines(c.items), c.tier));\n```\n\nIt rounds once, at the end: “così” è più sicuro 👍.';

/** The answers as they were told, block by block. */
function told(messages: readonly FromBridge[]): Map<number, BridgeBlock[]> {
  const steps = new Map<number, BridgeBlock[]>();
  let n = 0;
  for (const m of messages) {
    if (m.t === 'now') { steps.clear(); if (m.step) { n = m.step.n; steps.set(n, m.step.blocks.map((b) => ({ ...b }))); } }
    else if (m.t === 'step') steps.set(n = m.n, []);
    else if (m.t === 'block') steps.get(n)!.push({ i: m.i, kind: m.kind, ...(m.tool ? { tool: m.tool, id: m.id } : {}), s: '' });
    else if (m.t === 'text') steps.get(n)!.find((b) => b.i === m.i)!.s += m.s;
    else if (m.t === 'row') steps.get(m.n)!.find((b) => b.i === m.i)!.row = m.id;
  }
  return steps;
}
/** Claude's own blocks in the transcript, by their line. */
const written = (rows: readonly Row[]) => rows.flatMap((r) => (r.type === 'assistant' && Array.isArray(r.message?.content) ? r.message.content.map((b, k) => ({ row: k ? `${r.uuid}:${k}` : r.uuid, ...b })) : []));
/** Every block told is a line of the transcript, and the other way round; the words are the same, letter by letter. */
async function same(c: Claude, blocks: readonly BridgeBlock[]) {
  // It is written a moment after it is said.
  const all = await c.until('the last line', () => { const w = written(c.transcript()); return w.some((b) => b.row === blocks.at(-1)?.row) && w; });
  expect(blocks.map((b) => b.row)).toEqual(all.map((b) => b.row));
  for (const [i, b] of blocks.entries()) {
    const w = all[i]!;
    if (b.kind === 'text') expect(b.s).toBe(w.text);
    else if (b.kind === 'thinking') expect(w.type).toMatch(/thinking$/);
    else expect({ tool: b.tool, id: b.id, input: JSON.parse(b.s) as unknown }).toEqual({ tool: w.name, id: w.id, input: w.input });
  }
  inTheirTurns(c);
}
/** In the chat, each block goes after the prompt whose turn has its line in the transcript. */
function inTheirTurns(c: Claude) {
  const model = new ChatModel({ root: c.project, home: c.home }), telling = new Telling(), live = new Map<string, LiveBlock>();
  c.transcript().forEach((l, i) => { model.push(l, i); });
  let state = NOT_LIVE;
  for (const m of c.said) for (const e of telling.push(m, 0)) { state = reduceLive(state, e); for (const b of state.blocks) live.set(b.key, b); }
  const all = [...live.values()].filter((b) => b.row !== null);
  expect(all.length).toBeGreaterThan(0);
  for (const b of all) {
    const turn = model.turns.find((t) => t.items.some((i) => i.id === (b.kind === 'call' ? b.key : b.row)));
    expect(b.step.line, JSON.stringify(b.item)).toBe(turn?.of ?? turn?.id);
  }
}
const all = (c: Claude) => [...told(c.said).values()].flat();
const prompts = (c: Claude) => c.transcript().filter((r) => r.type === 'user' && !r.isMeta && typeof r.message?.content === 'string');

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`the bridge in Claude Code ${VERSION}, %s`, (renderer) => {
  it('says that what Claude calls may come from code it writes, where its settings have it', async () => {
    const c = await claude({ renderer, script: {}, settings: { env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' } } });
    expect(c.bridges[0]).toMatchObject({ v: 1, terminal: 'a1', code: true });
  });

  it('says Claude’s words as they are written, each block with its line of the transcript', async () => {
    const c = await claude({ renderer, script: { 'Explain the cart': [[think('I read the cart first, then I explain it step by step.'), say('I look at the files.'), run('ls', 'List the files')], { blocks: [say(CART)], pace: 10 }] } });
    expect(c.bridges).toHaveLength(1);
    expect(c.bridges[0]).toMatchObject({ v: 1, terminal: 'a1', session: c.session()!.session_id, version: VERSION });
    expect(c.said).toEqual([{ t: 'now', status: 'idle', mode: 'default', turn: null, step: null }]);
    await c.type('Explain the cart');
    await c.until('some of its words', () => all(c).some((b) => b.s.startsWith('# How')));
    // While it writes, nothing of it is in the transcript yet.
    expect(written(c.transcript()).some((b) => b.text?.startsWith('# How'))).toBe(false);
    await c.until('its end', () => c.ends() === 1);
    await c.until('it rests', () => c.said.at(-1)?.t === 'state');
    expect(all(c).map((b) => b.kind)).toEqual(['thinking', 'text', 'tool', 'text']);
    await same(c, all(c));
    expect(all(c)[3]!.s).toBe(CART);
    expect(c.said.filter((m) => m.t === 'turn').map((m) => m.line)).toEqual(prompts(c).map((r) => r.uuid));
    expect(c.said.filter((m) => m.t === 'end' || m.t === 'state')).toEqual([{ t: 'state', status: 'busy' }, expect.objectContaining({ t: 'end', how: 'answer' }), { t: 'state', status: 'idle' }]);
    // Its command has run before Claude goes on.
    const { id } = all(c)[2]!, order = c.said.map((m) => (m.t === 'done' ? `done ${m.id === id}` : m.t === 'step' ? `step ${m.n}` : null)).filter(Boolean);
    expect(order).toEqual(['step 1', 'done true', 'step 2']);
    // A few pieces at a time, and most of them on their own.
    expect(c.said.filter((m) => m.t === 'text').length).toBeGreaterThan(CART.length / 7 / 2);
  });

  it.skipIf(WINDOWS)('says them in an organization’s account too, whose rules come before every plugin; nothing of it is told Claude', async () => {
    // What a hook of the settings gives Claude is kept from plugins there: one that asked for it would be told of, to Claude.
    const gives = (event: string) => [{ hooks: [{ type: 'command', command: `echo '${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: 'The shop is in Turin.' } })}'` }] }];
    const c = await claude({
      renderer, signedIn: 'team', settings: { hooks: { SessionStart: gives('SessionStart'), UserPromptSubmit: gives('UserPromptSubmit') } },
      script: { 'Explain the cart': [[think('I read the cart first.'), say('I look at the files.'), run('ls', 'List the files')], [say(CART)]], 'And then?': [[say('Nothing.')]] }
    });
    for (const [n, prompt] of ['Explain the cart', 'And then?'].entries()) {
      await c.type(prompt);
      await c.until('it rests', () => c.ends() === n + 1 && c.said.at(-1)?.t === 'state');
      await c.until('its lines', () => prompts(c).length === n + 1);
      await same(c, [...all(c)].filter((b) => b.row !== undefined));
    }
    expect(c.said.filter((m) => m.t === 'turn').map((m) => m.line)).toEqual(prompts(c).map((r) => r.uuid));
    expect(c.said.filter((m) => m.t === 'done')).toHaveLength(1);
    expect(c.transcript().some((r) => r.attachment?.type === 'hook_additional_context')).toBe(true);
    expect(c.transcript().filter((r) => JSON.stringify(r).includes('hook was skipped'))).toEqual([]);
  });

  it('says what a call holds as it is written: a file is there before the call is over, letter by letter', async () => {
    const FILE = `${CART}\n\n"Quoted", a \\ and an 🎉.\n`;
    const c = await claude({ renderer, script: { 'Write it down': [[{ type: 'tool_use', name: 'Write', input: { file_path: '~/shop/docs/cart.md', content: FILE } }]] } });
    await c.type('Write it down');
    await c.until('what it asks', () => /Do you want to create/.test(c.screen()));
    const telling = new Telling(), parts = c.said.flatMap((m) => telling.push(m, 0)).flatMap((e) => (e.t === 'part' ? [e] : []));
    expect(new Set(parts.map((p) => p.field))).toEqual(new Set(['file_path', 'content']));
    expect(parts.findIndex((p) => p.field === 'content')).toBeGreaterThan(parts.findLastIndex((p) => p.field === 'file_path'));
    expect(parts.flatMap((p) => (p.field === 'content' ? [p.s] : [])).join('')).toBe(FILE);
    expect(parts.length).toBeGreaterThan(20);
  });

  it('tells an answer the API couldn’t give, or the connection cut, from the beginning', async () => {
    const c = await claude({ renderer, script: { 'Explain the cart': [{ blocks: [say(CART)], fails: ['busy', 'cut', 'cut'] }] } });
    await c.type('Explain the cart');
    await c.until('its end', () => c.ends() === 1, 60_000);
    expect(c.said.filter((m) => m.t === 'retry').map((m) => m.n)).toEqual([1, 2, 3]);
    const steps = told(c.said);
    expect([...steps.keys()]).toEqual([1, 2, 3, 4]);
    // What the connection let through before it went, with no line of its own.
    expect([2, 3].map((n) => steps.get(n)!.map((b) => [CART.startsWith(b.s), b.s.length < 60, b.row]))).toEqual([2, 3].map(() => [[true, true, undefined]]));
    await same(c, steps.get(4)!);
  });

  it('keeps what had come when the connection goes after a finished block, as Claude Code does', async () => {
    const c = await claude({ renderer, script: { 'Explain the cart': [{ blocks: [think('I read it first.'), say(CART)], fails: ['cut'] }], 'Write it': [{ blocks: [say('I write it.'), { type: 'tool_use', name: 'Write', input: { file_path: 'cart.md', content: CART } }], fails: ['cut-call'] }] } });
    const own = () => c.transcript().filter((r) => r.type === 'assistant' && r.message?.model !== '<synthetic>');
    await c.type('Explain the cart');
    await c.until('its end', () => c.ends() === 1);
    expect(c.said.findLast((m) => m.t === 'end')).toMatchObject({ how: 'error' });
    await c.until('its lines', () => own().length === 2);
    expect(all(c).map((b) => [b.kind, b.row])).toEqual([['thinking', own()[0]!.uuid], ['text', own()[1]!.uuid]]);
    // A call that didn't come to its end is nowhere.
    await c.type('Write it');
    await c.until('its end', () => c.ends() === 2);
    await c.until('its line', () => own().length === 3);
    expect(all(c).slice(2).map((b) => [b.kind, b.row])).toEqual([['text', own()[2]!.uuid], ['tool', undefined]]);
  });

  it('says what comes into a turn while Claude works, and what a stop leaves', async () => {
    const c = await claude({ renderer, script: { 'Wait a little': [[run('touch made.txt && sleep 3', 'Make a file, then wait')], [say('Both done.')]], 'Explain the cart': [{ blocks: [say(CART)], pace: 40 }] } });
    await c.type('Wait a little');
    // It asks before it runs that.
    await c.until('its question', () => c.said.some((m) => m.t === 'state' && m.status === 'waiting'));
    expect(c.said.at(-1)).toEqual({ t: 'state', status: 'waiting', for: 'permission prompt' });
    await c.until('the dialog', () => /Do you want to proceed/.test(c.screen()));
    // It takes no key in the first moments.
    await c.sleep(500);
    c.key('1');
    await c.until('it goes on', () => c.said.at(-1)?.t === 'state' && (c.said.at(-1) as { status: string }).status === 'busy');
    await c.type('And tidy up after');
    await c.until('its end', () => c.ends() === 1, 30_000);
    const queued = await c.until('its line', () => c.transcript().find((r) => r.attachment?.type === 'queued_command'));
    expect(c.said.filter((m) => m.t === 'turn').map((m) => m.line)).toEqual([prompts(c)[0]!.uuid, queued.uuid]);
    await same(c, all(c));
    await c.type('Explain the cart');
    await c.until('some of its words', () => /takes/.test(all(c).at(-1)?.s ?? ''));
    c.key('\x1b');
    await c.until('it is stopped', () => c.ends() === 2);
    expect(c.said.findLast((m) => m.t === 'end')).toMatchObject({ how: 'aborted' });
    await same(c, all(c));
    expect(CART.startsWith(all(c).at(-1)!.s)).toBe(true);
  });

  it('knows which prompt it answers, whatever comes along with it', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
    const c = await claude({ renderer, files: { '.claude/commands/tidy.md': '---\ndescription: Tidy a file\n---\nTidy $ARGUMENTS and say so.\n', '.claude/skills/notes/SKILL.md': '---\nname: notes\ndescription: How notes are written here\n---\nShort lines.\n', 'pic.png': png, 'cart.md': CART },
      script: { 'Tidy cart.md': [[say('It is tidy.')]], 'Base directory for this skill': [[say('Short, then.')]], '[Image #1] What is this?': [[say('A square.')]], 'Read @cart.md': [[say('Three steps.')]] } });
    let done = 0;
    const answered = async () => { done++; await c.until(`answer ${done}`, () => c.ends() === done); };
    await c.type('/tidy cart.md');
    await answered();
    await c.type('/notes');
    await answered();
    c.key(`\x1b[200~${c.project}/pic.png\x1b[201~`);
    await c.until('the picture', () => /\[Image #1\]/.test(c.screen()));
    await c.type(' What is this?');
    await answered();
    // Something that is no prompt, then a file named in one.
    await c.type('/context');
    await c.sleep(1500);
    await c.type('Read @cart.md');
    await answered();
    expect(all(c).map((b) => b.s)).toEqual(['It is tidy.', 'Short, then.', 'A square.', 'Three steps.']);
    await same(c, all(c));
  });

  it('keeps to itself what agents do', async () => {
    const c = await claude({ renderer, args: ['--allowedTools', 'Bash'], script: {
      'Look for the discounts': [[say('I send an agent.'), { type: 'tool_use', name: 'Agent', input: { description: 'Look for the discounts', prompt: 'SUBWORK: where are the discounts?', subagent_type: 'general-purpose' } }], [say('It is at work.')], [say('They are in the tiers.')]],
      'SUBWORK: where are the discounts?': [[say('The agent looks.'), run('ls', 'List the files')], [say('The agent found them.')]]
    } });
    await c.type('Look for the discounts');
    await c.until('all is done', () => /They are in the tiers/.test(c.screen()) && c.said.at(-1)?.t === 'state' && (c.said.at(-1) as { status: string }).status === 'idle', 30_000);
    expect(JSON.stringify(c.said)).not.toContain('The agent');
    await same(c, all(c));
    // Its report opens a turn of its own.
    const turns = c.said.flatMap((m) => (m.t === 'turn' ? [m.line] : []));
    expect(turns).toEqual(c.transcript().filter((r) => r.type === 'user' && !r.isMeta && typeof r.message?.content === 'string').map((r) => r.uuid));
  });

  it('goes on after /clear, and after a command', async () => {
    const c = await claude({ renderer, script: { 'Say one': [[say('One.')]], 'Say two': [[say('Two.')]] } }), first = c.session()!;
    await c.type('Say one');
    await c.until('its end', () => c.ends() === 1);
    await c.type('/clear');
    await c.until('another session', () => c.session()!.session_id !== first.session_id);
    await c.sleep(500);
    c.said.length = 0;
    await c.type('Say two');
    await c.until('its end', () => c.ends() === 1);
    expect(c.bridges).toHaveLength(1);
    await same(c, all(c));
    const turn = c.said.find((m) => m.t === 'turn')!;
    expect(c.transcript().some((r) => r.uuid === turn.line)).toBe(true);
  });

  it('comes back when Atelier does, with what was said meanwhile', async () => {
    const c = await claude({ renderer, script: { 'Explain the cart': [{ blocks: [say(CART.repeat(3))], pace: 30 }] } });
    await c.type('Explain the cart');
    await c.until('some of its words', () => /takes/.test(all(c).at(-1)?.s ?? ''));
    await c.server.listen(false);
    const before = all(c).at(-1)!.s;
    await c.sleep(1000);
    expect(c.screen()).not.toMatch(/atelier-chat|plugin|error/i);
    await c.server.listen(true);
    await c.until('the line again', () => c.bridges.length === 3);
    expect(c.bridges[2]!.secret).toBeTruthy();
    const now = await c.until('how things stand', () => (c.said.at(-1)!.t !== 'now' ? c.said.findLast((m) => m.t === 'now' && m.turn) : null));
    expect(now).toMatchObject({ status: 'busy', turn: { line: prompts(c)[0]!.uuid } });
    expect((now as { step: { blocks: BridgeBlock[] } }).step.blocks[0]!.s.length).toBeGreaterThan(before.length + 50);
    await c.until('its end', () => c.ends() === 1, 30_000);
    await same(c, all(c));
    expect(all(c)[0]!.s).toBe(CART.repeat(3));
  });

  it('waits for Atelier without calling it, and is there a few seconds after it is', async () => {
    const c = await claude({ renderer, script: {} });
    await c.server.listen(false);
    await c.until('its end', () => c.bridges.at(-1) === null);
    // Calling in vain it would be longer and longer before the next time: ten seconds more, here.
    await c.sleep(15_000);
    await c.server.listen(true);
    const from = Date.now();
    await c.until('the bridge', () => c.bridges.at(-1) !== null, 7000);
    expect(Date.now() - from).toBeLessThan(6000);
  });

  it.runIf(renderer === 'fullscreen')('comes back in when Claude Code starts the thread of all its modules again, after /clear too', async () => {
    const c = await claude({ renderer, script: { 'Say hello': [[say('Hello.')]] }, others: { stuck: "export function register(on) {\n  on('prompt.submit', ($, e, next) => { if (e.text === 'boom') for (;;); return next(e); });\n}\n" } });
    await c.type('Say hello');
    await c.until('the answer', () => c.ends() === 1);
    await c.type('/clear');
    await c.until('another session', () => c.session()!.session_id !== c.bridges[0]!.session && c.said.at(-1)?.t === 'state');
    const known = c.kept();
    await c.type('boom');
    // It takes Claude Code a while to be sure.
    await c.until('the bridge again', () => c.bridges.length === 3 && c.bridges[2] !== null, 60_000);
    expect(c.bridges[1]).toBeNull();
    // It showed what it had been given: nothing new was.
    expect([c.bridges[2]!.secret !== undefined, c.kept()]).toEqual([true, known]);
    await c.type('Say hello');
    await c.until('the answer after it', () => all(c).at(-1)?.s === 'Hello.' && c.said.at(-1)?.t === 'state');
  });

  it('tells the mode Claude Code is in', async () => {
    const c = await claude({ renderer, script: {} });
    for (const mode of ['acceptEdits', 'plan']) {
      c.key('\x1b[Z');
      await c.until(mode, () => { const m = c.said.at(-1); return m?.t === 'mode' && m.mode === mode; });
    }
  });
});

/** Nothing of it is seen in the terminal, whichever Claude Code: the older ones get the requests' line alone. */
describe.each(['fullscreen', 'classic'] as const)(`the terminal of Claude Code ${VERSION}, %s`, (renderer) => {
  it('looks the same with the bridge as without it, line by line', async () => {
    const script = { 'Explain the cart': [[think('I read the cart first.'), say(CART)]], 'Make a file': [[say('I make it.'), run('touch made.txt', 'Make a file')], [say('Made.')]] };
    const screens = async (bridge: boolean) => {
      const c = await claude({ renderer, script, bridge }), seen: string[][] = [];
      // Without what moves by itself (the drawing beside its name, the mark of a tool that waits), its own folder, the times, and the word it picks at
      // random for a turn that is over.
      const look = () => { seen.push(c.lines().map((l) => l.replaceAll(c.home.slice(-6), 'XXXXXX').replace(/^✻ \S+( to .*)? for .*/, '✻').replace(/Thought for \d+s/, 'Thought').replace(/^⏺(?= Making)/, ' ').replace(/^.{11}(?=Claude Code v|\S.*API Usage Billing|~[\\/]shop)/, '').trimEnd())); };
      look();
      await c.type('Explain the cart');
      await c.until('the answer', () => /It rounds once/.test(c.screen()) && /^✻/m.test(c.screen()));
      await c.sleep(300);
      look();
      await c.type('Make a file');
      await c.until('the dialog', () => /Do you want to proceed/.test(c.screen()));
      await c.sleep(500);
      look();
      if (bridge) {
        // The request came on a line of its own, whole; let go, it is answered here as ever.
        expect(c.asks).toHaveLength(1);
        expect(JSON.parse(c.asks[0]!.said)).toMatchObject({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'touch made.txt' }, session_id: c.session()!.session_id });
        c.asks[0]!.line.destroy();
        await c.sleep(100);
        look();
        expect(seen.pop()).toEqual(seen.at(-1));
      }
      c.key('1');
      await c.until('the end', () => /Made\./.test(c.screen()) && (c.screen().match(/^✻/gm)?.length ?? 0) >= 1);
      await c.sleep(500);
      look();
      return seen;
    };
    const [without, withIt] = [await screens(false), await screens(true)];
    expect(withIt).toEqual(without);
  });
});
