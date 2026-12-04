import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { beforeAll, describe, expect, test, type TestContext } from 'vitest';
import { encodeCommand, parseEvent, type SpeechCommand, type SpeechEvent } from '../../src/shared/speech/protocol';
import { systemVersionAtLeast } from '../../src/shared/update-feed';
// @ts-expect-error: untyped .mjs script
import { SPEECH_BINARY } from '../../scripts/build-speech.mjs';

// The real helper, never with the microphone: a plain run gets only commands that leave it closed (assets, prepare,
// quit), and recognition is tested through --selftest, which feeds a file through the same live path the mic's audio
// takes. Apple's speech models are never installed from here (a system-wide download): a case whose model is missing
// is skipped with a notice.

/** macOS's own version: os.release() is Darwin's number. */
function macosVersion(): string {
  if (process.platform !== 'darwin') return '';
  try { return execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(); } catch { return ''; }
}

/** `at`: when each of `lines` arrived, in ms from the helper's start. */
interface Run { code: number | null; lines: string[]; at: number[]; stderr: string }

function run(args: string[], input = '', timeoutMs = 60_000): Promise<Run> {
  return new Promise((resolve, reject) => {
    const began = performance.now();
    const p = spawn(SPEECH_BINARY, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    // When each line ended: a chunk's lines all arrived with it.
    const ends: number[] = [];
    const timer = setTimeout(() => {
      p.kill('SIGKILL');
      reject(new Error(`atelier-speech ${args.join(' ')} timed out\n${out}\n${err}`));
    }, timeoutMs);
    p.stdout.setEncoding('utf8').on('data', (d: string) => {
      const now = performance.now() - began;
      for (const _ of d.matchAll(/\n/g)) ends.push(now);
      out += d;
    });
    p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      const lines: string[] = []; const at: number[] = [];
      out.split('\n').forEach((l, i) => { if (l !== '') { lines.push(l); at.push(ends[i] ?? performance.now() - began); } });
      resolve({ code, lines, at, stderr: err });
    });
    p.stdin.end(input);
  });
}

/** Every line the helper printed is one of the protocol's events. */
function events(r: Run): SpeechEvent[] {
  return r.lines.map((l) => {
    const e = parseEvent(l);
    expect(e, `not a protocol event: ${l}`).not.toBeNull();
    return e as SpeechEvent;
  });
}

const ask = (...commands: SpeechCommand[]): Promise<Run> => run([], commands.map(encodeCommand).join(''));

async function modelState(locale: string): Promise<string | undefined> {
  const e = events(await ask({ t: 'assets', locale }, { t: 'quit' })).find((x) => x.t === 'assets');
  return e?.t === 'assets' ? e.state : undefined;
}

function hasVoice(name: string): boolean {
  return execFileSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8' }).split('\n').some((l) => l.startsWith(`${name} `));
}

function skip(ctx: TestContext, why: string): void {
  console.warn(`speech-helper: skipped, ${why}`);
  ctx.skip(why);
}

const finals = (es: SpeechEvent[]): string => es.flatMap((e) => (e.t === 'final' ? [e.text] : [])).join(' ').toLowerCase();
/** The seconds of audio the helper logged it kept, `when` ("after the dictation", "while the dictation ran"…). */
const kept = (r: Run, when: string): number[] =>
  [...r.stderr.matchAll(new RegExp(`audio kept ${when}: ([\\d.]+) s`, 'g'))].map((m) => Number(m[1]));

/**
 * A self-test of `runs` dictations on one prepared recognizer: ready first, then for each dictation the mic and
 * listening before any text, its finals, and one stopped (not cancelled). Returns each dictation's events.
 */
function dictations(r: Run, runs: number): SpeechEvent[][] {
  expect(r.code, r.stderr).toBe(0);
  const es = events(r);
  expect(es[0]).toEqual(expect.objectContaining({ t: 'ready' }));
  expect(es.filter((e) => e.t === 'error')).toEqual([]);
  const out: SpeechEvent[][] = [];
  let cur: SpeechEvent[] = [];
  for (const e of es.slice(1)) {
    cur.push(e);
    if (e.t === 'stopped') { out.push(cur); cur = []; }
  }
  expect(cur, 'nothing after the last stopped').toEqual([]);
  expect(out).toHaveLength(runs);
  for (const d of out) {
    const kinds = d.map((e) => e.t);
    expect(kinds.slice(0, 2)).toEqual(['mic', 'listening']);
    expect(kinds).toContain('final');
    expect(d[d.length - 1]).toEqual({ t: 'stopped', cancelled: false });
  }
  return out;
}

const skipAll = process.platform !== 'darwin' || !systemVersionAtLeast(macosVersion(), '26.0') || !existsSync(SPEECH_BINARY);

