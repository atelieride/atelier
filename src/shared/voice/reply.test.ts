import { describe, expect, it } from 'vitest';
import { ReplyParser } from './reply';

describe('ReplyParser (user turn)', () => {
  it('gives the header once, before any speech, when it arrives in three deltas', () => {
    const p = new ReplyParser('user');
    expect(p.push('{"intent":')).toEqual({});
    expect(p.push('"ask"}')).toEqual({});
    const r = p.push('\nIl test è ');
    expect(r.header).toEqual({ intent: 'ask' });
    expect(r.speech).toBe('Il test è ');
    const r2 = p.push('verde.');
    expect(r2.header).toBeUndefined();
    expect(r2.speech).toBe('verde.');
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
  it('ignores speech after tell, stop and answer', () => {
    for (const h of ['{"intent":"tell","message":"m"}', '{"intent":"stop"}', '{"intent":"answer","option":"1"}']) {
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
  it('drops what follows two sentences', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"ask"}\nOne. Two! Three. ');
    p.push('Four.');
    expect(p.end().speech).toBe('One. Two!');
  });
  it('does not count a decimal point as a sentence end', () => {
    const p = new ReplyParser('user');
    p.push('{"intent":"ask"}\nIt took 3.5 seconds. Fast! Extra.');
    expect(p.end().speech).toBe('It took 3.5 seconds. Fast!');
  });
  it('cuts the speech at 300 characters', () => {
    const p = new ReplyParser('user');
    p.push(`{"intent":"ask"}\n${'a'.repeat(500)}`);
    expect(p.end().speech).toHaveLength(300);
  });
  it('streams speech deltas that add up to the final speech', () => {
    const p = new ReplyParser('user');
    let got = '';
    for (const d of '{"intent":"ask"}\nOne. Two! Three. Four.'.split('')) got += p.push(d).speech ?? '';
    expect(got).toBe(p.end().speech);
    expect(got).toBe('One. Two!');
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
