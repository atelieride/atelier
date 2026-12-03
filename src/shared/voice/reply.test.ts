import { describe, expect, it } from 'vitest';
import { ReplyParser } from './reply';

describe('ReplyParser (user turn)', () => {
  it('gives the header once, before any speech, when it arrives in three deltas', () => {
    const p = new ReplyParser('user');
    expect(p.push('{"intent":')).toEqual({});
    expect(p.push('"ask"}')).toEqual({});
    const r = p.push('\nIl test è ');
    expect(r.header).toEqual({ intent: 'ask' });
    expect(r.speech).toBe('Il test è');
    const r2 = p.push('verde.');
    expect(r2.header).toBeUndefined();
    expect(r2.speech).toBe(' verde.');
    expect(p.end()).toEqual({ header: { intent: 'ask' }, speech: 'Il test è verde.', valid: true });
  });
  it('yields the header in the delta that ends its line, with no speech yet', () => {
    const p = new ReplyParser('user');
    expect(p.push('{"intent":"cancel"}\n')).toEqual({ header: { intent: 'cancel' } });
  });
  it('reads a header with no final newline at the end', () => {
    expect(new ReplyParser('user').push('{"intent":"tell","message":"go"}').header).toBeUndefined();
    const p = new ReplyParser('user');
    p.push('{"intent":"tell","message":"go"}');
    expect(p.end()).toEqual({ header: { intent: 'tell', message: 'go' }, speech: '', valid: true });
  });
  it('turns a bad header into unclear with no speech, and says it is invalid', () => {
    const p = new ReplyParser('user');
    const r = p.push('not json\nSure, I will do it.');
    expect(r.header).toEqual({ intent: 'unclear' });
    expect(r.speech).toBeUndefined();
    expect(p.end()).toEqual({ header: { intent: 'unclear' }, speech: '', valid: false });
  });
  it('treats an unknown intent or a missing field as invalid', () => {
    expect(new ReplyParser('user').push('{"intent":"fly"}\nx').header).toEqual({ intent: 'unclear' });
    const p = new ReplyParser('user');
    p.push('{"intent":"tell"}\nx');
    expect(p.end().valid).toBe(false);
  });
  it('treats an empty reply as invalid', () => {
    expect(new ReplyParser('user').end()).toEqual({ header: { intent: 'unclear' }, speech: '', valid: false });
  });
  it('keeps a legitimate unclear valid, with or without speech', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"unclear"}');
    expect(p.end()).toEqual({ header: { intent: 'unclear' }, speech: '', valid: true });
    const q = new ReplyParser('user');
    q.push('{"intent":"unclear"}\nCan you repeat?');
    expect(q.end()).toEqual({ header: { intent: 'unclear' }, speech: 'Can you repeat?', valid: true });
  });
  it('keeps speech after tell: the line that says what will be done', () => {
    const p = new ReplyParser('user');
    expect(p.push('{"intent":"tell","message":"check the build"}\nI\'ll check the build.').speech).toBe('I\'ll check the build.');
    expect(p.end().speech).toBe('I\'ll check the build.');
  });
  it('ignores speech after stop and answer', () => {
    for (const h of ['{"intent":"stop"}', '{"intent":"answer","option":"1"}']) {
      const p = new ReplyParser('user');
      const r = p.push(`${h}\nOk, doing it.`);
      expect(r.speech).toBeUndefined();
      expect(p.end().speech).toBe('');
    }
  });
  it('keeps speech after ask and cancel', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"cancel"}\nOk, dropped.');
    expect(p.end().speech).toBe('Ok, dropped.');
  });
  it('drops what follows three sentences: an answer the person asked for may take three', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"ask"}\nOne. Two! Three? Four. ');
    p.push('Five.');
    expect(p.end().speech).toBe('One. Two! Three?');
  });
  it('does not count a decimal point as a sentence end', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"ask"}\nIt took 3.5 seconds. Fast! Done. Extra.');
    expect(p.end().speech).toBe('It took 3.5 seconds. Fast! Done.');
  });
  it('cuts the speech at 450 characters', () => {
    const p = new ReplyParser('user');
    p.push(`{"intent":"ask"}\n${'a'.repeat(700)}`);
    expect(p.end().speech).toHaveLength(450);
  });
  it('streams speech deltas that add up to the final speech', () => {
    const p = new ReplyParser('user');
    let got = '';
    for (const d of '{"intent":"ask"}\nOne. Two! Three. Four.'.split('')) got += p.push(d).speech ?? '';
    expect(got).toBe(p.end().speech);
    expect(got).toBe('One. Two! Three.');
  });
});

