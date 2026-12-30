import { describe, expect, test } from 'vitest';
import { readNotice, typedLine } from './typed';

describe('typedLine: what the text of a user line is', () => {
  test('a prompt, as it was sent: reminders and pasted tags gone', () => {
    expect(typedLine('Add a test')).toEqual({ k: 'prompt', text: 'Add a test', told: 'Add a test' });
    expect(typedLine('<system-reminder>x</system-reminder>\nAdd a test\n')).toEqual({ k: 'prompt', text: 'Add a test', told: 'Add a test' });
    const told = 'Keep this: \n\n<pasted_content id="98">\none\ntwo\nthree\n</pasted_content id="98">';
    expect(typedLine(`${told}\n`)).toEqual({ k: 'prompt', text: 'Keep this: \n\none\ntwo\nthree', told });
    // Pasted, it is a prompt whatever it opens with.
    expect(typedLine('<pasted_content id="98">\n<command-name>/x</command-name>\ntwo\nthree\n</pasted_content id="98">')).toMatchObject({ k: 'prompt', text: '<command-name>/x</command-name>\ntwo\nthree' });
  });

  test('what an editor adds before a prompt is no part of it', () => {
    expect(typedLine('<ide_opened_file>The user opened /a/b.ts</ide_opened_file>\n<ide_selection>x\ny</ide_selection>\nExplain <b>this</b>', true)).toEqual({ k: 'prompt', text: 'Explain <b>this</b>', told: 'Explain <b>this</b>' });
    expect(typedLine('<ide_opened_file>The user opened /a/b.ts</ide_opened_file>', true)).toEqual({ k: 'none' });
  });

  test('a pasted text that holds a pasted block of its own is unwrapped once', () => {
    const inner = '<pasted_content id="bb">\nx\n</pasted_content id="bb">';
    expect(typedLine(`<pasted_content id="aa">\n${inner}\n</pasted_content id="aa">`)).toMatchObject({ k: 'prompt', text: inner });
  });

  test('a command: answered on the spot when its name comes first, taken up by Claude when its message does', () => {
    expect(typedLine('<command-name>/effort</command-name>\n            <command-message>effort</command-message>\n            <command-args>high</command-args>')).toEqual({ k: 'command', name: '/effort', args: 'high', local: true });
    expect(typedLine('<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n<command-args>hello.txt</command-args>')).toEqual({ k: 'command', name: '/tidy', args: 'hello.txt', local: false });
    expect(typedLine('<command-name>not a name</command-name>')).toEqual({ k: 'none' });
  });

  test('bash mode, and what it printed: output and errors, one after the other', () => {
    expect(typedLine('<bash-input>ls -a</bash-input>')).toEqual({ k: 'shell', command: 'ls -a' });
    expect(typedLine('<bash-stdout>.\n..</bash-stdout><bash-stderr></bash-stderr>')).toEqual({ k: 'output', text: '.\n..', failed: false });
    expect(typedLine('<bash-stdout></bash-stdout><bash-stderr>nonesuch: command not found\n</bash-stderr>')).toEqual({ k: 'output', text: 'nonesuch: command not found\n', failed: false });
    expect(typedLine('<bash-stdout>built\n</bash-stdout><bash-stderr>one warning</bash-stderr>')).toEqual({ k: 'output', text: 'built\none warning', failed: false });
  });

  test('what a command answered: its text, colors kept, and whether it is an error', () => {
    expect(typedLine('<local-command-stdout>Set effort level to high</local-command-stdout>')).toEqual({ k: 'output', text: 'Set effort level to high', failed: false });
    expect(typedLine('<local-command-stdout>\u001b[2mCompacted\u001b[22m</local-command-stdout>')).toEqual({ k: 'output', text: '\u001b[2mCompacted\u001b[22m', failed: false });
    expect(typedLine('<local-command-stdout></local-command-stdout>')).toEqual({ k: 'output', text: '', failed: false });
    expect(typedLine('<local-command-stderr>Error: no such model</local-command-stderr>')).toEqual({ k: 'output', text: 'Error: no such model', failed: true });
  });

  test('a stop, a notice, and nothing', () => {
    expect(typedLine('[Request interrupted by user]')).toEqual({ k: 'stop' });
    expect(typedLine('[Request interrupted by user for tool use]')).toEqual({ k: 'stop' });
    expect(typedLine('[Request interrupted by user] is what it says')).toMatchObject({ k: 'prompt', text: '[Request interrupted by user] is what it says' });
    expect(typedLine('<task-notification>\n<status>completed</status>\n</task-notification>')).toEqual({ k: 'notice', raw: '<task-notification>\n<status>completed</status>\n</task-notification>' });
    expect(typedLine(' <system-reminder>only this</system-reminder> ')).toEqual({ k: 'none' });
    expect(typedLine('<local-command-caveat>The command below was run directly</local-command-caveat>')).toEqual({ k: 'none' });
  });

  test('what a person is said to have sent is theirs, whatever it opens with; only a command they typed is a command', () => {
    for (const text of ['<div> does not center', '<task-notification> what is this tag?', '[Request interrupted by user]', '[Request interrupted by user] is in the log, why?', '<bash-input>ls</bash-input>', '<bash-stdout> is empty', '<local-command-stdout> is what I see', '<command-name> is a tag of its own'])
      expect(typedLine(text, true), text).toEqual({ k: 'prompt', text, told: text });
    expect(typedLine('<command-message>tidy</command-message>\n<command-name>/tidy</command-name>', true)).toEqual({ k: 'command', name: '/tidy', args: '', local: false });
  });

  test('with nobody said to have sent it, a text that opens with a tag in small letters is one of Claude Code\'s; any other is a prompt', () => {
    for (const text of ['<fork-boilerplate>x</fork-boilerplate>', '<div> does not center', '<tick at="1">']) expect(typedLine(text), text).toEqual({ k: 'none' });
    for (const text of ['<Price /> is not drawn', '<= 3 is wrong', '<3', '<!DOCTYPE html>\n<html>', '<?xml version="1.0"?>', '</div> is missing', '<https://example.com> is down', '<b.txt> is empty']) expect(typedLine(text), text).toEqual({ k: 'prompt', text, told: text });
  });
});

