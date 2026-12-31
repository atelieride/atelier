import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Answer, AnsweredIn, Ask, Replied, Unwaited } from '@shared/chat/asks';
import { Answers, leftOf, NOTHING, ownOf, pickOf, type Own } from './answers';
import { NOT_PICKED, type Picked } from './picks';

const run = (n: number, command = 'npm test'): Ask => ({ n, at: 1, who: null, by: 'line', k: 'permission', tool: 'Bash', what: { t: 'run', command, out: null, exit: null, tests: null, background: false }, why: null, offers: [] });

let calls: { id: string; reply: (r: Unwaited | null) => void; lose: () => void }[];
let sent: { id: string; n: number; answer: Answer; reply: (r: Replied | null) => void; lose: () => void }[];
let answers: Answers;
/** The sessions where an answer was taken: what Claude Code opens of its own right after comes over the chat. */
let acted: string[];
beforeEach(() => {
  vi.useFakeTimers();
  [sent, calls, acted] = [[], [], []];
  answers = new Answers(() => ({
    answer: (id, n, answer) => new Promise((reply, no) => { sent.push({ id, n, answer, reply, lose: () => no(new Error('gone')) }); }),
    unwait: (id) => new Promise((reply, no) => { calls.push({ id, reply, lose: () => no(new Error('gone')) }); })
  }), (id) => { acted.push(id); });
});
afterEach(() => { vi.useRealTimers(); });
const own = (n = 1, id = 't1') => ownOf(answers.all.get(id), run(n));
const left = (asks: Ask[], was: { n: number; in: AnsweredIn } | null = null) => leftOf(answers.all.get('t1'), asks, was).map((o) => [o.ask.n, o.words, o.in, o.not]);

describe('an answer goes once', () => {
  test('not again while it is on its way, nor once it was taken', async () => {
    const one = run(1), first = answers.give('t1', one, { a: 'once' });
    expect(own().is).toBe('going');
    await answers.give('t1', one, { a: 'once' });
    await answers.give('t1', one, { a: 'no', words: '' });
    // Another request is another matter, also with the same number in another session.
    void answers.give('t1', run(2), { a: 'once' });
    void answers.give('t2', one, { a: 'no', words: 'not now' });
    expect(sent.map((s) => [s.id, s.n, s.answer])).toEqual([['t1', 1, { a: 'once' }], ['t1', 2, { a: 'once' }], ['t2', 1, { a: 'no', words: 'not now' }]]);
    expect(acted).toEqual([]);
    sent[0]!.reply({ ok: true });
    await first;
    expect([own().is, acted]).toEqual(['in', ['t1']]);
    await answers.give('t1', one, { a: 'once' });
    expect(sent).toHaveLength(3);
  });

  test('taken, and the request stays all the same: it can be answered again after a while', async () => {
    const one = run(1), gave = answers.give('t1', one, { a: 'once' });
    sent[0]!.reply({ ok: true });
    await gave;
    vi.advanceTimersByTime(4900);
    expect(own().is).toBe('in');
    vi.advanceTimersByTime(200);
    expect(own()).toEqual({ ask: one, ...NOTHING });
  });

  test('one that did nothing says why, and another can be given', async () => {
    const one = run(1), why: Replied = { ok: false, why: 'busy' }, gave = answers.give('t1', one, { a: 'once' });
    sent[0]!.reply(why);
    await gave;
    expect([own().is, own().not]).toEqual([null, why]);
    const again = answers.give('t1', one, { a: 'once' });
    expect([own().is, own().not]).toEqual(['going', null]);
    sent[1]!.reply(null);
    await again;
    expect([own().is, own().not]).toEqual([null, 'lost']);
    const third = answers.give('t1', one, { a: 'once' });
    sent[2]!.lose();
    await third;
    expect([own().is, own().not]).toEqual([null, 'lost']);
  });
});

