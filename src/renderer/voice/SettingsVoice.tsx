// Settings › Voice: on or off, the setup steps (macOS 26, microphone, speech model, voice), the language, the voice
// provider with the write-only ElevenLabs key, how it talks, and what leaves the Mac. Loaded with its section, not the
// first paint. The key is typed here and goes to main's keychain: the page never receives it back, only whether one is
// saved.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceSetup, VoiceVoice } from '@shared/api';
import type { Settings as S } from '@shared/settings';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/Segmented';
import { Row } from '../components/SettingRow';
import { StackRow, Step, Toggle, opts } from '../components/Settings';
import { tvoice } from '../i18n/voice';
import { useApp } from '../store';
import { removeVoiceKey } from './actions';
import { pickVoice, groupVoices } from './voices';
import './voice.css';

const tv = tvoice.set;
const set = (patch: Partial<S>) => void window.atelier.settings.set(patch);
const KEY_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;
/** The page ElevenLabs keeps its data-use choice on (the link under "What leaves your Mac"). */
const ELEVEN_SETTINGS = 'https://elevenlabs.io/app/settings';

/** How a locale's language is named. */
const languageName = (locale: string | null, fallback: string) => new Intl.DisplayNames(['en'], { type: 'language' }).of(locale?.split('-')[0] ?? fallback) ?? '';

/**
 * The setup as main reports it: asked on mount, when the voice is turned on or its language changes, when the window is
 * back in front, and while a model installs. `failed`: it could not be read and nothing was read before.
 */
function useSetup(s: S): { st: VoiceSetup | null; failed: boolean; refresh: () => Promise<void> } {
  const [st, setSt] = useState<VoiceSetup | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setSt(await window.atelier.voice.status());
      setFailed(false);
    } catch {
      // Keeps what it had; with nothing yet, the section says so and offers a retry.
      setFailed(true);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh, s.voiceEnabled, s.voiceLanguage, s.voiceProvider]);
  useEffect(() => {
    const back = () => void refresh();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [refresh]);
  const installing = st?.model === 'installing';
  useEffect(() => {
    if (!installing) return;
    const tick = setInterval(() => void refresh(), 500);
    return () => clearInterval(tick);
  }, [installing, refresh]);
  return { st, failed: failed && !st, refresh };
}

interface Voices {
  /** The voices of the provider and language on screen now; null while they load or when they couldn't be listed. */
  list: VoiceVoice[] | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

/**
 * The account's voices (or the Mac's) for the chosen provider. Each answer is kept with the provider, language and key
 * state it is for: a list asked for one is never taken for another's (the Mac's voices are no ElevenLabs voice to pick,
 * and an answer for a refused key says nothing of the next one). `settled`: what the answer means is known.
 */
function useVoices(s: S, st: VoiceSetup | null, refresh: () => Promise<void>): Voices {
  const [got, setGot] = useState<{ for: string; list: VoiceVoice[] | null; settled: boolean } | null>(null);
  const [tries, setTries] = useState(0);
  const { supported, key, keyRejected } = st ?? {};
  const provider = s.voiceProvider;
  const wanted = s.voiceEnabled && !!supported && !(provider === 'elevenlabs' && (!key || keyRejected));
  const forNow = `${provider}/${s.voiceLanguage}/${key ? 'key' : 'none'}/${keyRejected ? 'refused' : 'ok'}`;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    void window.atelier.voice.voices()
      .then((v) => {
        if (gone) return;
        // ElevenLabs answering nothing may be a key it refuses, known only once the status is read again: until then
        // the voices are still loading, not failed (a refused key takes the voices' place).
        const unsure = v === null && provider === 'elevenlabs';
        setGot({ for: forNow, list: v, settled: !unsure });
        if (unsure) void refresh().finally(() => setGot((g) => (g?.for === forNow ? { ...g, settled: true } : g)));
      })
      .catch(() => { if (!gone) setGot({ for: forNow, list: null, settled: true }); });
    // An answer is for the ask that got it: one for a key refused since is gone before the next key is saved.
    return () => { gone = true; setGot(null); };
  }, [wanted, forNow, provider, refresh, tries]);
  const mine = wanted && got?.for === forNow ? got : null;
  return {
    list: mine?.list ?? null, loading: wanted && !mine?.settled, failed: !!mine?.settled && mine.list === null,
    retry: () => { setGot(null); setTries((n) => n + 1); }
  };
}

