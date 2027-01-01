import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChatMark } from '@shared/chat/marks';
import type { ChatTurn } from '@shared/chat/types';
import { stepOf, Way } from './way';

const turn = (n: number, o: Partial<ChatTurn> = {}): ChatTurn => ({ id: `t${n}`, at: n, prompt: { text: `T${n}`, command: null, images: [] }, items: [], end: null, ...o });
const marks: ChatMark[] = Array.from({ length: 100 }, (_, i) => ({ id: `t${i}`, at: i, words: `T${i}` }));

/** A page 500 high, with a turn every so often: what the browser does of it, and no more. */
class Page extends EventTarget {
  clientHeight = 500;
  top = 0;
  /** What there is over the first turn. */
  over = 0;
  sent: { top: number; behavior: string } | null = null;
  constructor(public turns: { id: string; height: number; gone?: boolean }[]) { super(); }
  get scrollHeight() { return this.turns.reduce((all, t) => all + t.height, this.over); }
  get scrollTop() { return this.top; }
  set scrollTop(to: number) { this.top = Math.max(0, Math.min(to, this.scrollHeight - this.clientHeight)); }
  getBoundingClientRect() { return { top: 100 }; }
  querySelectorAll() {
    return this.turns.map((t) => ({
      dataset: { turn: t.id },
      get isConnected() { return !t.gone; },
      getBoundingClientRect: () => { let { over } = this; for (const x of this.turns) { if (x === t) break; over += x.height; } return { top: 100 + over - this.top }; }
    }));
  }
  scrollTo(to: { top: number; behavior: string }) { this.sent = to; if (to.behavior === 'auto') this.scrollTop = to.top; }
  /** The end of a way: this one's, some frames later, or of the one before it, which it took the place of. */
  ends(ms: number) { vi.advanceTimersByTime(ms); this.dispatchEvent(new Event('scrollend')); }
  arrives() { this.scrollTop = this.sent!.top; this.sent = null; this.ends(300); }
}

let page: Page, way: Way, now: { turns: ChatTurn[]; apart: ChatTurn[] | null; older: boolean }, prompts: { marks: ChatMark[]; whole: boolean }, did: string[], smooth: boolean, told: number;
/** What the page was last put by: it is called again for as long as it is held there. */
let held: (page: HTMLElement) => void;
/** Answers `reach`: the page is around that turn from here on. */
let reached: (id: string) => boolean | Promise<boolean>;
/** The turns from one to another are on the page, each this high; they are the last ones unless `apart`. */
const shows = (from: number, to: number, height = 300, apart = false) => {
  const turns = Array.from({ length: to - from + 1 }, (_, i) => turn(from + i));
  now = { ...now, turns: apart ? now.turns : turns, apart: apart ? turns : null, older: from > 0 };
  page.turns = turns.map((t) => ({ id: t.id, height }));
};
const topOf = (id: string) => page.querySelectorAll().find((t) => t.dataset.turn === id)!.getBoundingClientRect().top - 100;
beforeEach(() => {
  page = new Page([]); did = []; smooth = true; told = 0;
  now = { turns: [], apart: null, older: false }; prompts = { marks, whole: true };
  shows(90, 99);
  reached = (id) => { did.push(`reach ${id}`); const n = Number(id.slice(1)); shows(n - 5, n + 5, 300, true); return true; };
  way = new Way({ get: () => now as never, reach: async (id) => reached(id) }, { get: () => prompts, all: async () => { did.push('all'); prompts = { marks, whole: true }; return marks; } }, {
    page: () => page as never, put: (to) => { did.push('put'); held = to; to(page as never); }, toEnd: () => { did.push('end'); way.over(); now = { ...now, apart: null }; page.scrollTop = Infinity; }, goes: () => { did.push('goes'); }, smooth: () => smooth
  });
  way.subscribe(() => { told++; });
  page.scrollTop = Infinity;
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
});
afterEach(() => { vi.useRealTimers(); });