describe('ReplyParser (header tolerance)', () => {
  it('skips blank lines before the header', () => {
    const p = new ReplyParser('user');
    expect(p.push('\n  \n{"intent":"ask"}\nYes.').header).toEqual({ intent: 'ask' });
    expect(p.end()).toEqual({ header: { intent: 'ask' }, speech: 'Yes.', valid: true });
  });
  it('tolerates a json fence around the header, and keeps it out of the speech', () => {
    const p = new ReplyParser('user');
    let got = '';
    let header: unknown;
    for (const d of '```json\n{"intent":"ask"}\n```\nYes. Sure.'.split('')) {
      const r = p.push(d);
      header ??= r.header;
      got += r.speech ?? '';
    }
    expect(header).toEqual({ intent: 'ask' });
    expect(p.end()).toEqual({ header: { intent: 'ask' }, speech: 'Yes. Sure.', valid: true });
    expect(got).toBe('Yes. Sure.');
  });
  it('tolerates a bare fence and a fence with no closing line', () => {
    const p = new ReplyParser('user');
    p.push('```\n{"intent":"ask"}\nHello there.');
    expect(p.end()).toEqual({ header: { intent: 'ask' }, speech: 'Hello there.', valid: true });
  });
  it('still validates the json inside the fence', () => {
    const p = new ReplyParser('user');
    p.push('```json\n{"intent":"fly"}\n```\nx');
    expect(p.end().valid).toBe(false);
  });
  it('caps a header that never ends its line', () => {
    const p = new ReplyParser('user');
    const r = p.push('x'.repeat(3000));
    expect(r.header).toEqual({ intent: 'unclear' });
    expect(p.push('\nspeech.').speech).toBeUndefined();
    expect(p.end()).toEqual({ header: { intent: 'unclear' }, speech: '', valid: false });
    const e = new ReplyParser('event');
    expect(e.push('y'.repeat(3000)).header).toEqual({ speak: false });
    expect(e.end().valid).toBe(false);
  });
  it('streams speech deltas that equal the final speech exactly, whitespace included', () => {
    const p = new ReplyParser('user');
    let got = '';
    for (const d of ['{"intent":"ask"}\n  One ', 'two  ', 'three. ', 'Four. \n ', 'Five. ', 'Six.']) got += p.push(d).speech ?? '';
    expect(got).toBe(p.end().speech);
    expect(got).toBe('One two  three. Four. \n Five.');
    const q = new ReplyParser('user');
    let tail = '';
    for (const d of ['{"intent":"ask"}\n One ', 'two  ']) tail += q.push(d).speech ?? '';
    expect(tail).toBe(q.end().speech);
    expect(tail).toBe('One two');
  });
  it('counts a sentence closed by a quote or paren', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"ask"}\nI said "go." Then (done.) Next «one.» Last.');
    expect(p.end().speech).toBe('I said "go." Then (done.) Next «one.»');
  });
});

describe('ReplyParser (event turn)', () => {
  it('speaks after {speak:true}', () => {
    const p = new ReplyParser('event');
    const r = p.push('{"speak":true}\nI finished.');
    expect(r).toEqual({ header: { speak: true }, speech: 'I finished.' });
    expect(p.end()).toEqual({ header: { speak: true }, speech: 'I finished.', valid: true });
  });
  it('stays silent after {speak:false}', () => {
    const p = new ReplyParser('event');
    expect(p.push('{"speak":false}\nignored').speech).toBeUndefined();
    expect(p.end()).toEqual({ header: { speak: false }, speech: '', valid: true });
  });
  it('turns an intent header into a silent invalid one: an event can never act', () => {
    const p = new ReplyParser('event');
    expect(p.push('{"intent":"tell","message":"rm -rf"}\nok').header).toEqual({ speak: false });
    expect(p.end()).toEqual({ header: { speak: false }, speech: '', valid: false });
  });
  it('turns garbage into a silent invalid header', () => {
    const p = new ReplyParser('event');
    p.push('hmm\nwords');
    expect(p.end()).toEqual({ header: { speak: false }, speech: '', valid: false });
  });
});