export function SettingsVoice({ s }: { s: S }) {
  const { st, failed, refresh } = useSetup(s);
  const found = useVoices(s, st, refresh);
  const voices = found.list;
  const lang: 'it' | 'en' = st?.locale?.startsWith('it') ? 'it' : st?.locale?.startsWith('en') ? 'en' : s.voiceLanguage === 'it' ? 'it' : 'en';
  const language = languageName(st?.locale ?? null, lang);

  // The account's own default: the saved voice when it is there, else Rossana, else the first for the language.
  useEffect(() => {
    if (s.voiceProvider !== 'elevenlabs' || !voices || voices.length === 0) return;
    const pick = pickVoice(voices, lang, s.voiceElevenVoice);
    if (pick && pick !== s.voiceElevenVoice) set({ voiceElevenVoice: pick });
  }, [voices, lang, s.voiceProvider, s.voiceElevenVoice]);

  const able = !!st?.supported;
  const micTone = st?.mic === 'granted' ? 'ok' : st?.mic === 'not-determined' ? 'warn' : 'err';
  const [installFailed, setInstallFailed] = useState(false);
  const install = async () => {
    setInstallFailed(false);
    const done = window.atelier.voice.installModel(lang);
    void refresh();
    if (!(await done)) setInstallFailed(true);
    await refresh();
  };
  const modelTone = st?.model === 'installed' ? 'ok' : st?.model === 'unsupported' || (st?.model === 'missing' && installFailed) ? 'err' : st?.model === 'missing' ? 'warn' : 'idle';
  const modelStatus = !st ? '' : st.model === 'installed' ? tv.modelInstalled(language)
    : st.model === 'installing' ? `${tv.modelInstalling} ${Math.floor((st.progress ?? 0) * 100)}%`
      : st.model === 'unsupported' ? tv.modelUnsupported(language)
        : st.model === 'unknown' ? tv.modelChecking : installFailed ? tv.modelFailed : tv.modelMissing;

  const eleven = s.voiceProvider === 'elevenlabs';
  const voiceTone = !eleven ? 'ok' : st?.keyRejected ? 'err' : st?.key ? 'ok' : 'warn';
  const voiceStatus = !eleven ? tv.voiceMac : st?.keyRejected ? tv.voiceRejected : st?.key ? tv.voiceEleven : tv.voiceNoKey;

  // A Mac that can't run voice mode: one line saying why, nothing to turn on.
  if (st && !able) {
    return (
      <div className="set-warn voice-note" role="note">
        <Icon name="info" size={12} stroke={1.8} />{st.helper ? tv.macosNo : tv.helperNo}
      </div>
    );
  }

  return (
    <>
      <Row label={tv.enable} hint={tv.enableHint}><Toggle label={tv.enable} value={s.voiceEnabled} onChange={(v) => set({ voiceEnabled: v })} /></Row>
      {s.voiceEnabled && !st && (
        failed ? (
          <div className="set-warn voice-note is-danger" role="note">
            <Icon name="info" size={12} stroke={1.8} />{tv.setupFailed}
            <button type="button" className="voice-link" onClick={() => void refresh()}>{tv.retry}</button>
          </div>
        ) : <p className="set-note voice-loading" role="status">{tv.setupChecking}</p>
      )}
      {s.voiceEnabled && st && (
        <>
          <div className="set-group-title">{tv.setup}</div>
          <div className="dict-steps">
            <Step title={tv.macos} tone="ok" status={tv.macosOk} short />
            <Step title={tv.mic} tone={micTone} status={tv.micState[st.mic] ?? st.mic}>
              {st.mic === 'not-determined' && <button type="button" className="sb-btn" onClick={() => { void window.atelier.dictation.requestMic().then(refresh); }}>{tv.allow}</button>}
              {(st.mic === 'denied' || st.mic === 'restricted') && <button type="button" className="sb-btn" onClick={() => void window.atelier.dictation.openPrivacy()}>{tv.openPrivacy}</button>}
            </Step>
            <Step title={tv.model} tone={modelTone} status={modelStatus} short={st.model !== 'unsupported'}>
              {st.model === 'missing' && <button type="button" className="sb-btn" onClick={() => void install()}>{tv.install}</button>}
              {st.model === 'installing' && <span className="dict-progress"><span style={{ transform: `scaleX(${st.progress ?? 0})` }} /></span>}
            </Step>
            <Step title={tv.voice} tone={voiceTone} status={voiceStatus} />
          </div>
          <div className="set-group-title">{tv.options}</div>
          <Row label={tv.language}>
            <Segmented label={tv.language} value={s.voiceLanguage} options={opts(tv.languages)} onChange={(v) => set({ voiceLanguage: v })} />
          </Row>
          <StackRow label={tv.provider} hint={tv.providerHint}>
            <Segmented label={tv.provider} value={s.voiceProvider} options={opts(tv.providers)} onChange={(v) => set({ voiceProvider: v })} />
          </StackRow>
          {eleven && <ElevenKey st={st} refresh={refresh} />}
          <VoicePicker s={s} st={st} found={found} lang={lang} />
          {eleven && st.key && !st.keyRejected && (
            <StackRow label={tv.elevenModel} hint={tv.elevenModelHint}>
              <Segmented label={tv.elevenModel} value={s.voiceElevenModel} options={opts(tv.elevenModels)} onChange={(v) => set({ voiceElevenModel: v })} />
            </StackRow>
          )}
          <StackRow label={tv.talk} hint={tv.talkHint}>
            <Segmented label={tv.talk} value={s.voiceTalk} options={opts(tv.talks)} onChange={(v) => set({ voiceTalk: v })} />
          </StackRow>
          <StackRow label={tv.brain} hint={tv.brainHint}>
            <Segmented label={tv.brain} value={s.voiceBrain} options={opts(tv.brains)} onChange={(v) => set({ voiceBrain: v })} />
          </StackRow>
          <Row label={tv.sounds} hint={tv.soundsHint}><Toggle label={tv.sounds} value={s.voiceSounds} onChange={(v) => set({ voiceSounds: v })} /></Row>
          <Row label={tv.startMuted} hint={tv.startMutedHint}><Toggle label={tv.startMuted} value={s.voiceStartMuted} onChange={(v) => set({ voiceStartMuted: v })} /></Row>
          <StackRow label={tv.muteShortcut} hint={s.voiceMuteShortcut === 'off' ? tv.muteShortcutOffHint : tv.muteShortcutHint}>
            <Segmented label={tv.muteShortcut} value={s.voiceMuteShortcut} options={opts(tv.muteShortcuts)} onChange={(v) => set({ voiceMuteShortcut: v })} />
          </StackRow>
        </>
      )}
      <Leaves />
    </>
  );
}

