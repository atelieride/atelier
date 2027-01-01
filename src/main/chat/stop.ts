// Claude stopped from the chat, as a person would from the terminal, and what comes back to its box then: the messages in
// Claude Code's own line, and one that Claude had said nothing to. The chat has them again, as they were written.
import type { FromBridge } from '@shared/chat/bridge';
import type { NotSent } from '@shared/chat/pending';
import { commandOf } from '@shared/chat/text';
import type { Told } from './became';
import { inBox, isShell, labelOf, shows, standsFor, unnumbered, type Box } from './box';
import { not, pause, type Ear, type Hand, type Held, type Not, type Shut } from './hand';
import { into, type Outgoing } from './send';

/** A message that Claude Code has, as it tells it. `mine`: as the chat sent it, when it did. */
export interface Theirs extends Told { mine: Outgoing | null }
/** One that came back, to be sent again as it was. `of`: which it is of those told of; null: none of them. */
export type Back = Outgoing & { of: number | null };

/** What is known of the messages Claude Code has. `prompt`: what the turn began with; `line`: what waits, first come first. */
export interface Known { prompt: Theirs | null; line: readonly Theirs[] }

/** `line`: messages that waited, and are the chat's again. `stays`: something came back that only the terminal can send: it is in its box. `left`: what a person had there, when it couldn't be put back. */
interface Rest { line?: Back[]; stays?: true; left?: string }
/** `prompt`: the message Claude had said nothing to, or one nobody told of. 'idle': there is nothing to stop. */
export type Stopped = ({ ok: true } | Not<Shut | 'busy' | 'idle'>) & Rest & { prompt?: Outgoing };
/** 'went': it isn't in line any more. 'image': a picture is in line that only the terminal can send. `again`: those that had to come out with it, and are in line again. */
export type TakenBack = ({ ok: true; message: Outgoing } | Not<Shut | 'busy' | 'draft' | 'went' | 'image'>) & Rest & { again?: Back[] };

/** The keypad's: the arrow's own, which brings old prompts too, would be a draft to who follows the keys. */
const UP = '\u001b[57419u';
/** What an Up did is told in 3 ms, and drawn a little later. */
const UP_MS = 300, DRAWN_MS = 100;
/** Esc goes again where the same turn still runs after this long, and Claude Code has got to it: a list, a panel or vim's own mode took it. */
const AGAIN_MS = 150, MOST = 6;
/** Not that soon with no turn: twice in a moment opens a menu, where there is nothing to stop. */
const ALONE_MS = 1100, MOST_ALONE = 2;
/** How long after a stop a prompt is back in the box, at most, also one that a hook was looking at; and what is still in line begins. */
const BACK_MS = 120, HOOK_MS = 500, LINE_MS = 1000;
/** A command for the shell that is stopped works again for a moment before it rests. */
const NEXT_MS = 60;
const LOOK_MS = 10;

interface Came { was: Theirs | null; message: Outgoing }