describe('what was done in a card stays with its request', () => {
  test('its words, and whether they are open; those of others are apart', () => {
    answers.set('t1', run(1), { open: true, words: 'Use the test database' });
    expect([own(1).words, own(2).words, own(1, 't2').words]).toEqual(['Use the test database', '', '']);
    answers.set('t1', run(1), { words: 'Not that one' });
    expect(own()).toEqual({ ask: run(1), ...NOTHING, open: true, words: 'Not that one' });
  });

  test('it was told something else meanwhile: what is written stays, why the last answer did nothing goes', async () => {
    const gave = answers.give('t1', run(1), { a: 'once' });
    sent[0]!.reply({ ok: false, why: 'changed' });
    await gave;
    answers.set('t1', run(1), { open: true, words: 'No' });
    const now = ownOf(answers.all.get('t1'), run(1, 'rm -rf build'));
    expect([now.ask, now.words, now.not]).toEqual([run(1, 'rm -rf build'), 'No', null]);
    // Read again, the same one is another object: nothing is new.
    expect(ownOf(answers.all.get('t1'), run(1)).not).toEqual({ ok: false, why: 'changed' });
  });

  test('with something else in it, one on its way is on its way still; once that was taken, this can be answered', async () => {
    const now = run(1, 'rm -rf build'), is = () => ownOf(answers.all.get('t1'), now).is, gave = answers.give('t1', run(1), { a: 'once' });
    expect(is()).toBe('going');
    await answers.give('t1', now, { a: 'once' });
    expect(sent).toHaveLength(1);
    sent[0]!.reply({ ok: true });
    await gave;
    expect([own().is, is()]).toEqual(['in', null]);
    vi.advanceTimersByTime(3000);
    const second = answers.give('t1', now, { a: 'no', words: '' });
    // When the first could have been given again says nothing of the second.
    vi.advanceTimersByTime(3000);
    expect(is()).toBe('going');
    sent[1]!.reply({ ok: true });
    await second;
    expect(is()).toBe('in');
  });
});

describe('what is picked in a question’s card', () => {
  const asks = (n: number, question = 'Where?'): Ask => ({ n, at: 1, who: null, by: 'line', k: 'question', questions: [question, 'When?'].map((q) => ({ question: q, header: null, several: false, options: [{ label: 'Here', description: null, preview: null }] })) });
  const at = (i: number, words = ''): Picked => ({ at: words ? [] : [i], words, meant: words !== '' });
  const its = (ask: Ask) => ownOf(answers.all.get('t1'), ask);

  test('page by page, and which one is open', () => {
    answers.pick('t1', asks(1), 1, at(0));
    expect([pickOf(its(asks(1)), 0), pickOf(its(asks(1)), 1)]).toEqual([NOT_PICKED, at(0)]);
    answers.set('t1', asks(1), { page: 1 });
    answers.pick('t1', asks(1), 0, at(0, 'There'));
    expect([its(asks(1)).page, pickOf(its(asks(1)), 0), pickOf(its(asks(1)), 1)]).toEqual([1, at(0, 'There'), at(0)]);
  });

  test('other questions by now: from the first, with what was written, and nothing picked', () => {
    answers.set('t1', asks(1), { page: 1 });
    answers.pick('t1', asks(1), 0, at(0));
    answers.pick('t1', asks(1), 1, { at: [0], words: 'There', meant: false });
    const now = its(asks(1, 'In which file?'));
    expect([now.page, pickOf(now, 0), pickOf(now, 1)]).toEqual([0, NOT_PICKED, { at: [], words: 'There', meant: true }]);
  });

  test('over elsewhere: what was written on any page is what is left, and is written on as one', () => {
    answers.pick('t1', asks(1), 0, at(0, 'In the email'));
    answers.pick('t1', asks(1), 1, { at: [0], words: 'Tomorrow ', meant: false });
    answers.pick('t1', asks(2), 0, at(0));
    const of = (o: Own) => [o.ask.n, o.words, o.picks];
    expect(leftOf(answers.all.get('t1'), [], { n: 1, in: 'phone' }).map(of)).toEqual([[1, 'In the email\nTomorrow ', []]]);
    answers.settle('t1', [], { n: 1, in: 'phone' });
    expect(answers.all.get('t1')!.map(of)).toEqual([[1, 'In the email\nTomorrow ', []]]);
    answers.set('t1', asks(1), { words: 'Tomorrow' });
    expect(leftOf(answers.all.get('t1'), [], null).map(of)).toEqual([[1, 'Tomorrow', []]]);
    // Asked again after all, and over again: all that was written is there.
    answers.pick('t1', asks(1), 0, at(0, 'At noon'));
    expect(leftOf(answers.all.get('t1'), [], null).map(of)).toEqual([[1, 'Tomorrow\nAt noon', []]]);
  });
});

