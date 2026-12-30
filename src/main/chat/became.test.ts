import { afterEach, describe, expect, it } from 'vitest';
import type { Written } from '@shared/chat/pending';
import type { ChatItem, ChatNote } from '@shared/chat/types';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { marked, pasted } from '../../../tests/support/pasted';
import { asTold, byName, isAnswer, isPrompt, isTold, outgoing } from './became';

const m = (text: string, as: Written['as'] = 'words', pictures = 0): Written => ({ text, as, images: Array.from({ length: pictures }, (_, i) => ({ path: `/tmp/${i}.png`, name: `${i}.png`, thumb: null })) });
const LOG = Array.from({ length: 5 }, (_, i) => `at step\t${i}`).join('\n');
const its = (words: string, pictures = 0): Written => ({ ...m('', 'words', pictures), ...pasted(words) });
const command = (name: string, args = '') => ({ text: `${name} ${args}`.trimEnd(), command: { name, args } });
const words = (text: string) => ({ text, command: null });
const row = (n: ChatNote): ChatItem => ({ k: 'note', id: 'n', at: 0, note: n });
const answer = (name: string): ChatItem => row({ t: 'command', name, args: '', out: null, failed: false });

afterEach(resetPlatformForTests);

describe('what became of a message of the chat’s', () => {
  it('is typed with its pictures’ files', () => {
    expect(outgoing(m('What is this?', 'words', 2))).toEqual({ text: 'What is this?', as: 'words', images: ['/tmp/0.png', '/tmp/1.png'] });
    expect(outgoing(m('ls', 'shell'))).toEqual({ text: 'ls', as: 'shell', images: [] });
    expect(outgoing(its('See «it»'))).toEqual({ text: 'See it', pasted: [{ from: 4, to: 6 }], as: 'words', images: [] });
  });

  it('is a command by the name the session has for it, its words as they are', () => {
    const named = (text: string, name: string) => byName(m(text, 'command'), name).text;
    expect([named('/new', 'clear'), named(' /Tidy  my $& cart\nand /Tidy it', 'tidy'), named('/part', 'front:$&')]).toEqual(['/clear', '/tidy  my $& cart\nand /Tidy it', '/front:$&']);
    const same = m('/tidy my cart', 'command');
    expect([byName(same, 'tidy'), byName(m('/x', 'command', 1), 'y').images.length]).toEqual([same, 1]);
    // What was pasted in it is where it was.
    const where = (words: string, name: string) => marked(byName({ ...its(words), as: 'command' }, name));
    expect([where('  /new «the cart» and «this»  ', 'clear'), where('«/new the cart» now', 'clear'), where('/new «it  »', 'x')]).toEqual(['/clear «the cart» and «this»', '«/clear the cart» now', '/x «it»']);
    // And no further than the text goes.
    expect(byName({ ...its('/new «it  »'), as: 'command' }, 'x').pasted).toEqual([{ from: 3, to: 5 }]);
  });

  it('names its pictures as the system does, or Claude Code would take them for words', () => {
    initPlatform('win32');
    expect(outgoing({ text: '', as: 'words', images: [{ path: 'C:/Users/me/My Pictures/a.png', name: 'a.png', thumb: null }] }).images).toEqual(['C:\\Users\\me\\My Pictures\\a.png']);
  });

  it('is told with its pictures’ labels before its words; of a command nothing is told', () => {
    expect([asTold(m('Look', 'words', 2)), asTold(m('ls', 'shell')), asTold(m('/compact', 'command'))]).toEqual([{ text: '[Image #1] [Image #2] Look' }, { text: 'ls' }, { text: null }]);
    // And with what was pasted, where that goes as a paste.
    expect(marked(asTold(its(`One «two» and «${LOG}» so`, 1)))).toBe(`[Image #1] One two and «${LOG}» so`);
    expect(asTold(its('One «two»'))).toEqual({ text: 'One two' });
  });

  it('is the same words whatever its pictures are numbered, and however its tags are marked', () => {
    expect([isTold(m('Look', 'words', 2), '[Image #3] [Image #4] Look'), isTold(m('Look', 'words', 1), 'Look'), isTold(m('Look', 'words', 2), '[Image #1] Look')]).toEqual([true, false, false]);
    expect(isTold(m('See <pasted_content id="1"> and </pasted_content>'), 'See <\\pasted_content id="1"> and <\\/pasted_content>')).toBe(true);
    // Claude Code takes the blanks around it off, and pasted whole its tabs are blanks.
    expect([isTold(m('  /usr/bin is where'), '/usr/bin is where'), isTold(m('One\n\n'), 'One'), isTold(m('One\ttwo'), 'One    two'), isTold(m('One two'), 'One  two')]).toEqual([true, true, true, false]);
    // Of a command it only tells that it is there.
    expect([isTold(m('/tidy', 'command'), null), isTold(m('/tidy', 'command'), '/tidy'), isTold(m('One'), null)]).toEqual([true, false, false]);
  });

  it('is the same, with something pasted, whatever blanks came with that', () => {
    const one = its(`See:«${LOG}»so?`, 1);
    expect([isTold(one, `[Image #4] See:${LOG.replaceAll('\t', '    ')}\nso?`), isTold(one, `[Image #4] See:${LOG}so`), isTold(one, `See:${LOG}so?`)]).toEqual([true, false, false]);
    expect(isPrompt(one, words(`[Image #2] See:${LOG}\n\nso?`))).toBe(true);
  });

  it('is a prompt’s words, or its command by any of its names', () => {
    expect([isPrompt(m('One'), words('One')), isPrompt(m('One'), words('Two')), isPrompt(m('Look', 'words', 1), words('[Image #7] Look'))]).toEqual([true, false, true]);
    expect([isPrompt(m('/tidy it', 'command'), command('/tidy', 'it')), isPrompt(m('/tidy it', 'command'), command('/init')), isPrompt(m('/tidy it', 'command'), words('/tidy it')), isPrompt(m('/new', 'command'), command('/clear')), isPrompt(m('/TIDY it', 'command'), command('/tidy', 'it'))]).toEqual([true, false, false, true, true]);
    // Words aren’t the command that reads the same, nor is a line for the shell.
    expect([isPrompt(m('/tidy it'), command('/tidy', 'it')), isPrompt(m('ls', 'shell'), words('ls'))]).toEqual([false, false]);
  });

  it('is a command’s answer, or a line for the shell and what it said', () => {
    expect([isAnswer(m('/cost', 'command'), answer('/usage')), isAnswer(m('/cost', 'command'), answer('/context')), isAnswer(m('/cost'), answer('/cost'))]).toEqual([true, false, false]);
    const cleared = row({ t: 'clear' }), compact = row({ t: 'compact', auto: false, before: null, after: null, ms: null, words: null });
    expect([isAnswer(m('/clear', 'command'), cleared), isAnswer(m('/reset', 'command'), cleared), isAnswer(m('/compact keep the names', 'command'), compact), isAnswer(m('/Compact', 'command'), compact)]).toEqual([true, true, true, true]);
    expect([isAnswer(m('/compact', 'command'), cleared), isAnswer(m('/clear', 'command'), compact), isAnswer(m('/clear'), cleared)]).toEqual([false, false, false]);
    const ran = row({ t: 'shell', command: 'ls -la', out: null });
    expect([isAnswer(m('ls -la', 'shell'), ran), isAnswer(m('ls', 'shell'), ran), isAnswer(m('ls -la'), ran), isAnswer(m('/ls', 'command'), ran)]).toEqual([true, false, false, false]);
    expect(isAnswer(m('ls', 'shell'), { k: 'text', id: 't', at: 0, md: 'ls' })).toBe(false);
  });
});
