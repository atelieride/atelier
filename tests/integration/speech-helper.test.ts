import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

interface Run { code: number | null; lines: string[]; stderr: string }

function run(args: string[], input = '', timeoutMs = 60_000): Promise<Run> {
  return new Promise((resolve, reject) => {
    const p = spawn(SPEECH_BINARY, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    const timer = setTimeout(() => {
      p.kill('SIGKILL');
      reject(new Error(`atelier-speech ${args.join(' ')} timed out\n${out}\n${err}`));
    }, timeoutMs);
    p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, lines: out.split('\n').filter((l) => l !== ''), stderr: err }); });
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
    expect(es[0]).toEqual(expect.objectContaining({ t: 'assets', locale: 'it-IT' }));
    expect(['installed', 'supported', 'unsupported']).toContain((es[0] as { state: string }).state);
    expect(es[1]).toEqual(expect.objectContaining({ t: 'error', code: 'internal' }));
    expect(es[2]).toEqual(expect.objectContaining({ t: 'error', code: 'internal' }));
    expect(es[3]).toEqual(expect.objectContaining({ t: 'error', code: 'locale-unsupported' }));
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