describe('the mode a plan was approved into', () => {
  const plan: Ask = { n: 1, at: 1, who: null, by: 'line', k: 'plan', md: '# Tiers', auto: true };
  test('is known from when it was taken, and only then', async () => {
    vi.setSystemTime(5000);
    const gave = answers.give('t1', plan, { a: 'plan', then: 'auto' });
    expect(answers.modes.get('t1')).toBe(undefined);
    sent[0]!.reply({ ok: true });
    await gave;
    expect(answers.modes.get('t1')).toEqual({ to: 'auto', at: 5000 });
    const none = answers.give('t2', plan, { a: 'plan', then: 'auto' }), change = answers.give('t3', plan, { a: 'change', words: 'Tests first' });
    sent[1]!.reply({ ok: false, why: 'busy' });
    sent[2]!.reply({ ok: true });
    await Promise.all([none, change]);
    expect([answers.modes.get('t2'), answers.modes.get('t3')]).toEqual([undefined, undefined]);
  });
});

describe('a request that is gone', () => {
  test('nothing was written: nothing is left of it', () => {
    answers.set('t1', run(1), { open: true });
    expect(left([], { n: 1, in: 'phone' })).toEqual([]);
    answers.set('t1', run(1), { words: ' \n' });
    expect(left([])).toEqual([]);
  });

  test('what was written stays, with where it was answered; not once it was sent', async () => {
    answers.set('t1', run(1), { open: true, words: 'Use the test database' });
    expect(left([run(1)])).toEqual([]);
    expect(left([run(2)], { n: 1, in: 'phone' })).toEqual([[1, 'Use the test database', 'phone', null]]);
    answers.settle('t1', [run(2)], { n: 1, in: 'phone' });
    // Told once, it is known from there on.
    expect(left([], { n: 2, in: 'terminal' })).toEqual([[1, 'Use the test database', 'phone', null]]);
    answers.drop('t1', 1);
    expect(left([])).toEqual([]);
    // Nobody was looking when it went: it isn't known where.
    answers.set('t1', run(3), { words: 'No' });
    expect(left([])).toEqual([[3, 'No', null, null]]);
    // The one that was given here.
    answers.set('t1', run(4), { words: 'Not now' });
    const gave = answers.give('t1', run(4), { a: 'no', words: 'Not now' });
    expect(left([], { n: 4, in: 'chat' })).toEqual([[3, 'No', null, null]]);
    sent[0]!.reply({ ok: true });
    await gave;
    expect(left([])).toEqual([[3, 'No', null, null]]);
    // It took its time to go.
    vi.advanceTimersByTime(6000);
    expect(left([], { n: 4, in: 'chat' })).toEqual([[3, 'No', null, null]]);
  });

  test('what went with an answer isn’t left over, however late the request goes; what was written since is', async () => {
    answers.set('t1', run(1), { open: true, words: 'Not now' });
    const gave = answers.give('t1', run(1), { a: 'no', words: 'Not now' });
    // Still being written on while it is on its way.
    answers.set('t1', run(1), { words: 'Not now, ' });
    sent[0]!.reply({ ok: true });
    await gave;
    vi.advanceTimersByTime(6000);
    // Nobody was looking when it went.
    expect(left([])).toEqual([[1, 'Not now, ', null, null]]);
    answers.set('t1', run(1), { words: 'Not now' });
    expect([left([]), left([], { n: 1, in: 'phone' })]).toEqual([[], []]);
    answers.settle('t1', [], null);
    expect(answers.all.get('t1')).toBe(undefined);
    // One that did nothing took nothing with it.
    answers.set('t1', run(2), { words: 'Not now' });
    const lost = answers.give('t1', run(2), { a: 'no', words: 'Not now' });
    sent[1]!.reply(null);
    await lost;
    expect(left([])).toEqual([[2, 'Not now', null, 'lost']]);
  });

  test('so are the words of its questions, all of them as one', async () => {
    const asks: Ask = { n: 1, at: 1, who: null, by: 'line', k: 'question', questions: [] }, wrote = (words: string): Picked => ({ at: [], words, meant: true });
    answers.pick('t1', asks, 0, wrote('In the email'));
    answers.pick('t1', asks, 1, wrote('Tomorrow'));
    const gave = answers.give('t1', asks, { a: 'answers', answers: [['In the email'], ['Tomorrow']] });
    sent[0]!.reply({ ok: true });
    await gave;
    vi.advanceTimersByTime(6000);
    expect(left([])).toEqual([]);
    answers.pick('t1', asks, 1, wrote('On Friday'));
    expect(left([])).toEqual([[1, 'In the email\nOn Friday', null, null]]);
  });

  test('what was written for a denial that takes no words by now went nowhere: it stays after the answer too', async () => {
    const alone = { ...run(1), wordless: true } as Ask, was = { n: 1, in: 'chat' as const };
    answers.set('t1', run(1), { open: true, words: 'Use the test database' });
    const gave = answers.give('t1', alone, { a: 'no', words: '' });
    expect(left([], was)).toEqual([]);
    sent[0]!.reply({ ok: true });
    await gave;
    answers.settle('t1', [], was);
    vi.advanceTimersByTime(6000);
    expect(left([])).toEqual([[1, 'Use the test database', 'chat', null]]);
  });

  test('those that are left stay in their order, whichever is written in', () => {
    for (const n of [1, 2, 3]) answers.set('t1', run(n), { words: String(n) });
    answers.set('t1', run(2), { words: 'two' });
    answers.set('t1', run(1), { words: 'one' });
    expect(left([]).map(([n, words]) => [n, words])).toEqual([[1, 'one'], [2, 'two'], [3, '3']]);
  });

  test('another’s answer came first: this one is told, also when it was already gone', async () => {
    const gave = answers.give('t1', run(1), { a: 'once' }), was = { n: 1, in: 'phone' as const };
    // It is gone, and what came of the answer isn't known yet.
    expect(left([], was)).toEqual([]);
    answers.settle('t1', [], was);
    const said: Replied = { ok: false, why: 'gone', in: 'phone' };
    sent[0]!.reply(said);
    await gave;
    expect(left([], was)).toEqual([[1, '', 'phone', said]]);
    // While it is still there it is said in its card.
    expect(left([run(1)])).toEqual([]);
  });

  test('of the others nothing is kept', async () => {
    answers.set('t1', run(1), { open: true });
    answers.set('t1', run(2), { words: 'No' });
    const gave = answers.give('t1', run(3), { a: 'once' });
    sent[0]!.reply({ ok: true });
    await gave;
    answers.settle('t1', [run(1)], null);
    expect(answers.all.get('t1')!.map((o) => o.ask.n)).toEqual([1, 2]);
    answers.settle('t1', [], null);
    expect(answers.all.get('t1')!.map((o) => o.ask.n)).toEqual([2]);
    answers.drop('t1', 2);
    expect(answers.all.get('t1')).toBe(undefined);
  });

  test('nothing changes, and nobody is told', () => {
    answers.set('t1', run(1), { words: 'No' });
    let told = 0;
    answers.all.on('t1', () => { told++; });
    answers.settle('t1', [run(1)], null);
    expect(told).toBe(0);
    answers.settle('t1', [], { n: 1, in: 'phone' });
    answers.settle('t1', [], { n: 1, in: 'phone' });
    expect(told).toBe(1);
  });
});