describe('from prompt to prompt', () => {
  test('one that is near: the page glides there, and is put right once it is', async () => {
    page.scrollTop = 1500;
    await way.to('t93');
    expect([did, page.sent]).toEqual([['goes'], { top: 888, behavior: 'smooth' }]);
    expect(way.headed()).toBe('t93');
    // Those above weren't as high as they were thought to be.
    page.turns[0]!.height = 340;
    page.arrives();
    expect([did, topOf('t93'), way.headed()]).toEqual([['goes', 'put'], 12, 't93']);
    // As good as there, a few pixels away; moved by anything else, it is there no more.
    page.scrollTop += 4;
    expect(way.headed()).toBe('t93');
    page.scrollTop += 1;
    expect(way.headed()).toBeNull();
  });

  test('those over it take their real height as the next key comes, before the page is put right: it goes on from there', async () => {
    smooth = false;
    page.scrollTop = 1500;
    await way.to('t93');
    page.turns[1]!.height = 120;
    page.scrollTop -= 1;
    expect([topOf('t93'), way.headed()]).toEqual([-167, 't93']);
    await way.by(-1);
    expect([topOf('t92'), way.headed()]).toEqual([12, 't92']);
    // Gone somewhere else meanwhile, it is where it is.
    page.turns[1]!.height = 300;
    page.scrollTop += 100;
    expect(way.headed()).toBeNull();
  });

  test('the end of the way before isn’t the end of this one; that comes once', async () => {
    page.scrollTop = 1500;
    await way.to('t94'); await way.to('t93');
    page.ends(16);
    expect([did, page.scrollTop, way.headed()]).toEqual([['goes', 'goes'], 1500, 't93']);
    page.arrives();
    expect([did, page.scrollTop, way.headed()]).toEqual([['goes', 'goes', 'put'], 888, 't93']);
    did = []; page.ends(300);
    expect(did).toEqual([]);
  });

  test('put somewhere at once while it was on its way: the last of that comes a frame later, and it is put right again', async () => {
    page.scrollTop = 1500;
    await way.to('t93');
    smooth = false;
    await way.to('t97');
    page.scrollTop -= 60; page.ends(8);
    expect([did, topOf('t97'), way.headed()]).toEqual([['goes', 'put', 'put'], 12, 't97']);
    // Once, and that soon: anything else is somebody who moves it.
    page.scrollTop -= 60; page.ends(8);
    expect([did, way.headed()]).toEqual([['goes', 'put', 'put'], null]);
    await way.to('t96');
    page.scrollTop -= 60; page.ends(50);
    expect([did, way.headed()]).toEqual([['goes', 'put', 'put', 'put'], null]);
    await way.to('t95');
    page.dispatchEvent(new Event('wheel')); page.scrollTop -= 60; page.ends(8);
    expect([did, way.headed()]).toEqual([['goes', 'put', 'put', 'put', 'put'], null]);
    // As it is for one that wasn’t on the page.
    did = [];
    await way.to('t40');
    page.scrollTop -= 60; page.ends(8);
    expect([did, topOf('t40')]).toEqual([['reach t40', 'put', 'put'], 12]);
    did = [];
    await way.to('t20');
    page.dispatchEvent(new Event('wheel')); page.scrollTop -= 60; page.ends(8);
    expect([did, way.headed()]).toEqual([['reach t20', 'put'], null]);
  });

  test('the browser doesn’t always say that it has stopped: a moment without moving, and it has', async () => {
    const glides = (to: number) => { vi.advanceTimersByTime(80); page.scrollTop = to; page.dispatchEvent(new Event('scroll')); };
    page.scrollTop = 1500;
    await way.to('t93');
    page.turns[0]!.height = 340;
    for (const to of [1200, 900, 888]) glides(to);
    vi.advanceTimersByTime(99);
    expect(did).toEqual(['goes']);
    vi.advanceTimersByTime(1);
    expect([did, topOf('t93'), way.headed()]).toEqual([['goes', 'put'], 12, 't93']);
    glides(page.scrollTop); vi.advanceTimersByTime(200); page.ends(300);
    expect(did).toEqual(['goes', 'put']);
    // It never began to move; nor is it put anywhere once somebody moved it, or it was sent somewhere else.
    await way.to('t95'); vi.advanceTimersByTime(100);
    expect([did, topOf('t95')]).toEqual([['goes', 'put', 'goes', 'put'], 12]);
    did = [];
    await way.to('t93'); page.dispatchEvent(new Event('wheel')); vi.advanceTimersByTime(200);
    await way.to('t93'); await way.to('t94'); vi.advanceTimersByTime(100);
    expect([did, topOf('t94')]).toEqual([['goes', 'goes', 'goes', 'put'], 12]);
  });

  test('a few pixels aren’t a way: at once', async () => {
    page.scrollTop = 1500;
    await way.to('t95');
    expect([did, page.sent, page.scrollTop, way.headed()]).toEqual([['put'], null, 1488, 't95']);
  });

  test('one that is far, or for whoever wants no motion: at once', async () => {
    page.scrollTop = Infinity;
    await way.to('t91');
    expect([did, page.sent, topOf('t91'), way.headed()]).toEqual([['put'], null, 12, 't91']);
    smooth = false;
    await way.to('t92');
    expect([did, page.sent, topOf('t92'), way.headed()]).toEqual([['put', 'put'], null, 12, 't92']);
  });

  test('one that isn’t on the page: it is brought there first', async () => {
    await way.to('t40');
    expect([did, topOf('t40'), way.headed()]).toEqual([['reach t40', 'put'], 12, 't40']);
    // It can’t be: the page stays, and is headed nowhere.
    reached = () => false;
    await way.to('t7');
    expect([did, way.headed()]).toEqual([['reach t40', 'put'], null]);
  });

  test('sent somewhere else while that one was coming, it goes there no more', async () => {
    let come = (_: boolean) => {};
    reached = () => new Promise((r) => { come = r; });
    const there = way.to('t40');
    expect(way.headed()).toBe('t40');
    way.over();
    expect(way.headed()).toBeNull();
    shows(35, 45, 300, true); come(true); await there;
    expect([did, way.headed()]).toEqual([[], null]);
  });

  test('moved by hand while that one was coming: the page is another by then, and it is put there', async () => {
    let come = (_: boolean) => {};
    reached = () => new Promise((r) => { come = r; });
    const there = way.to('t40');
    page.dispatchEvent(new Event('wheel'));
    shows(35, 45, 300, true); come(true); await there;
    expect([did, topOf('t40'), way.headed()]).toEqual([['put'], 12, 't40']);
  });

  test('a key that moves nothing, once it is there: it is there still, and is put right no more', async () => {
    await way.to('t91');
    page.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Shift' }));
    expect(way.headed()).toBe('t91');
    page.turns[0]!.height = 380;
    held(page as never);
    expect([topOf('t91'), did]).toEqual([92, ['put']]);
  });

  test('held there while what is around takes its height, until something else moves the page', async () => {
    await way.to('t91');
    page.turns[0]!.height = 380;
    held(page as never);
    expect([topOf('t91'), way.headed()]).toEqual([12, 't91']);
    way.over(); page.scrollTop = 900;
    held(page as never);
    expect([page.scrollTop, way.headed()]).toEqual([900, null]);
  });

  test('its turn goes from the page: it is headed there no more', async () => {
    await way.to('t91');
    page.turns[1]!.gone = true;
    expect(way.headed()).toBeNull();
  });

  test('moved by hand on the way, the page stays where it was moved', async () => {
    page.scrollTop = 1500;
    await way.to('t93');
    page.dispatchEvent(new Event('wheel'));
    expect(way.headed()).toBeNull();
    page.scrollTop = 1200; page.dispatchEvent(new Event('scrollend'));
    expect([page.scrollTop, did]).toEqual([1200, ['goes']]);
  });

  test('up and down, from where the page is headed: pressed again before it is there', async () => {
    page.scrollTop = 1500;
    await way.by(-1);
    expect([way.headed(), page.sent?.top]).toEqual(['t94', 1188]);
    // The keys that ask for the next one are no moving by hand.
    for (const key of ['Alt', 'ArrowUp']) page.dispatchEvent(Object.assign(new Event('keydown'), { key, altKey: true }));
    await way.by(-1);
    expect([way.headed(), page.sent?.top]).toEqual(['t93', 888]);
    page.arrives();
    expect([way.headed(), topOf('t93')]).toEqual(['t93', 12]);
    await way.by(1); page.arrives(); await way.by(1); page.arrives();
    expect([way.headed(), topOf('t95')]).toEqual(['t95', 12]);
    // Any other key is.
    await way.by(1);
    page.dispatchEvent(Object.assign(new Event('keydown'), { key: 'PageUp', altKey: false }));
    expect(way.headed()).toBeNull();
  });

  test('up is first of all to the beginning of what is being read', async () => {
    page.scrollTop = 1650;
    expect([way.next(-1), way.next(1)]).toEqual(['t95', 't96']);
    await way.by(-1); page.arrives();
    expect([topOf('t95'), way.next(-1), way.next(1)]).toEqual([12, 't94', 't96']);
  });

  test('of the last ones, that can’t come to the top, one goes from each to the next all the same; after the last, the end', async () => {
    page.scrollTop = Infinity;
    const seen: (string | null)[] = [];
    for (let i = 0; i < 3; i++) { await way.by(-1); if (page.sent) page.arrives(); seen.push(way.headed()); }
    expect([seen, page.scrollTop]).toEqual([['t98', 't97', 't96'], 1788]);
    for (let i = 0; i < 3; i++) { await way.by(1); if (page.sent) page.arrives(); seen.push(way.headed()); }
    expect([seen.slice(3), page.scrollTop, did.includes('end')]).toEqual([['t97', 't98', 't99'], 2500, false]);
    await way.by(1);
    expect([did.at(-1), way.headed()]).toEqual(['end', null]);
  });

  test('past the first on the page: the one before it, wherever it is; all of them are asked for when they aren’t known', async () => {
    prompts = { marks: marks.slice(90), whole: false };
    page.scrollTop = 12; await way.to('t90'); did = [];
    await way.by(-1);
    expect([did, way.headed()]).toEqual([['all', 'reach t89', 'put'], 't89']);
  });

  test('the very first is at the very top, and there is nothing over it: pressed again, it stays there', async () => {
    shows(0, 9); page.over = 20; page.scrollTop = 700;
    await way.to('t0');
    expect(page.sent).toEqual({ top: 0, behavior: 'smooth' });
    page.arrives(); did = [];
    for (let i = 0; i < 3; i++) await way.by(-1);
    expect([did, page.scrollTop, way.headed(), way.next(1)]).toEqual([[], 0, 't0', 't1']);
  });

  test('over the first there may be something nobody asked for: up once more is the very top, however fast it is pressed', async () => {
    shows(0, 9); page.over = 600; page.scrollTop = 588 + 300;
    for (let i = 0; i < 4; i++) await way.by(-1);
    // Sent there once, however many times.
    expect([did, page.sent]).toEqual([['goes', 'goes'], { top: 0, behavior: 'smooth' }]);
    // On its way there, down is the first.
    expect([way.next(-1), way.next(1)]).toEqual(['start', 't0']);
    page.arrives();
    expect([page.scrollTop, way.headed(), way.next(-1), way.next(1)]).toEqual([0, null, 'start', 't0']);
    did = []; await way.by(-1);
    expect(did).toEqual([]);
    await way.by(1);
    expect(page.sent).toEqual({ top: 588, behavior: 'smooth' });
    // For whoever wants no motion, at once.
    page.arrives(); smooth = false;
    await way.by(-1);
    expect([page.sent, page.scrollTop, way.headed()]).toEqual([null, 0, null]);
  });

  test('far from the end, down goes on through what isn’t on the page', async () => {
    await way.to('t40');
    page.scrollTop = Infinity; did = [];
    expect(way.next(1)).toBe('t45');
    await way.by(1); await way.by(1);
    expect([did, way.headed()]).toEqual([['put', 'reach t46', 'put'], 't46']);
  });

  test('in the middle of a turn too long for a page', async () => {
    now = { turns: [], apart: [turn(40, { id: 'x', of: 't40', part: 'middle' })], older: true };
    page.turns = [{ id: 'x', height: 5000 }]; page.scrollTop = 700;
    expect([way.next(-1), way.next(1)]).toEqual(['t40', 't41']);
  });

  test('whoever listens hears where it is headed, each time it changes', async () => {
    page.scrollTop = 1500; told = 0;
    await way.to('t93'); expect(told).toBe(1);
    page.arrives(); expect(told).toBe(2);
    way.over(); expect(told).toBe(3);
    way.over(); expect(told).toBe(3);
  });
});

test('the keys: up and down with Option or Alt alone', () => {
  const key = (k: string, o = {}) => stepOf({ key: k, altKey: true, metaKey: false, ctrlKey: false, shiftKey: false, ...o });
  expect([key('ArrowUp'), key('ArrowDown'), key('ArrowLeft'), key('ArrowUp', { altKey: false })]).toEqual([-1, 1, null, null]);
  expect([key('ArrowUp', { shiftKey: true }), key('ArrowUp', { metaKey: true }), key('ArrowUp', { ctrlKey: true })]).toEqual([null, null, null]);
});
