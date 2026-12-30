import { describe, expect, it } from 'vitest';
import { alsoCalled, isCalled, leaves, named, waitsForTheEnd, type Command } from './commands';

describe('what a command is called', () => {
  it('is its name, in any case, or another name Claude Code has for it', () => {
    expect([isCalled('effort', 'effort'), isCalled('usage', 'cost'), isCalled('clear', 'new'), isCalled('release-notes', 'changelog')]).toEqual([true, true, true, true]);
    expect([isCalled('compact', 'Compact'), isCalled('Deploy', 'deploy'), isCalled('clear', 'NEW')]).toEqual([true, true, true]);
    // The one that was meant, not the one that was written.
    expect([isCalled('cost', 'usage'), isCalled('compact', 'comp'), isCalled('comp', 'compact'), isCalled('clear', ''), isCalled('constructor', 'new')]).toEqual([false, false, false, false, false]);
  });
  it('all its other names are told', () => {
    expect(alsoCalled('clear')).toEqual(['new', 'reset']);
    expect(alsoCalled('usage')).toEqual(['cost', 'stats']);
    for (const name of ['deploy', 'constructor', '__proto__', '']) expect(alsoCalled(name)).toEqual([]);
  });
  it('is one the session has, or it is no command there', () => {
    const all: Command[] = [{ name: 'Deploy', about: '', own: true }, { name: 'code-review', about: '' }, { name: 'review', about: '', own: true }, { name: 'compact', about: '' }, { name: 'clear', about: '' }, { name: 'agents', about: '', hidden: true }];
    const its = (written: string) => named(all, written)?.name ?? null;
    expect([its('deploy'), its('COMPACT'), its('New')]).toEqual(['Deploy', 'compact', 'clear']);
    // A project's may have a name that Claude Code's own goes by too: that one runs.
    expect([its('review'), its('Review')]).toEqual(['review', 'review']);
    expect(named([...all, { name: 'deploy', about: 'Another' }], 'deploy')?.about).toBe('Another');
    // One that isn't shown can be written all the same.
    expect(its('agents')).toBe('agents');
    for (const other of ['comp', 'compact2', 'usage', 'cost', '']) expect([other, its(other)]).toEqual([other, null]);
  });
});

describe('words that Claude Code takes for a command of its own', () => {
  it('are those that leave it, alone in a message', () => {
    for (const text of ['exit', 'quit', ':q', ':q!', ':wq', ':wq!', ' exit \n']) expect([text, leaves(text)]).toEqual([text, true]);
    for (const text of ['Exit', 'exit the loop', '/exit', ':w', ':qa', 'q', '', 'quite']) expect([text, leaves(text)]).toEqual([text, false]);
  });
});

describe('a command written while Claude works', () => {
  it('waits for the end of the turn, but for those that Claude Code runs at once', () => {
    for (const name of ['compact', 'clear', 'context', 'init', 'resume', 'deploy', 'plan', 'new', '']) expect([name, waitsForTheEnd(name, '')]).toEqual([name, true]);
    for (const name of ['effort', 'model', 'status', 'usage', 'cost', 'permissions', 'allowed-tools', 'rename', 'btw', 'Effort', 'COST']) expect([name, waitsForTheEnd(name, 'x')]).toEqual([name, false]);
  });
  it('one that asks which folder waits; told which, it runs at once', () => {
    expect([waitsForTheEnd('add-dir', ''), waitsForTheEnd('add-dir', ' '), waitsForTheEnd('add-dir', '../api')]).toEqual([true, true, false]);
  });
  it('those that run at once in one of its two ways of drawing alone wait', () => {
    for (const name of ['config', 'settings', 'help', 'theme']) expect([name, waitsForTheEnd(name, '')]).toEqual([name, true]);
  });
});
