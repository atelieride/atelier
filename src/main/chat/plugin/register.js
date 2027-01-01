// The line this Claude Code session keeps with Atelier, for its chat. It watches: every event goes on as it came, and what
// was noted of it is told on a connection of its own, which nothing waits for; without anybody there, or outside Atelier,
// nothing is. What Atelier may ask of it is in `order`: to put a text in Claude's box, never the Enter that sends it. All it
// holds or stops is what would go wrong around that Enter: a permission check just then, a text that isn't the one put there.
const LINE = ['/usr/bin/nc', '-U', 'ATELIER_CHAT_SOCK'];
/** A file that is there while somebody is at the other end. */
const SIGN = 'ATELIER_CHAT_SOCK';

/** Characters: of a piece of text in one message, of all that may wait to be said, of a message. */
const PIECE = 65_536, WAITING = 1_000_000, MESSAGE = 900_000;
/** What a person says to Claude, wherever they are. */
const PEOPLE = new Set(['composer', 'bridge', 'sdk']);
/** Before it calls Atelier again: longer each time, up to the last; not that long where a look says that nobody is there. */
const FIRST_MS = 100, SOON_MS = 5000, LAST_MS = 15_000;
/** How long permission checks wait at most, whatever becomes of Atelier. */
const HOLD_MS = 5000;
/** Changes to Claude's box Atelier hears of: an Enter took it, a prompt from before is there, Claude Code put a text back. */
const CHANGES = new Set(['clear', 'history', 'engine']);
const LATE = 'Atelier was changing something in this session, so it asks to be sure.', STOPPED = 'Atelier stopped this: it isn\'t what was written in the chat.';

// How things stand. `asked`: the transcript's line of what Claude answers. `step`: the answer being written, block by block;
// `fails`: how many times the API couldn't, since it was asked for it, and `again`: it is being asked once more.
let status = 'idle', waitingFor, mode, modes = 0;
let turn = null, asked = null, step = null, steps = 0, fails = 0, again = false;

// The connection: `line` while Atelier is told things there; `out`: what waits to be told.
let going = false, line = null, secret, out = [], waiting = 0;
let wake = () => {}, poke = () => {}, hangUp = () => {};

function say(m) {
  if (line === null) return;
  const last = out.at(-1);
  if (m.t === 'text' && last?.t === 'text' && last.i === m.i && last.s.length + m.s.length <= PIECE) last.s += m.s;
  else out.push(m);
  waiting += m.t === 'text' ? m.s.length : 100;
  // Nobody listens: told again from here when somebody does.
  if (waiting > WAITING) hangUp(); else wake();
}

const short = (m, instead) => (JSON.stringify(m).length <= MESSAGE ? m : instead);

/** How things stand, for who has just come. An answer too long to be told again isn't: the next one will be. */
function now() {
  const all = { t: 'now', status, for: waitingFor, mode, turn, step, retry: again ? fails : undefined };
  return short(all, { ...all, step: null });
}

function begin() {
  step = { n: ++steps, blocks: [] };
  say({ t: 'step', n: step.n });
}

function block(i, kind, about) {
  again = false;
  let b = step.blocks.find((x) => x.i === i);
  if (!b) {
    step.blocks.push(b = { i, kind, ...about, s: '' });
    say({ t: 'block', i, kind, ...about });
  }
  return b;
}

function more(i, s) {
  block(i, 'text').s += s;
  for (let at = 0; at < s.length; at += PIECE) say({ t: 'text', i, s: s.slice(at, at + PIECE) });
}

/** A piece of the answer. */
function hear(p) {
  if (p.kind === 'text') more(p.index, p.text);
  else if (p.kind === 'input') more(p.index, p.json);
  else if (p.kind === 'tool') block(p.index, 'tool', { tool: p.name, id: p.id });
  else if (p.kind === 'thinking') block(p.index, 'thinking');
}

const KINDS = { text: 'text', thinking: 'thinking', redacted_thinking: 'thinking', tool_use: 'tool' };

/** A line of the conversation is in the transcript. */
function kept({ door, uuid, origin, message }) {
  if (door === 'prompt' || door === 'command' || (door === 'delivery' && PEOPLE.has(origin.kind))) {
    asked = uuid;
    if (turn) tell({ ...turn, line: asked });
  } else if (door === 'response') {
    // Claude Code's own words where Claude's stopped: no block of its answer.
    if (origin?.model === '<synthetic>') return;
    message.content.forEach((c, k) => {
      // A call by its id, the others in their order.
      const b = step?.blocks.find((x) => x.kind === KINDS[c.type] && !x.row && (x.kind !== 'tool' || x.id === c.id));
      if (!b) return;
      b.row = k === 0 ? uuid : `${uuid}:${k}`;
      say({ t: 'row', n: step.n, i: b.i, id: b.row });
    });
  } else if (door === 'tool-result') {
    for (const { tool_use_id: id } of message.content) {
      const b = step?.blocks.find((x) => x.kind === 'tool' && x.id === id);
      if (!b) continue;
      b.done = true;
      say({ t: 'done', id });
    }
  } else if (door === 'notice' && message.name === 'api_error' && step) {
    again = true;
    say({ t: 'retry', n: ++fails });
    begin();
  }
}

