#!/usr/bin/env node
// Fake atelier-speech for tests: the same JSON-line protocol (src/shared/speech/protocol.ts), scripted behaviour.
// FAKE_SPEECH_SCRIPT: JSON, all keys optional:
//   assets:   { "<locale>": "installed" | "supported" | "unsupported" }  (what `assets` answers; default unsupported;
//             a finished `installAssets` makes the locale `installed` from then on)
//   sessions: [[{ after, t, text }, ...], ...]  each `start` plays the next list; `after` is ms from the previous event
//   onStop:   events emitted by `stop` before `stopped`
//   crash:    { session, after }  exits (code 3) `after` ms into that session, counted from `listening`
//   junk:     true  writes one line that is not JSON before every answer to a `prepare`
//   child:    true  starts a long-lived child in the same process group (its pid goes to FAKE_SPEECH_LOG)
//   prepareDelay: ms before `prepare` answers (default 0); "feed": it answers once a test adds {"t":"ready"} to
//             FAKE_SPEECH_FEED (one such line answers every `prepare` waiting)
//   assetsDelay: ms before `assets` answers (default 0)
//   installError: text of the error `installAssets` answers instead of installing (default: it installs)
//   installDelay: ms between the `installing` and `installed` events of `installAssets` (default 0)
//   ignoreQuit: true  `quit` does nothing (only a signal ends the process, or the process that started it going away)
//   voices:   the list `voices` answers (default: one voice)
//   stderrOnStart: text written to stderr at each `start`, as the real helper's diagnostics are
//   noVoiceProcessing: true  a voice start opens the microphone without voice processing, as a device that refuses it
//             does: `mic` says so, and while a reply plays (not a cue) the capture hears nothing (half duplex)
// Voice mode: a `start` with mode "voice" plays the next session like a dictation's (a session can script speechStart,
// volatile and utterance events), and its `mic` says whether voice processing is on. `play` and `say` answer playing
// once their audio starts (each reply after the one before), then played once the PCM's duration (or 50 ms per
// character of a said text) has run and playEnd came; a `play` marked `cue` plays at once on a lane of its own.
// `stopPlayback` ends the voice at once (a cue plays on); `mute` and `unmute` are answered with muted {by: 'app'} and capture goes on. A mute drops the words in
// progress (the last `volatile` with no `utterance` after it); `mute {send: true}` sends them as an `utterance` first.
// FAKE_SPEECH_FEED: a file a test appends JSON event lines to while a capture runs ({"t":"utterance",...}): each line is
//   emitted as the helper's own event, unless the microphone hears nothing at that moment (muted, or a reply playing in
//   half duplex), when the line is dropped. A `mic` line is the device changing under the capture: it always goes out,
//   and its voiceProcessing sets half duplex from then on (a reply already playing is not heard).
// FAKE_SPEECH_INSTALLED: file that keeps the locales whose install finished, one per line, so a helper started again
//   (it quits when idle) still has them, as the system does.
// FAKE_SPEECH_LOG: file that receives every command received, one JSON line each (a `start` once it took effect), before
//   anything it causes goes out.
// FAKE_SPEECH_COUNT: file that keeps the count of sessions started across helper processes: a helper started again
//   (after a crash) plays the next list of `sessions`, not the first one again.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

if (process.argv.includes('--version')) { process.stdout.write('{"protocol":1}\n'); process.exit(0); }

const script = JSON.parse(process.env.FAKE_SPEECH_SCRIPT || '{}');
const log = process.env.FAKE_SPEECH_LOG;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let prepared = null;
const installing = new Set();
// Locales whose install finished: the recognizer answers `installed` for them from then on, whatever `assets` scripts.
const installedFile = process.env.FAKE_SPEECH_INSTALLED;
const installedNow = new Set(installedFile && existsSync(installedFile) ? readFileSync(installedFile, 'utf8').split('\n').filter(Boolean) : []);
const markInstalled = (locale) => { installedNow.add(locale); if (installedFile) writeFileSync(installedFile, [...installedNow].join('\n')); };
const stateOf = (locale) => (installedNow.has(locale) ? 'installed' : script.assets?.[locale] ?? 'unsupported');
let capturing = false;
// Whether the microphone is open: a muted capture hears nothing.
let micOpen = true;
// A voice capture without voice processing hears nothing while something plays.
let halfDuplex = false;
// The words of the sentence in progress: the last `volatile` heard with no `utterance` after it.
let inProgress = '';
let fed = 0;
const countFile = process.env.FAKE_SPEECH_COUNT;
let session = countFile && existsSync(countFile) ? Number(readFileSync(countFile, 'utf8')) || 0 : 0;
let timers = [];
// Install timers apart, and those of a language load the test holds: a stop or a cancel ends a capture, not an install
// or a load still running.
const installTimers = [];