describe('the wait for a limit’s reset is turned off', () => {
  const is = () => answers.limits.get('t1'), settled = () => vi.advanceTimersByTimeAsync(0);
  test('once, and for that limit alone', async () => {
    void answers.waitNot('t1', 5);
    void answers.waitNot('t1', 5);
    expect([calls.map((c) => c.id), is()]).toEqual([['t1'], { since: 5, is: 'going', not: null }]);
    calls[0]!.reply({ ok: true });
    await settled();
    expect(is()).toEqual({ since: 5, is: 'off', not: null });
    void answers.waitNot('t1', 5);
    expect(calls).toHaveLength(1);
    // Claude went on, and was stopped by another since.
    void answers.waitNot('t1', 9);
    expect([calls.length, is()]).toEqual([2, { since: 9, is: 'going', not: null }]);
  });

  test('where that did nothing it is still on: why, and it can be tried again', async () => {
    void answers.waitNot('t1', 5);
    calls[0]!.reply({ ok: false, why: 'idle' });
    await settled();
    expect(is()).toEqual({ since: 5, is: null, not: 'idle' });
    void answers.waitNot('t1', 5);
    expect(is()).toEqual({ since: 5, is: 'going', not: null });
    calls[1]!.lose();
    await settled();
    expect(is()).toEqual({ since: 5, is: null, not: 'lost' });
    void answers.waitNot('t1', 5);
    calls[2]!.reply(null);
    await settled();
    expect(is()).toEqual({ since: 5, is: null, not: 'lost' });
  });

  test('what comes of an earlier one says nothing of this', async () => {
    void answers.waitNot('t1', 5);
    void answers.waitNot('t1', 9);
    calls[0]!.reply({ ok: true });
    await settled();
    expect(is()).toEqual({ since: 9, is: 'going', not: null });
  });
});
