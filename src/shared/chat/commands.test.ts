import { describe, expect, it } from 'vitest';
import { namesOf, waitsForTheEnd } from './commands';

describe('the names of a command', () => {
  it('are what was written, and what Claude Code calls it', () => {
    expect(namesOf('effort')).toEqual(['effort']);
    expect(namesOf('cost')).toEqual(['cost', 'usage']);
    expect(namesOf('new')).toEqual(['new', 'clear']);
    // A project may have one that goes by the name Claude Code has for its own.
    expect(namesOf('review')).toEqual(['review', 'code-review']);
    // Of its own name there is nothing more to say.
    expect(namesOf('usage')).toEqual(['usage']);
  });
  it('one nobody knows has only its own', () => {
    for (const name of ['deploy', 'constructor', '__proto__', '']) expect(namesOf(name)).toEqual([name]);
  });
});

describe('a command written while Claude works', () => {
  it('waits for the end of the turn, but for those that Claude Code runs at once', () => {
    for (const name of ['compact', 'clear', 'context', 'init', 'resume', 'deploy', 'plan', 'new', '']) expect([name, waitsForTheEnd(name, '')]).toEqual([name, true]);
    for (const name of ['effort', 'model', 'status', 'usage', 'cost', 'permissions', 'allowed-tools', 'rename', 'btw']) expect([name, waitsForTheEnd(name, 'x')]).toEqual([name, false]);
  });
  it('one that asks which folder waits; told which, it runs at once', () => {
    expect([waitsForTheEnd('add-dir', ''), waitsForTheEnd('add-dir', ' '), waitsForTheEnd('add-dir', '../api')]).toEqual([true, true, false]);
  });
  it('those that run at once in one of its two ways of drawing alone wait', () => {
    for (const name of ['config', 'settings', 'help', 'theme']) expect([name, waitsForTheEnd(name, '')]).toEqual([name, true]);
  });
});