/** Calls `go` once a {"t":"ready"} line is added to FAKE_SPEECH_FEED from now on: a language load held by the test. */
function whenFed(go) {
  const feed = process.env.FAKE_SPEECH_FEED;
  const lines = () => (feed && existsSync(feed) ? readFileSync(feed, 'utf8').split('\n').slice(0, -1) : []);
  const from = lines().length;
  const t = setInterval(() => {
    if (!lines().slice(from).some((l) => JSON.parse(l).t === 'ready')) return;
    clearInterval(t);
    go();
  }, 40);
  installTimers.push(t);
}

let child = null;
if (script.child) {
  child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  if (log) appendFileSync(log, JSON.stringify({ childPid: child.pid }) + '\n');
}

// Never outlives the process that started it (an app or a test runner killed, whatever this fake ignores): once that
// process is gone, it ends its own child and leaves. Checked now and then, without keeping the fake alive.
const parentPid = process.ppid;
const parentAlive = () => { try { process.kill(parentPid, 0); return process.ppid === parentPid; } catch { return false; } };
setInterval(() => {
  if (parentAlive()) return;
  try { child?.kill('SIGKILL'); } catch { /* gone */ }
  process.exit(0);
}, 250).unref();

// Playback timers apart too: a stop ends a capture, not the voice that is still speaking.
const playTimers = [];
// id -> { endAt, ended, scheduled, cue }: the streams that play. The voice's play one after the other; cues on their own.
const streams = new Map();
const tails = { voice: 0, cue: 0 };
const cueTimers = [];

function schedulePlayed(id) {
  const st = streams.get(id);
  if (!st || !st.ended || st.scheduled) return;
  st.scheduled = true;
  (st.cue ? cueTimers : playTimers).push(setTimeout(() => { if (streams.delete(id)) out({ t: 'played', id }); }, Math.max(0, st.endAt - Date.now())));
}

function feedStream(id, ms, cue = false) {
  let st = streams.get(id);
  if (!st) {
    // In half duplex a reply that starts closes the microphone's ears: the words in progress are dropped.
    if (halfDuplex && !cue) inProgress = '';
    st = { endAt: 0, ended: false, scheduled: false, cue, announced: false };
    streams.set(id, st);
    // `playing` once its audio starts coming out, as the helper says it: at once, or when the one before it on its lane
    // has played.
    const startAt = Math.max(Date.now(), tails[cue ? 'cue' : 'voice']);
    const announce = () => { if (streams.get(id) === st && !st.announced) { st.announced = true; out({ t: 'playing', id }); } };
    if (startAt <= Date.now()) announce(); else (cue ? cueTimers : playTimers).push(setTimeout(announce, startAt - Date.now()));
  }
  const lane = st.cue ? 'cue' : 'voice';
  const from = Math.max(Date.now(), tails[lane]);
  tails[lane] = from + ms;
  st.endAt = tails[lane];
}

/** Whether the microphone hears what is said now. */
const hears = () => micOpen && !(halfDuplex && [...streams.values()].some((s) => !s.cue));

function clearTimers() { for (const t of timers) { clearTimeout(t); clearInterval(t); } timers = []; }

function play(index, start) {
  const voice = start.mode === 'voice';
  halfDuplex = voice && script.noVoiceProcessing === true;
  capturing = true;
  micOpen = true;
  inProgress = '';
  timers.push(setInterval(() => out({ t: 'level', db: -30 }), 70));
  if (process.env.FAKE_SPEECH_FEED) {
    fed = existsSync(process.env.FAKE_SPEECH_FEED) ? readFileSync(process.env.FAKE_SPEECH_FEED, 'utf8').split('\n').length - 1 : 0;
    timers.push(setInterval(() => {
      if (!existsSync(process.env.FAKE_SPEECH_FEED)) return;
      const lines = readFileSync(process.env.FAKE_SPEECH_FEED, 'utf8').split('\n').slice(0, -1);
      for (const line of lines.slice(fed)) {
        const e = JSON.parse(line);
        if (e.t === 'mic') {
          halfDuplex = e.voiceProcessing === false;
          if (halfDuplex && [...streams.values()].some((s) => !s.cue)) inProgress = '';
          out(e);
        } else if (hears()) {
          if (e.t === 'volatile') inProgress = e.text;
          if (e.t === 'utterance') inProgress = '';
          out(e);
        }
        // A muted microphone hears nothing: the log says which events it let go by, so a test can wait for that.
        else if (log) appendFileSync(log, JSON.stringify({ t: 'feedDropped', event: e.t, text: e.text }) + '\n');
      }
      fed = lines.length;
    }, 40));
  }
  let at = 0;
  for (const e of script.sessions?.[index] ?? []) {
    at += e.after ?? 0;
    const { after, ...event } = e;
    timers.push(setTimeout(() => out(event), at));
  }
  if (script.crash && script.crash.session === index) timers.push(setTimeout(() => process.exit(3), script.crash.after));
  // Logged once the capture counts the feed's lines, and before `listening` goes out (see `handle`).
  if (log) appendFileSync(log, JSON.stringify(start) + '\n');
  out({ t: 'mic', device: 'Fake microphone', rate: 48000, ...(voice ? { voiceProcessing: start.voiceProcessing === true && !halfDuplex } : {}) });
  out({ t: 'listening' });
}