function tell(t) {
  turn = t;
  say({ t: 'turn', ...t });
}

/** Takes note of what happens. Whatever goes wrong with that is no business of Claude Code's. */
function note($, what) {
  if (!going) {
    going = true;
    keep($).catch(() => {});
  }
  try { what(); } catch { /* it isn't told */ }
}

/** The line, for as long as this process lives: opened again whenever it is cut. */
async function keep($) {
  const terminal = await $.env.get('ATELIER_TERMINAL_ID');
  if (!terminal) return;
  const { version } = await $.session.version(), code = !/^(0|false|no|off)?$/i.test(await $.env.get('CLAUDE_CODE_EXPERIMENTAL_CODE_MODE') ?? '');
  secret ??= (await $.state.get({ plugin: 'atelier-chat', key: 'secret' }).catch(() => null))?.value;
  for (let wait = FIRST_MS, there; ; wait = Math.min(wait * 2, there ? LAST_MS : SOON_MS)) {
    // No program is started for nobody.
    there = await $.fs.exists(SIGN).catch(() => true);
    if (there && await talk($, { t: 'hello', v: 1, terminal, session: await $.session.id(), version, can: ['write'], ...(code && { code }), secret }).catch(() => false)) wait = FIRST_MS;
    await Promise.race([$.clock.sleep(wait), new Promise((r) => { poke = r; })]);
  }
}

/** One connection, until it is cut. Whether Atelier let it in. */
async function talk($, hello) {
  const { token } = await $.process.open({ argv: LINE });
  const close = () => $.process.close({ token }).catch(() => {});
  let buf = '', welcome = false;
  try {
    await $.process.send({ token, text: `${JSON.stringify(hello)}\n` });
    for (;;) {
      const piece = await $.process.read({ token });
      if (piece.stream === undefined) return welcome;
      if (piece.stream !== 'stdout') continue;
      const lines = (buf + piece.text).split('\n');
      buf = lines.pop();
      for (const l of lines) {
        let m = null; try { m = JSON.parse(l); } catch { /* not for us */ }
        if (welcome) void obey($, m);
        if (welcome || m?.t !== 'welcome') continue;
        welcome = true;
        secret = m.secret ?? secret;
        remember($);
        await askMode($);
        // From here on whatever is noted is said, after how things stand now.
        line = token;
        out = [now()];
        hangUp = () => { line = null; void close(); };
        speak($, token).catch(close);
      }
    }
  } finally {
    line = null;
    void close();
  }
}

// What Atelier asked for. `held`: permission checks wait; `wanted`: what the next thing to go in from Claude's box has to be;
// it is `gone` once an Enter took it.
let held = null, holds = 0, wanted = null;

function letGo(how) {
  held?.end(how);
  held = wanted = null;
}

/** What is in the box. A text of nothing put there says whether something is open over it, and moves nothing. */
async function box($) {
  const { isFilled, refusal } = await $.prompt.fill({ text: '', mode: 'insert' });
  return isFilled ? { text: (await $.prompt.read()).text } : { why: refusal };
}

async function hold($) {
  const mine = ++holds; // First of all its end: without one there is no hold.
  $.clock.after(HOLD_MS, () => { if (mine === holds) letGo('late'); });
  if (!held) { const h = held = {}; h.over = new Promise((r) => { h.end = r; }); }
}

async function fill($, { text, add }) {
  const r = await $.prompt.fill({ text, mode: add ? 'append' : 'replace' });
  return r.isFilled ? { text: r.text } : { why: r.refusal };
}

async function expect($, m) {
  const now = await box($);
  if (now.why) return now;
  if (now.text !== m.text) return { ...now, why: 'changed' };
  if (!held) return { why: 'free' };
  wanted = m;
}

async function commands($) {
  return { commands: (await $.command.list()).slice(0, 2000).map((c) => ({ name: c.name, about: (c.description ?? '').slice(0, 300), from: c.source })) };
}

/** All that Atelier may ask. */
function order($, m) {
  switch (m?.t) {
    case 'hold': return hold($);
    case 'free': return letGo(m.late && 'late');
    case 'read': return box($);
    case 'fill': return fill($, m);
    case 'expect': return expect($, m);
    case 'commands': return commands($);
    default: return null;
  }
}

/** Does what Atelier asks, if it is one of those, and says how it went. */
async function obey($, m) {
  let r;
  try { r = await order($, m); } catch (e) { r = { why: String(e?.message ?? e).slice(0, 300) }; }
  if (r !== null && m.n !== undefined) say(short({ t: 'did', n: m.n, ok: r?.why === undefined, ...r }, { t: 'did', n: m.n, ok: false, why: 'long' }));
}