describe('readNotice: a background task that reported back', () => {
  const notice = (body: string) => `<task-notification>\n${body}\n</task-notification>`;
  test('a command: its call, how it ended, its exit code, its name', () => {
    expect(readNotice(notice('<task-id>by17</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>/tmp/by17.output</output-file>\n<status>completed</status>\n<summary>Background command "Build in the background" completed (exit code 0)</summary>')))
      .toEqual({ call: 'toolu_1', task: 'by17', status: 'completed', exit: 0, what: 'Build in the background', report: null, event: null, steps: null, ms: null });
    expect(readNotice(notice('<tool-use-id>toolu_2</tool-use-id>\n<status>failed</status>\n<summary>Background command "Fail (exit code 0)" failed with exit code 3</summary>')))
      .toMatchObject({ call: 'toolu_2', status: 'failed', exit: 3, what: 'Fail (exit code 0)' });
    expect(readNotice(notice('<tool-use-id>toolu_3</tool-use-id>\n<status>killed</status>\n<summary>Background command "npm run dev" was stopped</summary>'))).toMatchObject({ status: 'killed', exit: null, what: 'npm run dev' });
  });

  test('an agent: its report as it wrote it, its steps and its time', () => {
    expect(readNotice(notice('<tool-use-id>toolu_4</tool-use-id>\n<status>completed</status>\n<summary>Agent "Look for the discounts" finished</summary>\n<note>It may notify again.</note>\n<result>In `applyTiers`:\n\n&gt; [!NOTE]\n&gt; `tier &gt; 0 &amp;&amp; lines &lt; 10` closes </result> too</result>\n<usage><subagent_tokens>10380</subagent_tokens><tool_uses>1</tool_uses><duration_ms>1367</duration_ms></usage>')))
      .toEqual({ call: 'toolu_4', task: null, status: 'completed', exit: null, what: 'Look for the discounts', event: null, report: 'In `applyTiers`:\n\n&gt; [!NOTE]\n&gt; `tier &gt; 0 &amp;&amp; lines &lt; 10` closes </result> too', steps: 1, ms: 1367 });
    expect(readNotice(notice('<tool-use-id>toolu_5</tool-use-id>\n<status>completed</status>\n<result>&gt; `tier &gt; 0 &amp;&amp; lines &lt; 10`, `&amp;gt;`</result>'))).toMatchObject({ report: '> `tier > 0 && lines < 10`, `&gt;`' });
  });

  test('an agent that reports while work of its own goes on has not ended; one that was stopped has', () => {
    expect(readNotice(notice('<task-id>a1</task-id>\n<tool-use-id>toolu_6</tool-use-id>\n<status>completed</status>\n<summary>Agent "Build it" is waiting on its own background work</summary>\n<note>The result below may be interim.</note>\n<result>I wait for the build.</result>')))
      .toMatchObject({ call: 'toolu_6', task: 'a1', status: null, what: 'Build it', report: 'I wait for the build.' });
    // The words of its description say nothing of how it is.
    expect(readNotice(notice('<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "Say who is waiting on its own background work" finished</summary>\n<result>Nobody.</result>'))).toMatchObject({ call: null, task: 'a1', status: 'completed' });
    expect(readNotice(notice('<task-id>a1</task-id>\n<status>killed</status>\n<summary>Agent "Build it" was stopped by Claude</summary>\n<result>Half of it.</result>'))).toMatchObject({ status: 'killed', what: 'Build it', report: 'Half of it.' });
  });

  test('a line of a command that is watched: it is still going, and only its task says whose it is', () => {
    expect(readNotice(notice('<task-id>bmf0</task-id>\n<summary>Monitor event: "the steps of the build"</summary>\n<event>step 1 of 2\nstep 2 &lt; 3</event>'))).toMatchObject({ call: null, task: 'bmf0', status: null, what: 'the steps of the build', event: 'step 1 of 2\nstep 2 < 3' });
  });

  test('one that says nothing of itself', () => {
    expect(readNotice(notice('x'))).toEqual({ call: null, task: null, status: null, exit: null, what: null, report: null, event: null, steps: null, ms: null });
  });
});