/** Without the numbers of its pictures and of what was pasted, which are others each time. */
const bare = (text: string): string => unnumbered(text.replace(/\[Image #\d+\] ?/g, '\ufffc')).trim();
/** How the box has them again: as they were, back from Claude Code's 'line'; or 'made' by it of what it told Claude. */
type Again = 'line' | 'made';

/**
 * What it may show of one, with a label in place of what was pasted. One break at the end of that, and one right behind
 * it, aren't in what Claude is told, nor in what is made of it: whether they were in what somebody typed there isn't known.
 */
function shownAs({ text, pasted = [], mine }: Theirs, again: Again): string[] {
  if (text === null) return [];
  const ways = again === 'made' ? [{ end: mine ? -1 : 0, behind: -1 }] : [{ end: 0, behind: 0 }, ...(mine || pasted.length === 0 ? [] : [{ end: 0, behind: -1 }, { end: 1, behind: 0 }, { end: 1, behind: -1 }])];
  const ends = (its: string, end: number) => (end < 0 ? its.replace(/\n$/, '') : its + '\n'.repeat(end)), begins = (its: string, behind: number) => (behind < 0 ? its.replace(/^\n/, '') : its);
  return ways.map(({ end, behind }) => pasted.reduceRight((s, { from, to }) => s.slice(0, from) + labelOf(ends(s.slice(from, to), end), 1) + begins(s.slice(to), behind), text));
}

/** What the box shows shortened, whole: as the last messages of `line` that it is. */
function whole(text: string, line: readonly Theirs[], again: Again): string {
  const all = line.map((t) => shownAs(t, again)), first = all.findLastIndex((ways) => ways.length === 0) + 1;
  // Those of somebody else are taken to be all of one way: no more is tried.
  for (let way = 0; way < Math.max(0, ...all.map((ways) => ways.length)); way++) for (let from = first; from < line.length; from++) {
    const its = all.slice(from).map((ways) => (ways[way] ?? ways[0]!).trimEnd()).join('\n');
    if (shows(bare(text), bare(its))) return its;
  }
  return text;
}

/** What the box holds, as the messages of `line` it is made of: the last ones, one after the other. What isn't any of them is one of its own. */
function apart(text: string, line: readonly Theirs[], again: Again, shell: boolean): Came[] {
  const came: Came[] = [], rest = whole(text, line, again).split('\n');
  for (const was of line.toReversed()) {
    if (rest.length === 0) break;
    const its = (from: number): string => rest.slice(from).join('\n');
    // Of a command it is only known that it is there: it is the last thing that reads as one.
    const from = was.text === null ? rest.findLastIndex((l, i) => l.startsWith('/') && commandOf(its(i)))
      : shownAs(was, again).map((s) => [rest.length - s.split('\n').length, s] as const).find(([at, s]) => at >= 0 && shows(bare(its(at)), bare(s)))?.[0] ?? -1;
    if (from < 0) continue;
    const text = its(from);
    rest.length = from;
    const theirs: Pick<Outgoing, 'text' | 'pasted'> = was.pasted ? { text: was.text!, pasted: was.pasted } : { text: text.trimEnd() };
    came.unshift({ was, message: was.mine ?? { ...theirs, as: shell ? 'shell' : was.text === null ? 'command' : 'words', images: [] } });
  }
  const other = rest.join('\n').trimEnd();
  if (other !== '') came.unshift({ was: null, message: { text: other, as: shell ? 'shell' : other.startsWith('/') && commandOf(other) ? 'command' : 'words', images: [] } });
  return came;
}

/** The messages Claude Code put back in the box, out of it again; null: only the terminal can send them, and there they stay. */
async function outOfBox(h: Held, line: readonly Theirs[], again: Again): Promise<Came[] | null> {
  const { ok, text = '' } = await h.ask({ t: 'read' });
  // Beside a person's letters nobody could tell what is whose.
  if (!ok || !h.alone || h.mixed) return null;
  let came = apart(text, line, again, false);
  if (came.some((c) => !c.was?.mine)) {
    await pause(DRAWN_MS);
    const shell = await isShell(h);
    if (shell === null) return null;
    if (shell) came = apart(text, line, again, true);
  }
  if (came.some((c) => !c.was?.mine && standsFor(c.message.text))) return null;
  await h.ask({ t: 'fill', text: '' });
  return came;
}

/**
 * What waits in line, back in the box and out of it: with one Up all that came after the last command, with the next what
 * was before it. All of it, or as far as `one`. `stuck`: Claude Code gets to nothing, and will have it in its box when it does.
 */
async function outOfLine(h: Held, box: Box, line: readonly Theirs[], one?: Theirs): Promise<{ came: Came[]; stays?: true; stuck?: true }> {
  const came: Came[] = [];
  let still = [...line];
  while (one ? still.includes(one) : still.length > 0) {
    // An Up beside a person's letters would be one more key of theirs.
    if (h.over() || !(await h.ask({ t: 'fill', text: '' })).ok) break;
    const ear = h.listen(), isBack = (m: FromBridge) => m.t === 'box' && m.by !== 'clear';
    try {
      if (box.type(UP)) break;
      let back = await ear.first(isBack, UP_MS);
      if (!back) {
        if (!await h.caughtUp()) return { came, stays: true, stuck: true };
        back = await ear.first(isBack, 0);
      }
      if (back?.t !== 'box') break;
      // Nothing is in line any more: this is a prompt from before.
      if (back.by === 'history') { await h.ask({ t: 'fill', text: '' }); break; }
      const some = await outOfBox(h, still, 'line');
      if (!some) return { came, stays: true };
      came.push(...some);
      still = still.filter((t) => !some.some((c) => c.was === t));
    } finally {
      ear.end();
    }
  }
  return { came };
}

/** 'rest': what Claude was at is over; 'back': and Claude Code put in the box what it had said nothing to; 'next': something else is under way already; 'stuck': it gets to nothing; null: it goes on. */
type Outcome = 'rest' | 'back' | 'next' | 'stuck' | null;

/**
 * What came of an Esc on this turn, or on what runs with none. At rest Claude Code says so, but not while agents go on
 * behind; a turn is said to be over only once a person's hook has ended, which may take longer. What is in line begins at
 * once, or after a hook that looks at it first: rest is sure only after `sure`.
 */
async function outcome(h: Held, ear: Ear, turn: string | null, sure: number): Promise<Outcome> {
  let rested = false, was: Outcome = null, since = Date.now(), last = false;
  for (const end = since + (turn === null ? ALONE_MS : AGAIN_MS); ; await pause(LOOK_MS)) {
    // Each in its turn: they come in any order, and the ear forgets what came before the one it is asked for.
    for (let m; (m = await ear.first((x) => (x.t === 'state' && x.status === 'idle') || (x.t === 'box' && x.by === 'engine'), 0)); rested = true) if (m.t === 'box') return 'back';
    const { turn: now, status } = h.live();
    if (now && now.id !== turn) return 'next';
    const is: Outcome = now && !rested ? null : status === 'idle' ? 'rest' : rested ? 'next' : turn !== null ? 'rest' : null;
    if (is !== was) { was = is; since = Date.now(); }
    if (is !== null) { if (Date.now() - since >= (is === 'rest' ? sure : NEXT_MS)) return is; continue; }
    if (last) return null;
    if (Date.now() < end) continue;
    // Two of them for a Claude that is late would be one too many: at rest they clear a draft, or open a menu.
    if (!await h.caughtUp()) return 'stuck';
    last = true;
  }
}

/** Esc, as often as it takes: until Claude is at rest or, to `send`, at what was in line. */
async function press(h: Held, prompt: Theirs | null, line: readonly Theirs[], how: 'stop' | 'send'): Promise<({ ok: true } | Not<'gone' | 'silent'>) & { came?: Came[]; stays?: true }> {
  const ear = h.listen();
  try {
    let over: string | null = null;
    for (let n = 0, alone = 0; n < MOST && alone < MOST_ALONE; n++) {
      const turn = h.live().turn?.id ?? null;
      if (turn === null) alone++;
      // The checks are held for five seconds.
      if (n > 0) await h.hold();
      if (!h.escape()) return not('gone');
      const now = await outcome(h, ear, turn, line.length > 0 ? LINE_MS : turn === null || turn === over ? HOOK_MS : BACK_MS);
      if (now === 'back') {
        const came = await outOfBox(h, prompt ? [prompt, ...line] : line, 'made');
        return came ? { ok: true, came } : { ok: true, stays: true };
      }
      if (now === 'stuck') break;
      if (now === 'next') over = turn;
      if (now === 'rest' || (now === 'next' && how === 'send')) return { ok: true };
    }
    return not('silent');
  } finally {
    ear.end();
  }
}

/** In the order they were in. */
const told = (line: readonly Theirs[], came: readonly Came[]): Back[] => came
  .map(({ was, message }) => ({ of: was && line.includes(was) ? line.indexOf(was) : null, ...message }))
  .sort((a, b) => (a.of ?? -1) - (b.of ?? -1));
const inLine = (line: readonly Theirs[], came: readonly Came[]): { line?: Back[] } => (came.length > 0 ? { line: told(line, came) } : {});

/**
 * Stops Claude. What is in line would go in at once: it is taken back first, and nothing is sent, unless that is what is
 * wanted. `known`: asked once the terminal is the chat's; until then something may still go in line.
 */
export async function stop(hand: Hand, id: string, known: () => Known, how: 'stop' | 'send'): Promise<Stopped> {
  return hand.with(id, async (h): Promise<Stopped> => {
    const { turn, status } = h.live(), { prompt, line } = known();
    if (status === 'idle' || (!turn && status !== 'busy')) return not('idle');
    const stopped = async (before: { came: Came[]; stays?: true }): Promise<Stopped> => {
      const { came = [], ...done } = await press(h, prompt, line.filter((t) => !before.came.some((c) => c.was === t)), how);
      const first = came.find((c) => c.was === null || c.was === prompt);
      return { ...done, ...(first ? { prompt: first.message } : {}), ...inLine(line, [...before.came, ...came.filter((c) => c !== first)]), ...(before.stays ? { stays: true } : {}) };
    };
    const had = how === 'stop' && line.length > 0 && h.alone
      ? await inBox(h, async (box) => { const done = await stopped(await outOfLine(h, box, line)); return { ok: true as const, done, stays: done.stays }; }) : null;
    // Nothing waits, or the box can't be had now: what goes in then is stopped too.
    return { ...had?.ok ? had.done : await stopped({ came: [] }), ...(had?.left === undefined ? {} : { left: had.left }) };
  }, { urgent: true });
}

/** One of the messages in line, `which`, is the chat's again. Those that come back with it go in line again, in their order. `known`: as for a stop. */
export async function takeBack(hand: Hand, id: string, known: () => { line: readonly Theirs[]; which: number }): Promise<TakenBack> {
  return hand.with(id, async (h): Promise<TakenBack> => {
    const { line, which } = known(), wanted = line[which];
    if (!wanted) return not('went');
    if (line.some((t) => !t.mine && t.text !== null && standsFor(t.text))) return not('image');
    const done = await inBox(h, async (box): Promise<TakenBack> => {
      const { came, stays, stuck } = await outOfLine(h, box, line, wanted);
      if (stays) return { ...not(stuck ? 'silent' : 'image'), stays, ...inLine(line, came) };
      const one = came.find((c) => c.was === wanted), others = came.filter((c) => c !== one), again: Came[] = [];
      while (others.length > 0 && !await h.hold() && (await into(h, box, others[0]!.message)).ok) again.push(others.shift()!);
      return { ...(one ? { ok: true, message: one.message } : not('went')), ...inLine(line, others), ...(again.length > 0 ? { again: told(line, again) } : {}) };
    });
    return !done.ok && done.why === 'changed' ? { ...done, why: 'busy' } : done as TakenBack;
  });
}