/** Around what was pasted Claude Code puts tags, and breaks that nothing tells from the text's own; and it leaves out what nobody sees. */
const ADDED = /<\/?pasted_content id="[^"]*">|[\s\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]+/gu;
/** A text without what it does to one. Tags like its own, where a person writes them, it marks. */
const bare = (s, { pasted }) => { const text = s.trim().replace(/<\\(?=\/?pasted_content)/g, '<'); return pasted ? text.replace(ADDED, '') : text; };

/** Whether what goes in now, from the box, is there in place of what Atelier said it would be. */
async function isStray($, e, text, fits) {
  const w = wanted;
  if (!w || e.origin?.kind !== 'composer') return false;
  const ok = fits(w);
  // In line since before, it goes in while Atelier's text is still in the box: nobody pressed Enter on that yet.
  if (!ok && ((await $.prompt.read()).text === w.text || wanted !== w)) return false;
  wanted = null;
  say(ok ? { t: 'heard', waits: e.turnId !== undefined || undefined } : short({ t: 'stray', text }, { t: 'stray', text: '' }));
  return !ok;
}

/** For the copy of this module that takes its place, should Claude Code start its thread again. A cleared conversation forgets it. */
function remember($) {
  if (secret) $.state.set({ plugin: 'atelier-chat', key: 'secret' }, secret).catch(() => {});
}

async function askMode($) {
  const asked = modes, read = await $.state.get({ plugin: 'engine', key: 'mode' }).catch(() => null);
  // Unless it changed meanwhile.
  if (asked === modes && typeof read?.value === 'string') mode = read.value;
}

/** Says what there is to say; what comes meanwhile goes together the next time. */
async function speak($, token) {
  while (line === token) {
    if (out.length === 0) { await new Promise((r) => { wake = r; }); continue; }
    const text = out.splice(0).map((m) => `${JSON.stringify(m)}\n`).join('');
    waiting = 0;
    await $.process.send({ token, text });
  }
}

export function register(on) {
  on('session.start', ($, e, next) => { note($, () => {}); return next(e); });
  on('session.state', ($, e, next) => {
    // What goes in once Claude is done was in line: of Atelier's own Enter nothing more comes.
    if (wanted?.gone && e.status === 'idle') wanted = null;
    note($, () => {
      ({ status, waitingFor } = e);
      say({ t: 'state', status, for: waitingFor });
      if (status === 'idle') remember($);
    });
    return next(e);
  });
  on('state.set', { plugin: 'engine', key: 'mode' }, async ($, e, next) => {
    const set = await next(e);
    note($, () => {
      if (typeof e.value !== 'string' || set.isSet === false) return;
      mode = e.value;
      modes++;
      say({ t: 'mode', mode });
    });
    return set;
  });
  on('prompt.change', ($, e, next) => {
    note($, () => { const { kind } = e.origin; if (CHANGES.has(kind)) say({ t: 'box', by: kind }); if (wanted && kind === 'clear') wanted.gone = true; });
    return next(e);
  });
  on('prompt.submit', async ($, e, next) => (await isStray($, e, e.text, (w) => w.as === 'words' && bare(w.whole ?? w.text, w) === bare(e.text, w)) ? { drop: STOPPED } : next(e)));
  on('command.run', async ($, e, next) => (await isStray($, e, `/${e.command} ${e.args}`.trim(), (w) => w.as === 'command' && w.name === e.command && w.args === e.args.trim()) ? { text: STOPPED } : next(e)));
  on('tool.check', async ($, e, next) => {
    let late = false;
    while (held) late = await held.over === 'late';
    const heard = await next(e);
    return late && heard.decision === 'allow' ? { decision: 'ask', reason: LATE } : heard;
  });
  // What agents do has an `agentId`, and isn't told. Not every door is asked for: what an organization keeps from plugins, Claude is told they missed.
  on('session.append', { door: ['prompt', 'command', 'delivery', 'response', 'tool-result', 'notice'] }, ($, e, next) => { note($, () => { if (e.agentId === undefined) kept(e); }); return next(e); });
  on('turn.start', ($, e, next) => {
    note($, () => {
      if (e.agentId !== undefined) return;
      tell({ id: e.turnId, line: asked });
      poke();
    });
    return next(e);
  });
  on('turn.step', async function* ($, e, next) {
    const ours = e.agentId === undefined && turn !== null && e.turnId === turn.id;
    if (ours) note($, () => { fails = 0; again = false; begin(); });
    const stream = next(e);
    for await (const piece of stream) {
      if (ours) note($, () => hear(piece));
      yield piece;
    }
    return await stream.result;
  });
  on('turn.complete', ($, e, next) => {
    note($, () => {
      if (e.turnId !== turn?.id) return;
      [turn, asked, step, again] = [null, null, null, false];
      if (wanted?.gone) wanted = null; // Nor may it ever rest, with agents that go on behind.
      say({ t: 'end', how: e.reason, ms: e.durationMs });
    });
    return next(e);
  });
}
