import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QueueReader } from './queue';

const AT = Date.parse('2026-12-29T21:16:20.000Z');
/** A transcript's lines in brief: `+words` goes in line (`+` alone: a command), `-` leaves it when its turn comes, `=words` goes in in the middle of a turn, `^words` is taken back; anything else is a line of another kind. */
function lineOf(said: string, i: number): Record<string, unknown> {
  const [what, words] = [said[0], said.slice(1)], timestamp = new Date(AT + i * 100).toISOString(), row = { type: 'queue-operation', timestamp, sessionId: 's' }, content = words === '' ? {} : { content: words };
  switch (what) {
    case '+': return { ...row, operation: 'enqueue', ...content };
    case '-': return { ...row, operation: 'dequeue' };
    case '=': return { ...row, operation: 'remove', ...content, reason: 'absorbed_mid_turn' };
    case '^': return { ...row, operation: 'popAll', ...content };
    default: return { type: 'assistant', uuid: `u${i}`, timestamp, message: { role: 'assistant', content: [{ type: 'text', text: said }] } };
  }
}
function reader() {
  const q = new QueueReader();
  let i = 0;
  const read = (...said: string[]) => { for (const s of said) { q.push(lineOf(s, i), i * 1000); i++; } };
  const line = () => q.take()?.map((m) => ({ in: '-', back: '^', never: '×' }[m.gone!] ?? '') + (m.text ?? '/'));
  return { q, read, line };
}