/**
 * The ElevenLabs key: a password field that is only ever written. Saved, it shows that a key is there (never its value)
 * with Replace and Remove; the field empties as the key is sent.
 */
function ElevenKey({ st, refresh }: { st: VoiceSetup; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const editing = !st.key || replacing;
  const valid = KEY_SHAPE.test(draft.trim());
  const save = async () => {
    if (!valid) return;
    const key = draft.trim();
    setDraft('');
    const ok = await window.atelier.voice.setKey(key).catch(() => false);
    setFailed(!ok);
    setReplacing(false);
    await refresh();
  };
  const remove = async () => {
    if (!(await removeVoiceKey())) return;
    setReplacing(false);
    setDraft('');
    await refresh();
  };
  useEffect(() => { if (replacing) field.current?.focus(); }, [replacing]);
  return (
    <>
      <StackRow label={tv.key} hint={tv.keyHint}>
        {editing ? (
          <div className="voice-key">
            <input ref={field} type="password" className="set-text-input mono" value={draft} placeholder={tv.keyPlaceholder} aria-label={tv.key} autoComplete="off" spellCheck={false}
              onChange={(e) => { setDraft(e.target.value); setFailed(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } else if (e.key === 'Escape' && replacing) { e.preventDefault(); e.stopPropagation(); setReplacing(false); setDraft(''); } }} />
            <button type="button" className="sb-btn" disabled={!valid} onClick={() => void save()}>{tv.keySave}</button>
            {replacing && <button type="button" className="sb-btn" onClick={() => { setReplacing(false); setDraft(''); }}>{tv.keyCancel}</button>}
          </div>
        ) : (
          <div className="voice-key">
            <span className="voice-key-saved"><Icon name="check" size={12} stroke={2} />{tv.keySaved}</span>
            <button type="button" className="sb-btn" onClick={() => setReplacing(true)}>{tv.keyReplace}</button>
            <button type="button" className="sb-btn" onClick={() => void remove()}>{tv.keyRemove}</button>
          </div>
        )}
      </StackRow>
      {(failed || !st.key || st.keyRejected) && (
        <div className={`set-warn voice-note${st.keyRejected || failed ? ' is-danger' : ''}`} role="note">
          <Icon name="info" size={12} stroke={1.8} />{failed ? tv.keyFailed : st.keyRejected ? tv.keyRejectedNote : tv.keyMissingNote}
        </div>
      )}
    </>
  );
}

/**
 * The voice to speak with: the account's voices (ElevenLabs) or the Mac's own, and a sample. While they load it says so;
 * when they couldn't be listed, it says so with a retry. The sample waits for no conversation: while one is live, Test
 * says to stop it first.
 */
function VoicePicker({ s, st, found, lang }: { s: S; st: VoiceSetup; found: Voices; lang: 'it' | 'en' }) {
  const voices = found.list;
  const eleven = s.voiceProvider === 'elevenlabs';
  const usable = !eleven || (st.key && !st.keyRejected);
  const live = useApp((a) => a.voice !== null);
  const [phase, setPhase] = useState<'idle' | 'speaking' | 'failed'>('idle');
  const test = async () => {
    setPhase('speaking');
    const ok = await window.atelier.voice.test().catch(() => false);
    setPhase(ok ? 'idle' : 'failed');
  };
  const value = eleven ? s.voiceElevenVoice : s.voiceSystemVoice;
  const choose = (v: string) => set(eleven ? { voiceElevenVoice: v } : { voiceSystemVoice: v });
  const { mine, others } = groupVoices(voices ?? [], lang);
  const option = (v: VoiceVoice) => <option key={v.id} value={v.id}>{v.name}</option>;
  return (
    <StackRow label={tv.voicePick} hint={usable && voices && voices.length === 0 ? tv.voicesNone : undefined}>
      <div className="voice-pick">
        {usable && voices && voices.length > 0 && (
          <select className="voice-select" aria-label={tv.voicePick} value={value} onChange={(e) => choose(e.target.value)}>
            {!eleven && <option value="">{tv.voiceDefault}</option>}
            {eleven && !voices.some((v) => v.id === value) && <option value={value} disabled>{tv.voiceDefault}</option>}
            {!eleven && value !== '' && !voices.some((v) => v.id === value) && <option value={value} disabled>{tv.voiceGone}</option>}
            {mine.map(option)}
            {others.length > 0 && <optgroup label={tv.voicesOther}>{others.map(option)}</optgroup>}
          </select>
        )}
        {usable && found.loading && <span className="voice-pick-note" role="status">{tv.voicesLoading}</span>}
        {usable && found.failed && (
          <span className="voice-pick-note is-danger" role="status">
            {tv.voicesFailed} <button type="button" className="voice-link" onClick={found.retry}>{tv.retry}</button>
          </span>
        )}
        <button type="button" className="sb-btn" disabled={phase === 'speaking' || live} onClick={() => void test()}>
          <Icon name="play" size={11} stroke={2} />{phase === 'speaking' ? tv.testing : tv.test}
        </button>
        {live
          ? <span className="voice-pick-note" role="status">{tv.testWhileLive}</span>
          : <span className="voice-test-note" role="status">{phase === 'failed' ? tv.testFailed : ''}</span>}
      </div>
    </StackRow>
  );
}

/** What leaves the Mac, in plain text, always on view. */
function Leaves() {
  return (
    <div className="voice-leaves" role="note" aria-label={tv.leaves}>
      <b>{tv.leaves}</b>
      <ul>{tv.leavesList.map((line) => <li key={line}>{line}</li>)}</ul>
      <button type="button" className="voice-link" onClick={() => void window.atelier.openUrl(ELEVEN_SETTINGS).catch(() => {})}>{tv.leavesLink}</button>
    </div>
  );
}