describe.skipIf(skipAll)('atelier-speech', () => {
  let dir = '';
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'atl-speech-')); });

  test('--version prints the protocol version', async () => {
    const r = await run(['--version']);
    expect(r.code).toBe(0);
    expect(r.lines).toEqual(['{"protocol":1}']);
  });

  test('a plain run answers assets, refuses a bad line and an unknown language, and ends on quit', async () => {
    const r = await run([], [
      encodeCommand({ t: 'assets', locale: 'it-IT' }),
      'not json\n',
      '{"t":"prepare","locale":"it-IT","words":[],"extra":1}\n',
      encodeCommand({ t: 'prepare', locale: 'xx-XX', words: [] }),
      encodeCommand({ t: 'quit' })
    ].join(''));
    expect(r.code).toBe(0);
    const es = events(r);
    expect(es).toHaveLength(4);
    // A question about a model is answered on its own, off the command loop: its answer may come after those of the
    // commands sent after it, and still comes before the helper quits.
    const assets = es.filter((e) => e.t === 'assets');
    expect(assets).toEqual([expect.objectContaining({ t: 'assets', locale: 'it-IT' })]);
    expect(['installed', 'supported', 'unsupported']).toContain((assets[0] as { state: string }).state);
    const rest = es.filter((e) => e.t !== 'assets');
    expect(rest[0]).toEqual(expect.objectContaining({ t: 'error', code: 'internal' }));
    expect(rest[1]).toEqual(expect.objectContaining({ t: 'error', code: 'internal' }));
    expect(rest[2]).toEqual(expect.objectContaining({ t: 'error', code: 'locale-unsupported' }));
  });

  // Paths that never open the microphone nor install anything: a start with nothing prepared, a command the protocol
  // doesn't have, a line over the length bound.
  test('a start before any prepare is an error and opens nothing; an unknown command and an over-long line are refused', async () => {
    const r = await run([], [
      encodeCommand({ t: 'start', mode: 'dictation' }),
      '{"t":"nonsense"}\n',
      `{"t":"context","words":["${'x'.repeat(70_000)}"]}\n`,
      encodeCommand({ t: 'assets', locale: 'it-IT' }),
      encodeCommand({ t: 'quit' })
    ].join(''));
    expect(r.code).toBe(0);
    const es = events(r);
    expect(es.map((e) => e.t)).toEqual(['error', 'error', 'error', 'assets']);
    expect(es[0]).toEqual(expect.objectContaining({ code: 'internal', text: expect.stringContaining('before prepare') }));
    expect(es[1]).toEqual(expect.objectContaining({ code: 'internal', text: expect.stringContaining('unknown command') }));
    expect(es[2]).toEqual(expect.objectContaining({ code: 'internal', text: expect.stringContaining('too long') }));
    expect(es.some((e) => e.t === 'mic' || e.t === 'listening')).toBe(false);
  });

  test('stop and cancel with no dictation running end nothing and say nothing wrong', async () => {
    const r = await ask({ t: 'stop' }, { t: 'cancel' }, { t: 'quit' });
    expect(r.code).toBe(0);
    expect(events(r).filter((e) => e.t === 'error' || e.t === 'listening')).toEqual([]);
  });

  test('the end of stdin ends a plain run', async () => {
    const r = await run([], '');
    expect(r.code).toBe(0);
    expect(r.lines).toEqual([]);
  });

  // A question about a model is answered off the command loop: one asked right before quit or the end of stdin still
  // gets its answer before the helper leaves (every case that needs a model asks this way first).
  test('a question about a model asked right before quit or the end of stdin is still answered', async () => {
    for (const end of [encodeCommand({ t: 'quit' }), '']) {
      const r = await run([], encodeCommand({ t: 'assets', locale: 'it-IT' }) + end);
      expect(r.code).toBe(0);
      expect(events(r)).toEqual([expect.objectContaining({ t: 'assets', locale: 'it-IT' })]);
    }
  });

  // The words go in as contextual strings, as Atelier sends them: the helper must take them without an error
  // (dictations() refuses any error event). Only words the recognizer reliably gets are checked: SpeechTranscriber
  // doesn't read contextual strings, so "pull request" still comes out as "pool request".
  test('English: the sentence comes through with the vocabulary sent as context', async (ctx) => {
    if (!hasVoice('Samantha')) return skip(ctx, 'the Samantha voice is missing');
    if ((await modelState('en-US')) !== 'installed') return skip(ctx, "Apple's en-US speech model isn't installed (tests never install it)");
    const file = join(dir, 'en.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'please open a pull request on the main branch']);
    const r = await run(['--selftest', file, '--locale', 'en-US', '--words', 'pull request,main']);
    const [d = []] = dictations(r, 1);
    for (const w of ['open', 'request', 'branch']) expect(finals(d)).toMatch(new RegExp(`\\b${w}\\b`));
  }, 90_000);

  test('Italian: the sentence comes through with the vocabulary sent as context', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const r = await run(['--selftest', file, '--locale', 'it-IT', '--words', 'pull request,main']);
    const [d = []] = dictations(r, 1);
    for (const w of ['apri', 'request', 'branch']) expect(finals(d)).toMatch(new RegExp(`\\b${w}\\b`));
  }, 90_000);

  test('a second dictation works without a new prepare, and carries nothing over from the first', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it-twice.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const r = await run(['--selftest', file, '--locale', 'it-IT', '--words', 'pull request,main', '--runs', '2'], '', 120_000);
    const ds = dictations(r, 2);
    // Words the model hears in this sentence whatever its vocabulary: each dictation has them once, no more.
    for (const d of ds) {
      expect(finals(d).match(/\bapri\b/g)).toHaveLength(1);
      expect(finals(d).match(/\bbranch\b/g)).toHaveLength(1);
    }
    // A dictation keeps no audio, while it runs or once it is over: what was said is not held in memory.
    expect(kept(r, 'while the dictation ran')).toEqual([0, 0]);
    expect(kept(r, 'after the dictation')).toEqual([0, 0]);
  }, 150_000);

  test('a cancelled dictation leaves nothing behind for the next one', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it-cancel.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const r = await run(['--selftest', file, '--locale', 'it-IT', '--runs', '2', '--cancel-first'], '', 120_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    const cut = es.findIndex((e) => e.t === 'stopped');
    expect(es[cut]).toEqual({ t: 'stopped', cancelled: true });
    const second = es.slice(cut + 1);
    expect(second.slice(0, 2).map((e) => e.t)).toEqual(['mic', 'listening']);
    expect(second[second.length - 1]).toEqual({ t: 'stopped', cancelled: false });
    expect(finals(second).match(/\bapri\b/g)).toHaveLength(1);
    expect(finals(second).match(/\bbranch\b/g)).toHaveLength(1);
  }, 150_000);

  // The audio runs before Atelier is told the mic is open: with the announcement held back for 300 ms (3 of the
  // self-test's buffers) the order must still be mic, listening, then levels.
  test('no level event comes before mic and listening, however late they go out', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it-late.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const r = await run(['--selftest', file, '--locale', 'it-IT', '--announce-delay', '300']);
    const [d = []] = dictations(r, 1);
    expect(d.filter((e) => e.t === 'level').length).toBeGreaterThan(0);
  }, 90_000);

  test('level events come ~15 times per second of audio, within the protocol\'s range', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it-level.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const seconds = Number(/estimated duration: ([\d.]+)/.exec(execFileSync('/usr/bin/afinfo', [file], { encoding: 'utf8' }))?.[1]);
    const r = await run(['--selftest', file, '--locale', 'it-IT']);
    const [d = []] = dictations(r, 1);
    const levels = d.flatMap((e) => (e.t === 'level' ? [e.db] : []));
    expect(levels.length / seconds).toBeGreaterThan(13);
    expect(levels.length / seconds).toBeLessThan(17);
    expect(Math.max(...levels)).toBeGreaterThan(-60);
  }, 90_000);

  // Voice mode through the same file path: a sentence, 1.2 s of silence, a second sentence. Voice processing stays off
  // (it needs the real audio devices) and the microphone is never opened.
  test('voice: two sentences with a pause between them give two utterances, in order, and no final', async (ctx) => {
    if (!hasVoice('Samantha')) return skip(ctx, 'the Samantha voice is missing');
    if ((await modelState('en-US')) !== 'installed') return skip(ctx, "Apple's en-US speech model isn't installed (tests never install it)");
    const file = join(dir, 'voice-two.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US'], '', 90_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es[0]).toEqual(expect.objectContaining({ t: 'ready' }));
    expect(es.filter((e) => e.t === 'error')).toEqual([]);
    expect(es.slice(1, 3).map((e) => e.t)).toEqual(['mic', 'listening']);
    expect(es.some((e) => e.t === 'final')).toBe(false);
    const utterances = es.flatMap((e) => (e.t === 'utterance' ? [e] : []));
    expect(utterances).toHaveLength(2);
    expect(utterances[0]?.text.toLowerCase()).toMatch(/first/);
    expect(utterances[1]?.text.toLowerCase()).toMatch(/second/);
    expect((utterances[0]?.speechEnd ?? 0)).toBeLessThan(utterances[1]?.speechEnd ?? 0);
    for (const u of utterances) expect(u.finalizeMs).toBeGreaterThanOrEqual(0);
    // speechStart comes before each utterance's text is final, and every utterance has one.
    const kinds = es.map((e) => e.t).filter((t) => t === 'speechStart' || t === 'utterance');
    expect(kinds).toEqual(['speechStart', 'utterance', 'speechStart', 'utterance']);
    expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
    // The audio a voice capture keeps to hear again is let go with it.
    expect(kept(r, 'after the capture')).toEqual([0]);
  }, 120_000);

  // A Mac under load: the first sentence's words take long to settle, and the second sentence starts meanwhile. Its
  // speechStart still comes after the first sentence's utterance, never between the two.
  test('voice: a second sentence started while the first one still settles is announced after it', async (ctx) => {
    if (!hasVoice('Samantha')) return skip(ctx, 'the Samantha voice is missing');
    if ((await modelState('en-US')) !== 'installed') return skip(ctx, "Apple's en-US speech model isn't installed (tests never install it)");
    const file = join(dir, 'voice-two-slow.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-delay', '1500'], '', 90_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    const kinds = es.map((e) => e.t).filter((t) => t === 'speechStart' || t === 'utterance');
    expect(kinds).toEqual(['speechStart', 'utterance', 'speechStart', 'utterance']);
    const said = es.flatMap((e) => (e.t === 'utterance' ? [e.text.toLowerCase()] : []));
    expect(said[0]).toMatch(/first/);
    expect(said[1]).toMatch(/second/);
  }, 120_000);

  // Playback rendered to a null output (manual rendering): nothing reaches a speaker, nothing opens the microphone.
  test('voice: a play of half a second of PCM silence gives playing then played', async () => {
    const r = await run(['--selftest-voice', '--play', '500', '--rate', '24000'], '', 30_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r).filter((e) => e.t !== 'playbackLevel');
    expect(es).toEqual([{ t: 'playing', id: 'selftest' }, { t: 'played', id: 'selftest' }]);
  });

  test('voice: voices lists the system voices, and a start in voice mode before any prepare opens nothing', async () => {
    const r = await run([], [
      encodeCommand({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800 } }),
      encodeCommand({ t: 'mute' }),
      encodeCommand({ t: 'stopPlayback' }),
      encodeCommand({ t: 'voices' }),
      encodeCommand({ t: 'quit' })
    ].join(''));
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es[0]).toEqual(expect.objectContaining({ t: 'error', code: 'internal', text: expect.stringContaining('before prepare') }));
    expect(es.some((e) => e.t === 'mic' || e.t === 'listening')).toBe(false);
    const v = es.find((e) => e.t === 'voices');
    expect(v?.t === 'voices' && v.list.length).toBeGreaterThan(0);
    expect(v?.t === 'voices' && v.list.every((x) => x.id && x.name && x.lang)).toBe(true);
  });

  // The longer wait after a hanging word comes with the start: one the helper understands gets as far as the missing
  // prepare; a wait shorter than `max`, or a hanging word that is not a lowercase word, is refused as a bad command.
  test('voice: a start with a longer wait after hanging words is understood, and a malformed one refused', async () => {
    const r = await run([], [
      encodeCommand({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, hang: 2500, trailing: ['che', 'dell\'', 'e'] } }),
      '{"t":"start","mode":"voice","voiceProcessing":true,"eou":{"min":500,"max":800,"hang":700}}\n',
      '{"t":"start","mode":"voice","voiceProcessing":true,"eou":{"min":500,"max":800,"hang":2500,"trailing":["Che"]}}\n',
      '{"t":"start","mode":"voice","voiceProcessing":true,"eou":{"min":500,"max":800,"hang":9000}}\n',
      encodeCommand({ t: 'quit' })
    ].join(''));
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es).toEqual([
      expect.objectContaining({ t: 'error', code: 'internal', text: expect.stringContaining('before prepare') }),
      expect.objectContaining({ t: 'error', code: 'internal', text: expect.stringContaining('eou') }),
      expect.objectContaining({ t: 'error', code: 'internal', text: expect.stringContaining('eou') }),
      expect.objectContaining({ t: 'error', code: 'internal', text: expect.stringContaining('eou') })
    ]);
  });

  // Which words belong to which utterance is decided by audio time, on synthetic results (no audio, no model).
  test('voice: words heard while an utterance closes belong to exactly one utterance', async () => {
    const r = await run(['--selftest-voice', '--book']);
    expect(r.code, r.stderr).toBe(0);
    const cases = Object.fromEntries(r.lines.map((l) => { const c = JSON.parse(l) as { case: string; utterances: string[] }; return [c.case, c.utterances]; }));
    // The normal path is unchanged.
    expect(cases['normal']).toEqual(['hello there', 'next one']);
    // A final that lands after the person spoke again is not the next utterance's, and keeps its volatile words.
    expect(cases['late-final']).toEqual(['hello there', 'next one']);
    // A final already there and the volatile words it settled count once.
    expect(cases['final-present']).toEqual(['hello there', 'next one']);
    // A final that starts after the boundary is the next utterance's.
    expect(cases['next-final']).toEqual(['hello', 'second']);
    // A final whose range starts later than its volatile words' (the silence before them left out) still settles them.
    expect(cases['trimmed-final']).toEqual(['Second one.']);
    const whole = Object.fromEntries(r.lines.map((l) => { const c = JSON.parse(l) as { case: string }; return [c.case, c]; }));
    // Words the recognizer settles in two finals, the first one over part of them only, are still settling until the
    // second one comes: the utterance has both.
    expect(whole['split-final']).toEqual({ case: 'split-final', utterances: ['Second one. Third'], settling: [true, false] });
    // A final over all the volatile words that ends before the silence they ran into leaves nothing to wait for.
    expect(whole['whole-final']).toEqual({ case: 'whole-final', utterances: ['Second one.'], settling: [false] });
    // Volatile words with no text leave nothing to wait for: the end of every utterance would wait its whole bound.
    expect(whole['empty-volatile']).toEqual({ case: 'empty-volatile', utterances: ['First sentence.'], settling: [false] });
    // The end of an utterance waits while words are owed, with no volatile words left: the second final, come while it
    // waits, is in the utterance.
    expect(whole['split-final-late']).toEqual({ case: 'split-final-late', utterances: ['Second one. Third'] });
    // Volatile words taken whole run past the boundary: the words taken end where they do.
    expect(whole['through']).toEqual({ case: 'through', utterances: ['First sentence. Second'], through: 3.2 });
    // Dictation does not use the book: its own self-test cases above (finals, second run, cancel) cover it unchanged.
  });

  // The system voice rendered into a null output: the whole sentence plays and `played` follows, also when the engine
  // is rebuilt in the middle of it (a mute, a configuration change).
  test('voice: say renders the whole sentence to a null output and ends with played, with or without a rebuild mid-speech', async (ctx) => {
    if (!hasVoice('Samantha')) return skip(ctx, 'the Samantha voice is missing');
    for (const extra of [[], ['--rebuild-after', '150']]) {
      const r = await run(['--selftest-voice', '--say', 'The quick brown fox jumps over the lazy dog, and then it keeps running for a while.', ...extra], '', 60_000);
      expect(r.code, r.stderr).toBe(0);
      const es = events(r);
      expect(es.filter((e) => e.t !== 'playbackLevel')).toEqual([{ t: 'playing', id: 'selftest' }, { t: 'played', id: 'selftest' }]);
      // The helper reports how long the speech was: the whole sentence is seconds of audio, not one buffer.
      const seconds = Number(/rendered ([\d.]+) s/.exec(r.stderr)?.[1]);
      expect(seconds).toBeGreaterThan(2);
    }
  }, 120_000);

  test('voice: a build that fails before the player is attached tears down cleanly and says error', async () => {
    const r = await run(['--selftest-voice', '--play', '100', '--rate', '24000', '--fail-build'], '', 20_000);
    // Not killed by a signal (an Objective-C exception from detaching a node that was never attached); the failure is an error event.
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.some((e) => e.t === 'error' && e.code === 'internal')).toBe(true);
    expect(es.filter((e) => e.t === 'played')).toEqual([{ t: 'played', id: 'selftest' }]);
  });

  // Two sentences in the system voice, asked for one right after the other as a reply's clauses are: the second one's
  // audio goes on the node only after the whole first one, never chunk by chunk between them.
  test('voice: two sentences said back to back play one after the other', async (ctx) => {
    if (!hasVoice('Samantha')) return skip(ctx, 'the Samantha voice is missing');
    const r = await run(['--selftest-voice', '--say', 'The quick brown fox jumps over the lazy dog, then it keeps running.', '--then', 'A second sentence follows the first one, a little later.'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    expect(events(r).filter((e) => e.t !== 'playbackLevel')).toEqual([
      { t: 'playing', id: 'a' }, { t: 'played', id: 'a' }, { t: 'playing', id: 'b' }, { t: 'played', id: 'b' }
    ]);
    expect(r.stderr).toMatch(/^atelier-speech: scheduled: a×\d+ b×\d+$/m);
  }, 90_000);

  // A cue on its own player node: heard at once over a reply that is still playing (not after it), and a stopPlayback
  // afterwards ends the reply, not the cue.
  test('voice: a cue plays at once over a reply still playing, and stopping the voice ends the reply alone', async () => {
    const r = await run(['--selftest-voice', '--cue'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    expect(events(r).filter((e) => e.t !== 'playbackLevel')).toEqual([
      { t: 'playing', id: 'voice' }, { t: 'playing', id: 'cue' }, { t: 'played', id: 'cue' }, { t: 'played', id: 'voice' }
    ]);
  });

  interface Case { case: string; [k: string]: unknown }
  const cases = (r: Run): Record<string, Case> =>
    Object.fromEntries(r.lines.filter((l) => l.includes('"case"')).map((l) => { const c = JSON.parse(l) as Case; return [c.case, c]; }));

  // Chunks at the same rate but another channel count: each format gets a converter of its own, so every one comes out
  // whole (100 ms at 24 kHz is 4,800 frames at the player's 48 kHz) with its tone in it.
  test('voice: chunks in another channel count at the same rate are converted whole', async () => {
    const r = await run(['--selftest-voice', '--convert'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    for (const name of ['mono', 'stereo', 'mono-again']) {
      expect(c[name]?.['frames'], name).toBeGreaterThan(4700);
      expect(c[name]?.['frames'], name).toBeLessThan(4900);
      expect(c[name]?.['peak'], name).toBeGreaterThan(0.2);
    }
  });

  // An engine's configuration change: one about an engine replaced meanwhile changes nothing on the new one; one about
  // the engine running restarts it; and when a change rebuilds (voice processing on) the engine is a new one.
  test('voice: a configuration change about a replaced engine changes nothing; with a rebuild the engine is new', async () => {
    const r = await run(['--selftest-voice', '--config-change'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    expect(c['stale']).toEqual({ case: 'stale', restarts: 0, sameEngine: true });
    // The same, decided by the handler alone: a change about an older engine that reaches it anyway changes nothing.
    expect(c['stale-build']).toEqual({ case: 'stale-build', restarts: 0, sameEngine: true });
    expect(c['current']).toEqual({ case: 'current', restarts: 1, sameEngine: true });
    expect(c['rebuild']).toEqual({ case: 'rebuild', restarts: 1, sameEngine: false });
    // A change right after a rebuild (the new engine moving the device once more) restarts it: no rebuild loop.
    expect(c['rebuild-again']).toEqual({ case: 'rebuild-again', restarts: 1, sameEngine: true });
    // Each change handled says so on stderr, with how long the engine had run: what a cut sound on someone's headset is
    // read against. Changes about a replaced engine say nothing.
    expect(r.stderr.split('\n').filter((l) => l.includes('configuration change'))).toEqual([
      expect.stringMatching(/^atelier-speech: configuration change \d+ ms after the engine started: it restarts$/),
      expect.stringMatching(/^atelier-speech: configuration change \d+ ms after the engine started: it is built again$/),
      expect.stringMatching(/^atelier-speech: configuration change \d+ ms after the engine started: it restarts$/)
    ]);
  });

  // The system stops the engine under a reply when the device changes rate (a headset switching profile as its
  // microphone opens or closes), and then says so. The reply's audio not yet heard at that moment plays once the engine
  // runs again, restarted or built anew: none of it is skipped.
  test('voice: a reply goes on whole across the engine stopped by a configuration change, restarted or built again', async () => {
    const r = await run(['--selftest-voice', '--config-stop'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    for (const name of ['restart', 'rebuild']) {
      // The stop came in the middle of the reply.
      expect(c[name]?.['beforeStop'], name).toBeGreaterThan(0.5);
      expect(c[name]?.['beforeStop'], name).toBeLessThan(15);
      // All 20 s of it (a few ms less: the converter keeps the last ones), and the chunk cut by the stop again.
      expect(c[name]?.['rendered'], name).toBeGreaterThan(19.5);
    }
  });

  // Voice processing on a headset whose microphone and speaker run at different rates (AirPods: 24 kHz in, 48 kHz out)
  // fails to start with -10875 when the engine's two client sides differ: the engine is tried once more with the
  // speaker's side matched to the microphone's before the microphone opens without it. Each failure names its step, the
  // devices and the formats, so a failure on someone's Mac says why. No engine is built here.
  test('voice: voice processing that fails to start on formats that differ is tried again with them matched, and each failure says why', async () => {
    const r = await run(['--selftest-voice', '--voice-processing'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    expect(c['formats-differ']).toEqual(expect.objectContaining({ tries: ['vp', 'vp-matched'], built: 'vp-matched' }));
    expect(c['formats-differ']?.['logged']).toEqual([
      expect.stringMatching(/^voice processing: starting the engine failed: .*-10875/),
      "voice processing on, with the speaker's client format matched to the microphone's"
    ]);
    expect(c['formats-differ-matched-fails']).toEqual(expect.objectContaining({ tries: ['vp', 'vp-matched', 'plain'], built: 'plain' }));
    expect((c['formats-differ-matched-fails']?.['logged'] as string[]).at(-1)).toBe('voice processing refused, the microphone opens without it');
    // Nothing to match: straight to the microphone without voice processing; nor is a match tried twice.
    expect(c['formats-alike']).toEqual(expect.objectContaining({ tries: ['vp', 'plain'], built: 'plain' }));
    expect(c['matched-already']).toEqual(expect.objectContaining({ tries: ['vp-matched', 'plain'], built: 'plain' }));
    // Without voice processing a failure is the caller's, as before.
    expect(c['plain-fails']).toEqual(expect.objectContaining({ tries: ['plain'], built: 'error', logged: [] }));
    expect(c['matched']).toEqual({ case: 'matched', headset: '24000 Hz 1 ch', alike: null });
    expect(c['report']?.['line']).toBe('starting the engine failed: The operation couldn’t be completed. (com.apple.coreaudio.avfaudio error -10875.); '
      + 'input “Test headset” (bluetooth, 24000 Hz, 1 ch), output “Test headset” (bluetooth, 48000 Hz, 2 ch); '
      + 'engine: microphone 24000 Hz 1 ch → client 24000 Hz 1 ch, speaker client 48000 Hz 2 ch → 48000 Hz 2 ch');
    // This Mac's own defaults, described without being opened (none on a machine with no audio device).
    for (const side of ['input', 'output']) {
      const d = c['devices']?.[side];
      if (d !== null) expect(d, side).toMatch(/^“.+” \([\w -]+, \d+ Hz, \d+ ch\)$/);
    }
  });

  // A headset that refuses voice processing refuses it every time (AirPods: two failed starts, about a second each, at
  // every start of voice mode): the helper remembers, for as long as it runs, the devices that refused it and opens the
  // microphone without it at once on them; and the devices on which it started only with the formats matched, which then
  // start matched. Other devices are still asked, devices that could not be named are never remembered, and a build
  // that doesn't want voice processing is left alone. No engine is built here.
  test('voice: devices that refused voice processing are not asked again while the helper runs', async () => {
    const r = await run(['--selftest-voice', '--voice-processing'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    expect(c['memory']?.['runs']).toEqual([
      { devices: 'airpods', tries: ['vp', 'vp-matched', 'plain'], built: 'plain' },
      { devices: 'airpods', tries: ['plain'], built: 'plain' },
      { devices: 'built-in', tries: ['vp'], built: 'vp' },
      { devices: 'built-in', tries: ['vp'], built: 'vp' },
      { devices: 'headset', tries: ['vp', 'vp-matched'], built: 'vp-matched' },
      { devices: 'headset', tries: ['vp-matched'], built: 'vp-matched' },
      { devices: null, tries: ['vp', 'plain'], built: 'plain' },
      { devices: null, tries: ['vp', 'plain'], built: 'plain' },
      { devices: 'airpods', tries: ['plain'], built: 'plain', plainAsked: true }
    ]);
    expect(c['memory']?.['skipLine']).toBe('voice processing refused before by these devices, the microphone opens without it');
    expect(c['devices']?.['named']).toEqual(expect.any(Boolean));
  });

  // Where an utterance ends, on synthetic times: steady noise louder than the speech threshold never goes silent, so the
  // words that stop changing for 1.5 s end it; words still changing, or no words, don't; silence after a sentence still
  // ends it after 500 ms.
  test('voice: in steady noise an utterance ends once its words have not changed for 1.5 s', async () => {
    const r = await run(['--selftest-voice', '--endpoint'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    expect(c['noise-steady-words']?.['due']).toBeGreaterThanOrEqual(1800);
    expect(c['noise-steady-words']?.['due']).toBeLessThanOrEqual(1900);
    expect(c['noise-steady-words']?.['speechEnd']).toBe(320);
    expect(c['noise-changing-words']?.['due']).toBeNull();
    expect(c['noise-no-words']?.['due']).toBeNull();
    expect(c['silence-after-sentence']).toEqual({ case: 'silence-after-sentence', due: 1520, speechEnd: 990 });
  });

  // A pause after a word that leaves the sentence hanging ("vorrei che", "and the") is the person thinking, not done:
  // the silence that ends the utterance grows from 800 ms to 2.5 s, punctuation the recognizer put after the word
  // included, and the time words may stay the same in steady noise grows as much (1.5 s → 3.2 s). A question mark still
  // ends it after 500 ms, and the hanging word counts only as a whole last word, capitalised only where a sentence
  // starts ("Ma"): further on a capital is a name or a label ("la Serie A").
  test('voice: after a word that leaves the sentence hanging, an utterance ends after 2.5 s of silence', async () => {
    const r = await run(['--selftest-voice', '--endpoint'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    expect(c['silence-after-hanging-word']).toEqual({ case: 'silence-after-hanging-word', due: 3520, speechEnd: 990 });
    expect(c['silence-after-hanging-word-dot']).toEqual({ case: 'silence-after-hanging-word-dot', due: 3520, speechEnd: 990 });
    expect(c['silence-after-hanging-word-comma']).toEqual({ case: 'silence-after-hanging-word-comma', due: 3520, speechEnd: 990 });
    expect(c['silence-after-hanging-word-capital']).toEqual({ case: 'silence-after-hanging-word-capital', due: 3520, speechEnd: 990 });
    expect(c['silence-after-hanging-word-new-sentence']).toEqual({ case: 'silence-after-hanging-word-new-sentence', due: 3520, speechEnd: 990 });
    expect(c['silence-after-capital-label']).toEqual({ case: 'silence-after-capital-label', due: 1800, speechEnd: 990 });
    expect(c['silence-after-hanging-question']).toEqual({ case: 'silence-after-hanging-question', due: 1520, speechEnd: 990 });
    expect(c['silence-after-plain-words']).toEqual({ case: 'silence-after-plain-words', due: 1800, speechEnd: 990 });
    expect(c['silence-after-word-ending-like-one']).toEqual({ case: 'silence-after-word-ending-like-one', due: 1800, speechEnd: 990 });
    expect(c['noise-steady-hanging-word']).toEqual({ case: 'noise-steady-hanging-word', due: 3520, speechEnd: 320 });
  });

  // Half duplex: a reply that starts while the person speaks closes the gate in the middle of a level window. Once it
  // reopens, silence is silence: no speechStart (an utterance with no words would follow it), no level and no audio of
  // the words said before the gate.
  test('voice: a gate closed in the middle of a level window: the silence after it reopens starts no speech', async () => {
    const r = await run(['--selftest-voice', '--gate'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const lines = r.lines.map((l) => JSON.parse(l) as { t?: string; case?: string; step?: string; db?: number });
    const reopened = lines.findIndex((l) => l.case === 'gate' && l.step === 'reopened');
    expect(reopened).toBeGreaterThan(0);
    // The words before the gate were speech, in two whole windows: a gate call that changes nothing leaves the window
    // it falls in alone.
    expect(lines.slice(0, reopened).filter((l) => l.t === 'speechStart')).toHaveLength(1);
    const before = lines.slice(0, reopened).flatMap((l) => (l.t === 'level' ? [l.db!] : []));
    expect(before).toHaveLength(2);
    for (const db of before) expect(db).toBeGreaterThan(-45);
    const after = lines.slice(reopened + 1);
    expect(after.filter((l) => l.t === 'speechStart')).toEqual([]);
    const levels = after.flatMap((l) => (l.t === 'level' ? [l.db] : []));
    expect(levels.length).toBeGreaterThan(0);
    expect(new Set(levels)).toEqual(new Set([-160]));
    expect(after[after.length - 1]).toEqual({ case: 'gate', step: 'after', due: null, peak: 0 });
  });

  // A capture closed in the middle of a word and opened again on the same feed (an unmute, the next dictation): the
  // analyzer gets none of the audio from before the close, which the converter would otherwise hand over first.
  test('a capture opened again gives the analyzer none of the audio from before it closed', async () => {
    const r = await run(['--selftest-voice', '--reopen'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    expect(r.lines.map((l) => JSON.parse(l) as unknown)).toEqual([{ case: 'reopen-voice', peak: 0 }, { case: 'reopen-dictation', peak: 0 }]);
  });

  /** Seconds of audio in a file. */
  const duration = (file: string): number =>
    Number(/estimated duration: ([\d.]+)/.exec(execFileSync('/usr/bin/afinfo', [file], { encoding: 'utf8' }))?.[1]);
  const utterances = (es: SpeechEvent[]): string[] => es.flatMap((e) => (e.t === 'utterance' ? [e.text.toLowerCase()] : []));
  const voiceReady = async (ctx: TestContext): Promise<boolean> => {
    if (!hasVoice('Samantha')) { skip(ctx, 'the Samantha voice is missing'); return false; }
    if ((await modelState('en-US')) !== 'installed') { skip(ctx, "Apple's en-US speech model isn't installed (tests never install it)"); return false; }
    return true;
  };
  const FIRST = 'the quick brown fox jumps over the lazy dog and keeps running far away from the farm';
  /** A long first sentence, 2.5 s of silence, a short second one; and how long the first one lasts, in ms. */
  function twoParts(name: string): { file: string; first: number } {
    const one = join(dir, `${name}-one.aiff`);
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', one, FIRST]);
    const file = join(dir, `${name}.aiff`);
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, `${FIRST}. [[slnc 2500]] second sentence.`]);
    return { file, first: Math.round(duration(one) * 1000) };
  }
  const firstWords = /quick|brown|fox|lazy|dog|running|farm/;
  /** A 16 kHz WAV of a 440 Hz tone and digital silence, in the pieces given (`true`: the tone), with no words. */
  const toneWav = (name: string, pieces: [tone: boolean, ms: number][]): string => {
    const rate = 16000;
    const samples = new Int16Array(Math.round((rate * pieces.reduce((n, [, ms]) => n + ms, 0)) / 1000));
    let at = 0;
    for (const [tone, ms] of pieces) {
      const end = at + Math.round((rate * ms) / 1000);
      if (tone) for (let i = at; i < end; i++) samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000);
      at = end;
    }
    const data = Buffer.from(samples.buffer);
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
    h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
    const file = join(dir, `${name}.wav`);
    writeFileSync(file, Buffer.concat([h, data]));
    return file;
  };

  // A Bluetooth headset that switches to its microphone's profile as voice mode opens it delivers digital silence for a
  // while, and its speaker loses what plays meanwhile: the start cue came out cut. The microphone is announced at its
  // first buffer with sound in it; one that starts silent, once its sound has run 0.5 s (the link settling: AirPods
  // put out a burst there that was taken for speech); one that stays silent (muted in hardware), after 2 s anyway.
  // Buffers of 100 ms; "ready" is the index of the buffer at which it is announced.
  test('voice: the microphone is announced at its first sound, or once a silent start has settled', async () => {
    const r = await run(['--selftest-voice', '--ready'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    const c = cases(r);
    expect(c['sound-first']?.['ready']).toBe(0);
    expect(c['silent-start']?.['ready']).toBe(8);
    expect(c['silent-only']?.['ready']).toBe(19);
    expect(c['sound-then-quiet']?.['ready']).toBe(6);
    // Dither far below any microphone's noise counts as silence.
    expect(c['dither']?.['ready']).toBe(7);
  });

  // The same through a capture: a microphone whose first 800 ms are zeros (then a tone) is announced only once its sound
  // has settled, so the first level Atelier gets is sound, never the headset's silence, and well before the fallback for
  // a microphone that gives nothing; one that sounds from the start is announced at once; one that gives only zeros is
  // still announced. Times from `ready` (the capture starts right after it). No words are needed.
  test('voice: a microphone that starts with digital silence is announced once its sound has settled', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const wav = (name: string, silentMs: number, toneMs: number): string => toneWav(name, [[false, silentMs], [true, toneMs]]);
    const firstLevels = async (file: string): Promise<{ levels: number[]; announced: boolean; after: number }> => {
      const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--stop-after', '3500'], '', 60_000);
      expect(r.code, r.stderr).toBe(0);
      const es = events(r);
      const at = es.findIndex((e) => e.t === 'listening');
      expect(es.slice(0, Math.max(at, 0)).some((e) => e.t === 'level'), 'no level before listening').toBe(false);
      const ready = es.findIndex((e) => e.t === 'ready');
      return { levels: es.slice(at + 1).flatMap((e) => (e.t === 'level' ? [e.db] : [])).slice(0, 3), announced: at >= 0, after: r.at[at]! - r.at[ready]! };
    };
    const soundFirst = await firstLevels(wav('sound-first', 0, 3000));
    expect(soundFirst.after).toBeLessThan(600);
    const silentStart = await firstLevels(wav('silent-start', 800, 2500));
    expect(silentStart.announced).toBe(true);
    expect(silentStart.levels.length).toBeGreaterThan(0);
    for (const db of silentStart.levels) expect(db).toBeGreaterThan(-100);
    expect(silentStart.after).toBeGreaterThanOrEqual(1200);
    expect(silentStart.after).toBeLessThan(2200);
    const silentOnly = await firstLevels(wav('silent-only', 3500, 0));
    expect(silentOnly.announced).toBe(true);
    expect(silentOnly.levels[0]).toBeLessThan(-150);
  }, 90_000);

  // An unmute Atelier asks for is answered once the microphone gives sound, as the start is announced: a headset that
  // switches profile as the microphone reopens delivers digital silence meanwhile and loses what plays, and the unmute
  // cue Atelier plays on the answer came out cut. Levels flow from the unmute on all the same (held Space talks at
  // once). One that reopens on sound is answered at once; a stop before the sound still gets the answer, first.
  test('voice: an unmute is answered once the microphone gives sound again', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    // The capture starts a moment after the file does (up to a second or so): each piece is long enough that a step
    // lands where it is meant to whatever that moment, and the silence after the unmute stays under the 2 s after which
    // a silent microphone is answered anyway.
    const silentThenTone = toneWav('unmute-silence', [[true, 1500], [false, 3000], [true, 3000]]);
    const toneOnly = toneWav('unmute-tone', [[true, 5000]]);
    const between = async (file: string, args: string[]) => {
      const r = await run(['--selftest-voice', file, '--locale', 'en-US', ...args], '', 60_000);
      expect(r.code, r.stderr).toBe(0);
      const es = events(r);
      const on = es.findIndex((e) => e.t === 'muted' && e.muted);
      const off = es.findIndex((e) => e.t === 'muted' && !e.muted);
      return { es, levels: es.slice(on + 1, off).flatMap((e) => (e.t === 'level' ? [e.db] : [])) };
    };
    const MUTED = [{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }];
    const silent = await between(silentThenTone, ['--mute-after', '300', '--unmute-after', '2700', '--stop-after', '6500']);
    expect(silent.es.filter((e) => e.t === 'muted')).toEqual(MUTED);
    expect(silent.levels.filter((db) => db < -150).length, 'the silence after the unmute').toBeGreaterThanOrEqual(3);
    const loud = silent.levels.filter((db) => db > -60).length;
    expect(loud, 'the sound before the answer').toBeGreaterThanOrEqual(4);
    expect(loud).toBeLessThanOrEqual(10);
    const sounding = await between(toneOnly, ['--mute-after', '300', '--unmute-after', '1200', '--stop-after', '2500']);
    expect(sounding.es.filter((e) => e.t === 'muted')).toEqual(MUTED);
    expect(sounding.levels).toEqual([]);
    const stopped = await between(silentThenTone, ['--mute-after', '300', '--unmute-after', '2700', '--stop-after', '3500']);
    expect(stopped.es.filter((e) => e.t === 'muted' || e.t === 'stopped').map((e) => e.t)).toEqual(['muted', 'muted', 'stopped']);
  }, 120_000);

  // A mute (the app's, or the stem's) while the start still waits for the microphone's sound sends the start's `mic` and
  // `listening` first: the capture is on, only closed for now, and Atelier's start must not run out of time waiting.
  test('voice: a mute before the microphone gives sound still announces the start, then the mute', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = toneWav('mute-before-sound', [[false, 1500], [true, 2000]]);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', '300', '--unmute-after', '2500', '--stop-after', '3500'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const kinds = events(r).flatMap((e) => (e.t === 'muted' ? [`muted:${e.muted}`] : ['mic', 'listening', 'stopped'].includes(e.t) ? [e.t] : []));
    expect(kinds).toEqual(['mic', 'listening', 'muted:true', 'muted:false', 'stopped']);
  }, 60_000);

  test('voice: a stop in the middle of a sentence drops its words: no utterance comes out', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-stop');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--stop-after', String(Math.round(first * 0.6))], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.some((e) => e.t === 'volatile'), 'words were heard before the stop').toBe(true);
    expect(utterances(es)).toEqual([]);
    expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
  }, 90_000);

  test('voice: a mute in the middle of a sentence drops its words, and the next sentence after the unmute is heard alone', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-mute');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--unmute-after', String(first + 1000)], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.some((e) => e.t === 'volatile' && firstWords.test(e.text.toLowerCase())), 'the first words were heard').toBe(true);
    const said = utterances(es);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/second/);
    expect(said[0]).not.toMatch(firstWords);
    expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
    // The system's own mute follows the app's, so its gesture (an AirPods stem press) toggles from where the app is.
    expect(r.stderr).toMatch(/system input mute set to true[\s\S]*system input mute set to false/);
  }, 90_000);

  test('voice: the release of hold-to-talk (mute with send) sends the words of the sentence in progress', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-send');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--send'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const said = utterances(events(r));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/quick|brown|fox/);
    expect(said[0]).not.toMatch(/second/);
  }, 90_000);

  test('voice: the system\'s mute gesture in the middle of a sentence drops its words too, and is not set back on the system', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-stem');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--stem', '--unmute-after', String(first + 1000)], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    const said = utterances(es);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/second/);
    expect(said[0]).not.toMatch(firstWords);
    expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'system' }, { t: 'muted', muted: false, by: 'system' }]);
    expect(r.stderr).not.toMatch(/system input mute set/);
  }, 90_000);

  // A 1.5 s pause after "the", on real speech: with the hanging words Atelier sends, one utterance carries the whole
  // sentence (the recognizer may mark the pause, "the... costs"); without them the pause ends it there, as before.
  test('voice: a pause after a word that leaves the sentence hanging keeps the sentence in one utterance', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = join(dir, 'hanging.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'I would like to check the [[slnc 1500]] costs of the new voice.']);
    const held = await run(['--selftest-voice', file, '--locale', 'en-US', '--hang', '2500', '--trailing', 'and,the,of'], '', 60_000);
    expect(held.code, held.stderr).toBe(0);
    const one = utterances(events(held));
    expect(one).toHaveLength(1);
    expect(one[0]).toMatch(/check the\W*costs of the new voice/);
    const plain = await run(['--selftest-voice', file, '--locale', 'en-US'], '', 60_000);
    expect(plain.code, plain.stderr).toBe(0);
    const two = utterances(events(plain));
    expect(two).toHaveLength(2);
    expect(two[0]).toMatch(/check the\W*$/);
    expect(two[1]).toMatch(/costs/);
  }, 150_000);

  // No echo canceller (the self-test's file has none, like a device that refuses voice processing): `mic` says so, and
  // while a voice plays the capture hears nothing, so it can't take the voice for the person.
  test('voice: without voice processing the capture hears nothing while a voice plays', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const one = join(dir, 'half-one.aiff');
    const middle = join(dir, 'half-middle.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', one, 'first sentence.']);
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', middle, 'middle words here.']);
    const file = join(dir, 'half.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1500]] middle words here. [[slnc 1500]] last sentence.']);
    const d1 = Math.round(duration(one) * 1000);
    const dm = Math.round(duration(middle) * 1000);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--play-from', String(d1 + 1000), '--play-until', String(d1 + 1500 + dm + 700)], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.find((e) => e.t === 'mic')).toEqual(expect.objectContaining({ voiceProcessing: false }));
    const said = utterances(es);
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/first/);
    expect(said[1]).toMatch(/last/);
    expect(said.join(' ')).not.toMatch(/middle|words/);
  }, 90_000);

  // macOS may report the app's own mute back as a change, late: M pressed twice quickly gets two echoes after the
  // second press, a moment apart, which may reach the helper either way round. They change nothing: no mute or unmute
  // by the system, the microphone left as the app set it.
  for (const order of ['in order', 'newest first'] as const) {
    test(`voice: the system echoing the app's own mutes, late and ${order}, changes nothing`, async (ctx) => {
      if (!await voiceReady(ctx)) return;
      const { file, first } = twoParts(`voice-echo-${order === 'in order' ? 'ordered' : 'reversed'}`);
      const at = Math.round(first * 0.4);
      const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(at), '--unmute-after', String(at + 60), '--echo-late', '300',
        ...(order === 'newest first' ? ['--echo-reversed'] : [])], '', 60_000);
      expect(r.code, r.stderr).toBe(0);
      const es = events(r);
      expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
      expect(r.stderr).toMatch(/system input mute set to true[\s\S]*system input mute set to false/);
      // The microphone stayed open after the unmute: the second sentence is heard.
      expect(utterances(es).join(' ')).toMatch(/second/);
    }, 90_000);
  }

  // macOS reports a state the app set while the microphone was closed (a mute closes it) only once the microphone opens
  // again, however long after. That report is the echo of the app's own mute, not the person's gesture: the unmute
  // holds, and the sentence after it is heard.
  test('voice: the system reporting the app\'s mute only once the microphone opens again does not mute it again', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-echo-deferred');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--unmute-after', String(first + 1000),
      '--echo-deferred'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
    const said = utterances(es);
    expect(said, r.stderr).toHaveLength(1);
    expect(said[0]).toMatch(/second/);
  }, 90_000);

  // With AirPods macOS also reports its own state each time the microphone opens, which at that moment is still the mute
  // the app set: the same mute comes back twice as the unmute opens the microphone. Neither is the person's gesture.
  test('voice: the mute reported twice as the microphone opens again (its echo and the system\'s own state) does not mute it again', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-echo-on-open');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--unmute-after', String(first + 1000),
      '--echo-deferred', '--echo-on-open'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
    const said = utterances(es);
    expect(said, r.stderr).toHaveLength(1);
    expect(said[0]).toMatch(/second/);
  }, 90_000);

  test('voice: hold-to-talk after a mute holds though the mute is reported twice as the microphone opens', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-hold-on-open');
    const lead = join(dir, 'voice-hold-on-open-lead.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', lead, `${FIRST}. [[slnc 2500]]`]);
    const second = Math.round(duration(lead) * 1000);
    const end = Math.round(duration(file) * 1000);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.3)),
      '--hold-from', String(second - 400), '--hold-until', String(end + 200), '--echo-deferred', '--echo-on-open'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'muted')).toEqual([
      { t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }, { t: 'muted', muted: true, by: 'app' }
    ]);
    const said = utterances(es);
    expect(said, r.stderr).toHaveLength(1);
    expect(said[0]).toMatch(/second/);
  }, 90_000);

  // Hold-to-talk while muted (Space held): the microphone opens while the key is held and its release sends the sentence.
  // The report of the mute, which comes as the microphone opens, must not close it again under the held key.
  test('voice: hold-to-talk after a mute sends the sentence said while held, though the system reports the mute as the microphone opens', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-hold-deferred');
    const lead = join(dir, 'voice-hold-deferred-lead.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', lead, `${FIRST}. [[slnc 2500]]`]);
    const second = Math.round(duration(lead) * 1000);
    const end = Math.round(duration(file) * 1000);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.3)),
      '--hold-from', String(second - 400), '--hold-until', String(end + 200), '--echo-deferred'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'muted')).toEqual([
      { t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }, { t: 'muted', muted: true, by: 'app' }
    ]);
    const said = utterances(es);
    expect(said, r.stderr).toHaveLength(1);
    expect(said[0]).toMatch(/second/);
    expect(said[0]).not.toMatch(firstWords);
  }, 90_000);

  // The echo canceller lost mid-capture (a device that refuses it plugged in, the engine built again): Atelier is told
  // with a new `mic` naming that device, and a reply already playing closes the capture's ears at once, as one starting
  // would.
  test('voice: an echo canceller lost mid-capture is told with the device now in use, and the reply already playing is not heard', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const one = join(dir, 'lost-one.aiff');
    const middle = join(dir, 'lost-middle.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', one, 'first sentence.']);
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', middle, 'middle words here.']);
    const file = join(dir, 'lost.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1500]] middle words here. [[slnc 1500]] last sentence.']);
    const d1 = Math.round(duration(one) * 1000);
    const dm = Math.round(duration(middle) * 1000);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--play-from', String(d1 + 1000), '--echo-off-after', String(d1 + 1200),
      '--play-until', String(d1 + 1500 + dm + 700)], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'mic').map((e) => e.t === 'mic' && e.voiceProcessing)).toEqual([true, false]);
    // The second `mic` names the device now in use and its rate, not the one the capture started with.
    expect(es.filter((e) => e.t === 'mic').map((e) => e.t === 'mic' && [e.device, e.rate])).toEqual([[basename(file), expect.any(Number)], ['Test speakerphone', 16000]]);
    const said = utterances(es);
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/first/);
    expect(said[1]).toMatch(/last/);
    expect(said.join(' ')).not.toMatch(/middle|words/);
  }, 90_000);

  // Apple's finalize sometimes never returns on a Mac under load, or returns seconds late. --finalize-hang holds every
  // finalize of the first analyzer asked to finalize back that long before its own runs, as on an analyzer that is
  // stuck: 600 s never comes within a run, 3 s comes once the helper went on without it. An analyzer loaded in its
  // place finalizes as Apple's does. A stop, a mute and the end of an utterance must still go through, each word once.
  const HUNG = { never: '600000', late: '3000' } as const;
  const gaveUp = (r: Run, why: string) => expect(r.stderr).toMatch(new RegExp(`finalize \\(${why}\\) did not return within`));
  const replaced = (r: Run) => expect(r.stderr).toMatch(/a new analyzer took the place of the one whose finalize did not return/);

  // The self-test's capture ends once what it heard is out, however long a new analyzer takes to load (a busy Mac): a
  // fixed wait after the file lost the last sentence when the machine was loaded.
  test('voice: a replacement analyzer slow to load still hears the last sentence before the capture ends', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = join(dir, 'voice-hung-slow-load.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-hang', HUNG.never, '--load-hang', '2500'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const said = utterances(events(r));
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch(/second/);
  }, 90_000);

  for (const [how, ms] of Object.entries(HUNG)) {
    test(`voice: a finalize that ${how === 'never' ? 'never returns' : 'returns late'} still ends each utterance, each word once`, async (ctx) => {
      if (!await voiceReady(ctx)) return;
      const file = join(dir, `voice-hung-${how}.aiff`);
      execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
      const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-hang', ms], '', 45_000);
      expect(r.code, r.stderr).toBe(0);
      const es = events(r);
      expect(es.filter((e) => e.t === 'error')).toEqual([]);
      const said = utterances(es);
      expect(said).toHaveLength(2);
      expect(said[0]?.match(/\bfirst\b/g)).toHaveLength(1);
      expect(said[0]).not.toMatch(/second/);
      expect(said[1]?.match(/\bsecond\b/g)).toHaveLength(1);
      expect(said[1]).not.toMatch(/first/);
      expect(es.map((e) => e.t).filter((t) => t === 'speechStart' || t === 'utterance')).toEqual(['speechStart', 'utterance', 'speechStart', 'utterance']);
      expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
      gaveUp(r, 'utterance end');
      // The stuck analyzer is replaced in the middle of the capture: the next utterance doesn't wait the bound again. The
      // second sentence began while the first one's finalize was still awaited, and is heard whole all the same.
      const took = es.flatMap((e) => (e.t === 'utterance' ? [e.finalizeMs] : []));
      expect(took[0]).toBeGreaterThanOrEqual(2000);
      expect(took[1]).toBeLessThan(2000);
      replaced(r);
    }, 90_000);
  }

  test('voice: a finalize that never returns: a mute is still answered, and the sentence after the unmute is heard alone, once', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-hung-mute');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--unmute-after', String(first + 1000),
      '--finalize-hang', HUNG.never], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
    const said = utterances(es);
    expect(said).toHaveLength(1);
    expect(said[0]?.match(/\bsecond\b/g)).toHaveLength(1);
    expect(said[0]).not.toMatch(firstWords);
    gaveUp(r, 'words dropped');
  }, 90_000);

  // A muted microphone feeds the analyzer nothing: unmuted just before the person speaks, the words the mute dropped and
  // the new ones meet with no silence between. An analyzer that never finalized the dropped ones would take both as one
  // sentence: the dropped words sent after all, or the new ones lost with them.
  for (const [how, ms] of Object.entries(HUNG)) {
    test(`voice: a finalize that ${how === 'never' ? 'never returns' : 'returns late'}: words said right after the unmute are heard alone, once`, async (ctx) => {
      if (!await voiceReady(ctx)) return;
      const { file, first } = twoParts(`voice-hung-unmute-${how}`);
      const lead = join(dir, `voice-hung-unmute-${how}-lead.aiff`);
      execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', lead, `${FIRST}. [[slnc 2500]]`]);
      const second = Math.round(duration(lead) * 1000);
      const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--mute-after', String(Math.round(first * 0.6)), '--unmute-after', String(second - 150),
        '--finalize-hang', ms], '', 45_000);
      expect(r.code, r.stderr).toBe(0);
      const es = events(r);
      expect(es.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
      const said = utterances(es);
      expect(said, r.stderr).toHaveLength(1);
      expect(said[0]?.match(/\bsecond\b/g)).toHaveLength(1);
      expect(said[0]).not.toMatch(firstWords);
      gaveUp(r, 'words dropped');
      replaced(r);
    }, 90_000);
  }

  // Without an echo canceller, a reply that starts playing drops the words in progress and the microphone hears nothing
  // until it ends. A short one ends while the dropped words' finalize is still awaited, and the next sentence starts
  // then: the analyzer put in the stuck one's place hears it from its first word.
  test('voice: a finalize that never returns: a sentence begun while the analyzer is replaced is heard whole', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const one = join(dir, 'voice-hung-reply-one.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', one, FIRST]);
    const first = Math.round(duration(one) * 1000);
    const file = join(dir, 'voice-hung-reply.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, `${FIRST}. [[slnc 600]] second sentence.`]);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--play-from', String(Math.round(first * 0.85)), '--play-until', String(first + 50),
      '--finalize-hang', HUNG.never], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const said = utterances(events(r));
    expect(said, r.stderr).toEqual([expect.stringMatching(/^second sentence\.?$/)]);
    gaveUp(r, 'words dropped');
    replaced(r);
  }, 90_000);

  test('voice: a finalize that never returns: a stop still ends, and the helper goes on to its next command', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file, first } = twoParts('voice-hung-stop');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--stop-after', String(Math.round(first * 0.6)), '--finalize-hang', HUNG.never], '', 45_000);
    // The self-test's next step after the stop is its shutdown: the run ends.
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(utterances(es)).toEqual([]);
    expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
    gaveUp(r, 'stop');
  }, 90_000);

  // The load that stalls a finalize can stall the load of the analyzer put in the stuck one's place too: --load-hang holds
  // every analyzer load after the first back that long (600 s never comes within a run). The capture's commands are
  // answered meanwhile, and hearing never stops without Atelier being told.
  /** How long after `ms` from the capture's start (its `listening`) the event at `i` arrived. */
  const lateBy = (r: Run, i: number, ms: number): number => (r.at[i] ?? Infinity) - (r.at[r.lines.findIndex((l) => l.includes('"listening"'))] ?? 0) - ms;
  const indexOf = (es: SpeechEvent[], match: (e: SpeechEvent) => boolean): number => es.findIndex(match);

  test('voice: a finalize and the new analyzer\'s load that never return: a mute, an unmute and a stop are still answered', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = join(dir, 'voice-hung-load-commands.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
    // The first sentence's utterance goes out within the finalize's bound and the settle, ~4 s in: the commands come
    // while the new analyzer is still loading.
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-hang', HUNG.never, '--load-hang', HUNG.never,
      '--mute-after', '5000', '--unmute-after', '5500', '--stop-after', '7000'], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    gaveUp(r, 'utterance end');
    expect(utterances(es)).toEqual([expect.stringMatching(/^first sentence\.?$/)]);
    const mute = indexOf(es, (e) => e.t === 'muted' && e.muted);
    const unmute = indexOf(es, (e) => e.t === 'muted' && !e.muted);
    const stopped = indexOf(es, (e) => e.t === 'stopped');
    expect(lateBy(r, mute, 5000), r.stderr).toBeLessThan(1000);
    // An unmute is answered once the microphone gives sound: the file is over by then (digital silence), so the stop
    // that closes it brings the answer, just before its own.
    expect(lateBy(r, unmute, 7000)).toBeLessThan(1000);
    expect(unmute).toBeLessThan(stopped);
    expect(lateBy(r, stopped, 7000)).toBeLessThan(1000);
    expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
  }, 90_000);

  test('voice: a finalize and the new analyzer\'s load that never return: the capture ends with an error Atelier sees, within the load\'s bound', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = join(dir, 'voice-hung-load-error.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-hang', HUNG.never, '--load-hang', HUNG.never,
      '--stop-after', '18000'], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    const said = indexOf(es, (e) => e.t === 'utterance');
    const error = indexOf(es, (e) => e.t === 'error');
    expect(said).toBeGreaterThan(0);
    // A capture error: no language named, so Atelier takes it as the capture's own (voice mode ends and says so).
    expect(es[error]).toEqual({ t: 'error', code: 'internal', text: expect.stringMatching(/did not load within/) });
    expect((r.at[error] ?? Infinity) - (r.at[said] ?? 0)).toBeLessThan(12_000);
    // The capture is over: it hears nothing more, and the stop that comes later is answered as with nothing running.
    expect(es.slice(error + 1).filter((e) => e.t === 'level' || e.t === 'volatile' || e.t === 'speechStart' || e.t === 'utterance')).toEqual([]);
    expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
  }, 90_000);

  test('voice: a finalize that never returns and a new analyzer slow to load: the sentence said meanwhile is heard whole, once', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = join(dir, 'voice-hung-load-slow.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, 'first sentence. [[slnc 1200]] second one.']);
    // Stopped well after the new analyzer took over, whatever the load of the Mac running the test.
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-hang', HUNG.never, '--load-hang', '1500', '--stop-after', '12000'], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'error')).toEqual([]);
    expect(utterances(es)).toEqual([expect.stringMatching(/^first sentence\.?$/), expect.stringMatching(/^second one\.?$/)]);
    expect(es.map((e) => e.t).filter((t) => t === 'speechStart' || t === 'utterance')).toEqual(['speechStart', 'utterance', 'speechStart', 'utterance']);
    replaced(r);
  }, 90_000);

  // An utterance cut at its longest while the person still speaks, its finalize stuck: the words the analyzer heard while
  // it was awaited go out with it, and the analyzer put in its place hears only what came after them.
  test('voice: an utterance cut while the person still speaks, its finalize never returning: no word is heard twice', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const file = join(dir, 'voice-hung-cut.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, `${FIRST}. [[slnc 1500]] second sentence.`]);
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--longest', '2500', '--finalize-hang', HUNG.never, '--stop-after', '14000'], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    const said = utterances(events(r));
    gaveUp(r, 'utterance end');
    replaced(r);
    const all = said.join(' ');
    for (const w of ['quick', 'brown', 'fox', 'jumps', 'lazy', 'dog', 'keeps', 'running', 'away', 'farm']) {
      expect(all.match(new RegExp(`\\b${w}\\b`, 'g'))?.length ?? 0, `${w} in ${JSON.stringify(said)}`).toBeLessThanOrEqual(1);
    }
    expect(said.at(-1)).toMatch(/second sentence/);
  }, 90_000);

  // A start after a stop whose finalize never returned loads a new analyzer first. When that load fails (here: it never
  // comes, past its bound) the error is the start's own, naming no language: one naming a language answers a prepare.
  test('dictation: a start whose new analyzer does not load is answered with an error naming no language', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it-hung-reload.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const r = await run(['--selftest', file, '--locale', 'it-IT', '--runs', '2', '--finalize-hang', HUNG.never, '--load-hang', HUNG.never], '', 60_000);
    // The self-test's second start failed: the run ends there.
    expect(r.code, r.stderr).toBe(1);
    const es = events(r);
    const stopped = indexOf(es, (e) => e.t === 'stopped');
    expect(es.slice(stopped + 1)).toEqual([{ t: 'error', code: 'internal', text: expect.stringMatching(/did not load within/) }]);
    expect((r.at[r.lines.length - 1] ?? Infinity) - (r.at[stopped] ?? 0)).toBeLessThan(12_000);
  }, 90_000);

  // A prepare loads outside any capture, and Atelier warms the language with one it doesn't wait on: a cold model on a
  // Mac under load may take longer than a start's own reload may (10 s), and must still end ready, not be let go.
  test('dictation: a prepare whose model takes 12 s to load still answers ready, and the dictation after it works', async (ctx) => {
    if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
    if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
    const file = join(dir, 'it-slow-prepare.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
    const r = await run(['--selftest', file, '--locale', 'it-IT', '--first-load-hang', '12000'], '', 60_000);
    const [d = []] = dictations(r, 1);
    expect(r.at[0], 'ready came once the held load was over').toBeGreaterThanOrEqual(12_000);
    expect(finals(d)).toMatch(/\bapri\b/);
  }, 90_000);

  // Without an echo canceller a reply that starts playing drops the words in progress. One that starts while an utterance
  // is still being closed (a slow finalize) drops the words of the next sentence, begun meanwhile, once the close is over:
  // they never become a request.
  test('voice: a reply that starts while an utterance closes drops the words begun meanwhile, once the close is over', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const MIDDLE = 'middle words keep coming here for quite a while longer';
    const one = join(dir, 'drop-close-one.aiff');
    const middle = join(dir, 'drop-close-middle.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', one, 'first sentence.']);
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', middle, `${MIDDLE}.`]);
    const file = join(dir, 'drop-close.aiff');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, `first sentence. [[slnc 1200]] ${MIDDLE}. [[slnc 4000]] last sentence.`]);
    const d1 = Math.round(duration(one) * 1000);
    const dm = Math.round(duration(middle) * 1000);
    // The first sentence's end is found 500 ms after its words, or 800 ms when its period comes late (a recognizer slowed
    // by a loaded Mac): within the 1.2 s pause either way, from the sound alone. Its close lasts 1.5 s more, so the reply
    // starts 500 ms into the middle sentence while the first one still closes, and ends once the middle one is over.
    // Every close in this run lasts 1.5 s more, so the last sentence comes after a pause longer than one: it is heard on
    // its own.
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-delay', '1500',
      '--play-from', String(d1 + 1200 + 500), '--play-until', String(d1 + 1200 + dm + 500), '--stop-after', String(d1 + 1200 + dm + 4000 + 3000)], '', 60_000);
    expect(r.code, r.stderr).toBe(0);
    // Two utterances, and none of the middle sentence's words. The last sentence follows audio cut short in the middle of
    // a word: the recognizer gives its words with odd marks at times ("L..", "... last sentence.").
    const said = utterances(events(r));
    expect(said, r.stderr).toHaveLength(2);
    expect(said[0]).toMatch(/^first sentence\.?$/);
    expect(said.join(' ')).not.toMatch(/middle|words|keep|coming|here|quite|while|longer/i);
  }, 90_000);

  // Without an echo canceller each reply that starts drops the words in progress; one that starts while a drop's finalize
  // is awaited is dropped once that one is over. The microphone lost meanwhile ends the capture: the drop still waiting is
  // its own and goes with it, the analyzer not asked to finalize again for a capture that is gone.
  // The system can take long to say what it has for a language (a query that stalls). Asked in the middle of a voice
  // capture (the dictation looks for its own language meanwhile), the question holds nothing that comes after it: a mute
  // and a stop are answered at once. The questions still get their answers, in the order they came: the second one, not
  // held, waits for the first.
  test('voice: a question about a model the system is slow to answer holds neither a mute nor a stop, and answers keep their order', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file } = twoParts('assets-held');
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--assets-after', '500', '--assets-hang', '4000',
      '--assets-after', '700', '--mute-after', '1000', '--stop-after', '1500'], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.flatMap((e) => (e.t === 'muted' || e.t === 'stopped' || e.t === 'assets' ? [e.t] : []))).toEqual(['muted', 'stopped', 'assets', 'assets']);
    for (const e of es.filter((x) => x.t === 'assets')) expect(e).toEqual(expect.objectContaining({ t: 'assets', locale: 'en-US', state: 'installed' }));
  }, 90_000);

  test('voice: drops still waiting when the microphone is lost end with the capture', async (ctx) => {
    if (!await voiceReady(ctx)) return;
    const { file } = twoParts('drop-lost');
    // The first reply's drop waits on a finalize that never returns (2 s, 1.5 → 3.5 s); the second reply starts within
    // it, and the microphone is lost before it is over.
    const r = await run(['--selftest-voice', file, '--locale', 'en-US', '--finalize-hang', HUNG.never,
      '--play-from', '1500', '--play-until', '2000', '--play-from', '2300', '--play-until', '2600', '--mic-lost-after', '2800',
      '--stop-after', '8000'], '', 45_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'error')).toEqual([{ t: 'error', code: 'mic-lost', text: expect.any(String) }]);
    expect(es[es.length - 1]).toEqual({ t: 'stopped', cancelled: false });
    expect(r.stderr.match(/finalize \(words dropped\) did not return/g), r.stderr).toHaveLength(1);
  }, 90_000);

  // A dictation stopped while its finalize hangs leaves the recognizer's last stretch of audio unsettled: the next
  // dictation, fed right after it on the same timeline, must not get those words back.
  for (const [how, ms] of Object.entries(HUNG)) {
    test(`dictation: a stop whose finalize ${how === 'never' ? 'never returns' : 'returns late'} sends its words and stopped, and the next dictation carries nothing over`, async (ctx) => {
      if (!hasVoice('Alice')) return skip(ctx, 'the Alice voice is missing');
      if ((await modelState('it-IT')) !== 'installed') return skip(ctx, "Apple's it-IT speech model isn't installed (tests never install it)");
      const file = join(dir, `it-hung-${how}.aiff`);
      execFileSync('/usr/bin/say', ['-v', 'Alice', '-o', file, 'apri una pull request sul branch main']);
      const r = await run(['--selftest', file, '--locale', 'it-IT', '--runs', '2', '--finalize-hang', ms], '', 60_000);
      const ds = dictations(r, 2);
      for (const d of ds) {
        expect(finals(d).match(/\bapri\b/g)).toHaveLength(1);
        expect(finals(d).match(/\brequest\b/g)).toHaveLength(1);
      }
      gaveUp(r, 'stop');
    }, 120_000);
  }

  // The handler the system calls when the person mutes with its gesture runs on a thread of the system's: it hands the
  // change to the main actor, where the recognizer lives.
  test('voice: the system mute gesture\'s handler, called off the main thread, delivers on the main actor', async () => {
    const r = await run(['--selftest-voice', '--system-mute'], '', 20_000);
    expect(r.code, r.stderr).toBe(0);
    expect(cases(r)['system-mute']).toEqual({ case: 'system-mute', muted: true, onMain: true });
  });

  // The fields voice mode added, on paths that open nothing: `send` on a mute and `cue` on a play are taken (present only
  // as true, as Atelier's schema has them), and a mute with nothing captured is still answered.
  test('voice: a mute takes send and a play takes cue; either one false is refused', async () => {
    const r = await run([], [
      encodeCommand({ t: 'mute', send: true }),
      '{"t":"mute","send":false}\n',
      '{"t":"play","id":"c","pcm":"AAAA","rate":48000,"cue":true}\n',
      '{"t":"play","id":"c","pcm":"AAAA","rate":24000,"cue":false}\n',
      encodeCommand({ t: 'quit' })
    ].join(''), 20_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es[0]).toEqual({ t: 'muted', muted: true, by: 'app' });
    expect(es.slice(1).map((e) => e.t === 'error' ? e.text : e.t)).toEqual([
      expect.stringContaining('send is only ever true'),
      expect.stringContaining('pcm or rate out of bounds'),
      expect.stringContaining('cue is only ever true')
    ]);
  });

  // Commands that cannot reach an audio device: a play that is not valid base64 is refused whole, a playEnd and a
  // stopPlayback with nothing playing are answered with nothing wrong.
  test('voice: a bad PCM line is refused, and a playEnd or stopPlayback with nothing playing is harmless', async () => {
    const r = await run([], [
      '{"t":"play","id":"y","pcm":"@@@","rate":24000}\n',
      '{"t":"play","id":"y","pcm":"AAAA","rate":48000}\n',
      encodeCommand({ t: 'playEnd', id: 'nothing' }),
      encodeCommand({ t: 'stopPlayback' }),
      encodeCommand({ t: 'quit' })
    ].join(''), 20_000);
    expect(r.code, r.stderr).toBe(0);
    const es = events(r);
    expect(es.filter((e) => e.t === 'error')).toHaveLength(2);
    expect(es.filter((e) => e.t !== 'error')).toEqual([]);
  });
});