function handle(c) {
  // A start is logged once it took effect: a test that sees it in the log and then adds a line to FAKE_SPEECH_FEED
  // must find the capture already counting the feed's lines, so its line is heard and not taken as said before. And it
  // is logged before anything it causes goes out: a test that sees `listening` finds the start in the log, however
  // late this process gets to run again after writing it.
  if (log && c.t !== 'start') appendFileSync(log, JSON.stringify(c) + '\n');
  switch (c.t) {
    case 'prepare': {
      const state = stateOf(c.locale);
      if (script.junk) process.stdout.write('this is not json\n');
      const answer = () => {
        if (state === 'installed') { prepared = c.locale; out({ t: 'ready', locale: c.locale }); }
        else out({ t: 'error', code: state === 'supported' ? 'assets-missing' : 'locale-unsupported', text: 'no model', locale: c.locale });
      };
      if (script.prepareDelay === 'feed') whenFed(answer);
      else if (script.prepareDelay) timers.push(setTimeout(answer, script.prepareDelay));
      else answer();
      break;
    }
    case 'assets': {
      const answer = () => out({ t: 'assets', locale: c.locale, state: stateOf(c.locale) });
      if (script.assetsDelay) timers.push(setTimeout(answer, script.assetsDelay)); else answer();
      break;
    }
    case 'installAssets':
      // A model that is already installed is answered with a lone `installed`; a locale the recognizer lacks with an error.
      if (stateOf(c.locale) === 'installed') { out({ t: 'assets', locale: c.locale, state: 'installed' }); break; }
      if (!script.assets?.[c.locale]) { out({ t: 'error', code: 'locale-unsupported', text: 'no model', locale: c.locale }); break; }
      if (script.installError) { out({ t: 'error', code: 'internal', text: script.installError, locale: c.locale }); break; }
      // Like the real helper: a locale already installing is not started again, the first install's events serve both.
      if (installing.has(c.locale)) break;
      installing.add(c.locale);
      out({ t: 'assets', locale: c.locale, state: 'installing', progress: 0.5 });
      if (script.installDelay) installTimers.push(setTimeout(() => { installing.delete(c.locale); markInstalled(c.locale); out({ t: 'assets', locale: c.locale, state: 'installed' }); }, script.installDelay));
      else { installing.delete(c.locale); markInstalled(c.locale); out({ t: 'assets', locale: c.locale, state: 'installed' }); }
      break;
    case 'start':
      if (script.stderrOnStart) process.stderr.write(script.stderrOnStart);
      if (capturing || !prepared) {
        if (log) appendFileSync(log, JSON.stringify(c) + '\n');
        out(capturing ? { t: 'error', code: 'busy', text: 'already capturing' } : { t: 'error', code: 'internal', text: 'not prepared' });
      } else {
        play(session++, c);
        if (countFile) writeFileSync(countFile, String(session));
      }
      break;
    case 'stop':
      clearTimers();
      if (capturing) for (const e of script.onStop ?? []) out(e);
      capturing = false;
      out({ t: 'stopped', cancelled: false });
      break;
    case 'cancel': clearTimers(); capturing = false; out({ t: 'stopped', cancelled: true }); break;
    case 'play': feedStream(c.id, Buffer.from(c.pcm, 'base64').length / 2 / c.rate * 1000, c.cue === true); break;
    case 'playEnd': { const st = streams.get(c.id); if (st) { st.ended = true; schedulePlayed(c.id); } break; }
    case 'say': feedStream(c.id, c.text.length * 50); streams.get(c.id).ended = true; schedulePlayed(c.id); break;
    case 'stopPlayback':
      for (const t of playTimers.splice(0)) clearTimeout(t);
      tails.voice = 0;
      for (const [id, st] of [...streams]) if (!st.cue) { streams.delete(id); if (!st.announced) out({ t: 'playing', id }); out({ t: 'played', id }); }
      break;
    case 'mute':
      // The words in progress go out as a sentence only when asked to (hold-to-talk released); otherwise they are dropped.
      if (inProgress && c.send) out({ t: 'utterance', text: inProgress, speechEnd: 0, finalizeMs: 0 });
      else if (inProgress && log) appendFileSync(log, JSON.stringify({ t: 'wordsDropped', text: inProgress }) + '\n');
      inProgress = '';
      micOpen = false;
      out({ t: 'muted', muted: true, by: 'app' });
      break;
    case 'unmute': micOpen = true; out({ t: 'muted', muted: false, by: 'app' }); break;
    case 'voices': out({ t: 'voices', list: script.voices ?? [{ id: 'fake.voice', name: 'Fake', lang: 'en-US' }] }); break;
    case 'quit': if (!script.ignoreQuit) process.exit(0); break;
    default: break;
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => { try { handle(JSON.parse(line)); } catch { /* a line that is not a command */ } });
rl.on('close', () => { if (!script.ignoreQuit) process.exit(0); });