describe('Claude Code’s own line', () => {
  it('holds what was written while it worked, in order; a command is only known to be there', () => {
    const { q, read, line } = reader();
    read('Slow', '+uno', '+', '+echo x');
    expect(q.take()).toEqual([{ id: '1000', text: 'uno', at: AT + 100 }, { id: '2000', text: null, at: AT + 200 }, { id: '3000', text: 'echo x', at: AT + 300 }]);
    // Nothing is said again of what is as it was.
    expect(q.take()).toBeNull();
    read('Working on it');
    expect(q.take()).toBeNull();
    read('+due');
    expect(line()).toEqual(['uno', '/', 'echo x', 'due']);
  });

  it('what was pasted in one is told apart, in the text as it was written', () => {
    const { q, read, line } = reader(), log = 'one\ntwo\nthree\nfour', told = `Look: \n\n<pasted_content id="3c1f">\n${log}\n</pasted_content id="3c1f">\n\n and tell me`;
    read('Slow', `+${told}`, '+uno');
    expect(q.take()).toEqual([{ id: '1000', text: `Look: ${log} and tell me`, pasted: [{ from: 6, to: 6 + log.length }], at: AT + 100 }, { id: '2000', text: 'uno', at: AT + 200 }]);
    // Its tags have another name in another session: it leaves the line all the same.
    read(`^${told.replaceAll('3c1f', 'a0b1')}`);
    expect(line()).toEqual([`^Look: ${log} and tell me`, 'uno']);
  });

  it('they go in one after the other when a turn is over', () => {
    const { read, line } = reader();
    read('Slow', '+uno', '+', '+tre', '+quattro');
    line();
    read('-', 'Slowly said.', 'uno');
    expect(line()).toEqual(['-uno', '/', 'tre', 'quattro']);
    read('-', 'Yes.');
    expect(line()).toEqual(['-/', 'tre', 'quattro']);
    // Words go in together.
    read('-', '-', 'Yes.', 'tre', 'quattro');
    expect(line()).toEqual(['-tre', '-quattro']);
    expect(line()).toBeUndefined();
  });

  it('words go in after any step, also those behind a command', () => {
    const { q, read, line } = reader();
    read('Steps', '+uno', '+', '+tre', '+uno', '=uno', '=tre');
    // Of two that say the same the first goes.
    expect(line()).toEqual(['-uno', '-tre', '/', 'uno']);
    expect(q.take()).toBeNull();
  });

  it('what is taken back leaves it from its end', () => {
    const { q, read, line } = reader();
    read('Slow', '+uno', '+', '+uno', '+');
    line();
    read('^uno', '^');
    // The first of each is still there.
    expect(q.take()?.map((m) => [m.id, m.text, m.gone])).toEqual([['3000', 'uno', 'back'], ['4000', null, 'back'], ['1000', 'uno', undefined], ['2000', null, undefined]]);
  });

  it('what came and went between two looks is told all the same', () => {
    const { read, line } = reader();
    read('Slow', '+uno', '=uno');
    expect(line()).toEqual(['-uno']);
  });

  it('Claude Code’s own messages aren’t told, and keep their place in it; what ended behind it goes in after all the others', () => {
    const { read, line } = reader(), ended = (id: string) => `<task-notification>\n<task-id>${id}</task-id>\n</task-notification>`;
    read('Slow', `+${ended('b1')}`, '+<cross-session-message from="x">Hi</cross-session-message>', '+uno', '+', `+${ended('b2')}`, '+<Price /> is broken');
    expect(line()).toEqual(['uno', '/', '<Price /> is broken']);
    read('-');
    expect(line()).toBeUndefined();
    read('-', '-');
    expect(line()).toEqual(['-uno', '-/', '<Price /> is broken']);
    read('-', '-');
    expect(line()).toEqual(['-<Price /> is broken']);
    // Nothing is left of them to take another's turn.
    read('-', '+due', '-');
    expect(line()).toEqual(['-due']);
  });

  it('what an agent or another session says comes without its words, and leaves with them: by the time it came', () => {
    const { q, read, line } = reader(), says = '<agent-message from="a1">\nDone.\n</agent-message>';
    /** What went in, in the middle of a turn, as the conversation has it: with the time it came at. */
    const became = (at: number, kind: string) => q.push({ type: 'attachment', timestamp: new Date(AT + at).toISOString(), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: says, origin: { kind } } }, 90);
    // Behind a command, which stays.
    read('Slow', '+', '+', '+uno');
    expect(line()).toEqual(['/', '/', 'uno']);
    became(200, 'peer');
    read(`=${says}`);
    expect(q.take()?.map((m) => [m.id, m.gone])).toEqual([['2000', 'in'], ['1000', undefined], ['3000', undefined]]);
    // Nothing of it is left to take another's turn.
    read('-', '-');
    expect(line()).toEqual(['-/', '-uno']);
    // In the other order too; and what has its words leaves by them alone.
    read('+', `=${says}`, '+due');
    became(700, 'peer');
    became(900, 'human');
    expect(line()).toEqual(['-/', 'due']);
  });

  it('read from its middle: what leaves and never came is nobody’s', () => {
    const { read, line } = reader();
    read('-', '=uno', '^', '+due');
    expect(line()).toEqual(['due']);
  });

  it('what never went in before Claude rested is in none: an earlier Claude Code had it when it ended', () => {
    const { q, read, line } = reader();
    read('Slow', '+uno', '+', '+due');
    line();
    q.rested(AT + 250);
    expect(line()).toEqual(['×uno', '×/', 'due']);
    q.rested(AT + 250);
    expect(line()).toBeUndefined();
    // The next one to leave is the first of those that are left.
    read('+tre', '-');
    expect(line()).toEqual(['-due', 'tre']);
    // Nor one that nobody knows the time of.
    q.push({ type: 'queue-operation', operation: 'enqueue', timestamp: 'then', content: 'quattro' }, 9);
    expect(q.take()?.map((m) => [m.text, m.at])).toEqual([['tre', AT + 400], ['quattro', null]]);
    q.rested(AT);
    expect(line()).toEqual(['×quattro', 'tre']);
  });

  it('nothing else is one', () => {
    const q = new QueueReader();
    for (const x of [null, 1, 'x', [], {}, { type: 'queue-operation' }, { type: 'queue-operation', operation: 'enqueue', content: 3 }, { type: 'queue-operation', operation: 'other', content: 'x' }, { type: 'system', operation: 'enqueue', content: 'x' }]) q.push(x, 0);
    expect(q.take()).toBeNull();
  });

  it('is empty at the end of every sample', () => {
    const samples = ['agent', 'background', 'peer', 'pictures', 'scheduled', 'stops', 'team', 'watch', 'work'];
    for (const name of samples) {
      const q = new QueueReader(), came: string[] = [];
      let left = 0;
      readFileSync(join(__dirname, '../../../tests/fixtures/chat', `${name}.jsonl`), 'utf8').trim().split('\n').forEach((l, i) => {
        q.push(JSON.parse(l), i);
        for (const m of q.take() ?? []) { if (m.gone) left++; else if (!came.includes(m.id)) came.push(m.id); }
      });
      expect([name, came.length], name).toEqual([name, { pictures: 1, scheduled: 1, stops: 3 }[name] ?? 0]);
      expect([name, left], name).toEqual([name, came.length]);
    }
  });
});
