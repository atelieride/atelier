import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
import type { Picture } from '@shared/chat/pending';
import { isImeComposing } from '@shared/keys';
import { Icon } from '../../components/Icon';
import { toggleDictation } from '../../dictation/controller';
import { SHORTCUT_LABEL } from '../../dictation/keys';
import { tchat as tc } from '../../i18n/chat';
import { t } from '../../i18n/en';
import { kbd } from '../../kbd';
import { leaveKeyboard } from '../../pane-focus';
import { useApp } from '../../store';
import { onScreen } from '../adding';
import type { Aloud } from '../aloud';
import { drafts, useDraft, type Draft } from '../draft';
import { Each, useEach } from '../each';
import { filesOf, give } from '../given';
import { commands } from '../known';
import { sending } from '../sending';
import { Pasted } from '../Pasted';
import { looking, NOWHERE } from '../suggest';
import { Menu, type MenuKeys } from './Menu';
import { ModePill } from './ModePill';
import { Pictured } from './Pictured';
import { useWriting } from './writing';

/** Where the caret was, or what was selected, in the text of the fields that aren't there now, the last ones. */
const carets = new Each<{ text: string; at: [from: number, to: number] }>(50);
/** What goes sooner than this isn't told to wait. */
const SLOW_MS = 200;
/** There is nothing to send. */
const isBlank = ({ text, images }: Draft): boolean => text.trim() === '' && images.length === 0;

export interface FieldProps {
  id: string;
  /** What the empty field says. */
  hint: string;
  /** What its session is, as far as its commands go: another one may have others. */
  session: string;
  /** The permission mode it is in, if that is known; and whether it can be changed from here. */
  mode: string | null;
  can: boolean;
  /** How hard its model thinks, and which one that is. */
  effort: string | null;
  model: string | null;
  aloud: Aloud;
  /** The keyboard goes there. */
  box: Ref<HTMLTextAreaElement>;
  /** Claude is stopped, if there is something to stop. */
  stop: () => boolean;
  /** The last message in line is in the field again, if there is one. */
  takeLast: () => boolean;
  /** The keyboard goes to what is before the field. */
  back: () => void;
  /** The conversation goes a page up (-1) or down. */
  turnPage: (by: 1 | -1) => void;
  /** That picture is shown large. */
  look: (picture: Picture) => void;
  /** What was in the field has just gone. */
  onSent: () => void;
}

/**
 * Where a message is written: Enter sends it. What is in it is kept outside React (draft.ts): a key draws this and
 * nothing else.
 */
export const Field = memo(function Field({ id, hint, session, mode, can, effort, model, aloud, box, stop, takeLast, back, turnPage, look, onSent }: FieldProps) {
  const draft = useDraft(id), { text, shell, images } = draft, empty = isBlank(draft);
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(box, () => field.current!, []);
  const [{ spot }, offer] = useState(NOWHERE), menu = useRef<MenuKeys>(null);
  const { marks, insert, replace, on } = useWriting(id, field, draft, (el, typed) => { const { value, selectionStart } = el; offer((was) => looking(was, value, selectionStart, typed)); });
  // The menu goes with it: what is said of a message that stays here is where the menu was. (What Atelier has just put in it may not be drawn yet.)
  const send = (): void => { if (isBlank(drafts.get(id)) && !drafts.coming(id)) return; offer(NOWHERE); void sending.send(id); onSent(); };

  // Sent, and here still: that Enter was taken is seen, and said.
  const held = useEach(sending.holds, id), late = useLate(!!held, SLOW_MS), goes = held && late ? tc.field.goes[held.by] : null;
  useEffect(() => { if (goes) aloud(goes); }, [goes, aloud]);

  // The names it has are known by when one is written, or pasted.
  const asks = !shell && /^\s*\//.test(text);
  useEffect(() => { if (asks) commands.ask(id); }, [id, asks, session]);
  /** In place of the name being written. */
  const put = (words: string, go = false): void => { replace(spot!.from, spot!.to, words); if (go) send(); };
  const shut = useCallback(() => offer((was) => ({ spot: null, shut: was.spot?.from ?? null })), []);

  const now = useRef({ insert, send });
  now.current = { insert, send };
  useLayoutEffect(() => {
    const el = field.current!, gone = onScreen(id, { insert: (...its) => now.current.insert(...its), send: () => now.current.send() });
    const was = carets.get(id), [from, to] = was?.text === el.value ? was.at : [el.value.length, el.value.length];
    el.setSelectionRange(from, to);
    carets.set(id, undefined);
    return () => {
      gone();
      if (el.value !== '') carets.set(id, { text: el.value, at: [el.selectionStart, el.selectionEnd] });
      // The chat goes, and nobody asked for the terminal: what is being written isn't meant for what comes in its place.
      if (document.activeElement === el && useApp.getState().chatFaces.includes(id)) leaveKeyboard(id);
    };
  }, [id]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.defaultPrevented || isImeComposing(e.nativeEvent)) return;
    if (menu.current?.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
    const el = e.currentTarget, mod = e.metaKey || e.ctrlKey, plain = !mod && !e.altKey && !e.shiftKey;
    /** Whether the key was for something here. */
    const does = (): boolean => {
      switch (e.key) {
        case 'Enter':
          if (!e.shiftKey && !e.altKey) { if (!e.repeat) send(); return true; }
          if (mod || !e.altKey) return false;
          document.execCommand('insertLineBreak');
          return true;
        case 'Escape':
          if (e.repeat) return true;
          if (!shell) return stop();
          drafts.set(id, { shell: false });
          return true;
        case 'Backspace': case 'Delete': {
          const back = e.key === 'Backspace';
          if (back && plain && shell && text === '') { if (!e.repeat) drafts.set(id, { shell: false }); return true; }
          const mark = mod || el.selectionStart !== el.selectionEnd ? undefined : marks.find((m) => (back ? m.to : m.from) === el.selectionStart);
          if (mark) replace(mark.from, mark.to, '');
          return !!mark;
        }
        case 'Tab': if (!e.shiftKey || mod || e.altKey) return false; back(); return true;
        case 'ArrowUp': return plain && !shell && text === '' && (e.repeat || takeLast());
        case 'PageUp': case 'PageDown':
          if (!plain || el.scrollHeight > el.clientHeight) return false;
          turnPage(e.key === 'PageUp' ? -1 : 1);
          return true;
        default: return false;
      }
    };
    if (does()) { e.preventDefault(); e.stopPropagation(); }
  };

  // Anywhere on it the keyboard goes to the text, and a click on a button leaves it there. (What opens over the page isn't on it.)
  const onPress = (e: MouseEvent<HTMLElement>): void => { if (e.target !== field.current && e.currentTarget.contains(e.target as Node)) { e.preventDefault(); field.current?.focus(); } };

  // The menu is for who writes. (Another program in front is no reason: the keyboard is still here when it comes back.)
  const onBlur = (): void => {
    if (document.activeElement === field.current) return;
    offer(NOWHERE);
    // Where nothing else takes the keyboard the page's selection stays in here, and as the text changes takes the caret to its start.
    const its = getSelection();
    if (its?.anchorNode?.childNodes[its.anchorOffset] === field.current) its.removeAllRanges();
  };

  const chooser = useRef<HTMLInputElement>(null);
  const onChosen = ({ currentTarget: its }: ChangeEvent<HTMLInputElement>): void => {
    const all = filesOf(its.files!);
    // The same one can be chosen again.
    its.value = '';
    field.current!.focus();
    give(id, all);
  };
  const out = (picture: Picture): void => { drafts.set(id, { images: images.filter((i) => i !== picture) }); field.current!.focus(); };

  const does = shell ? tc.field.run : tc.field.send;
  return (
    <div className={`chat-field${shell ? ' is-shell' : ''}`} onMouseDown={onPress}>
      {spot && !shell && <Menu ref={menu} id={id} spot={spot} field={field} put={put} shut={shut} />}
      {images.length + marks.length > 0 && (
        <div className="chat-chips">
          {images.map((i) => <Pictured key={i.path} picture={i} onLook={() => look(i)} onOut={() => out(i)} />)}
          {marks.map((m, i) => <Pasted key={`${m.paste.n}:${i}`} paste={m.paste} onOut={() => replace(m.from, m.to, '')} />)}
        </div>
      )}
      <div className="chat-write">
        {shell && <b aria-hidden="true">!</b>}
        <textarea ref={field} rows={1} value={text} aria-label={shell ? tc.field.shell : tc.field.label} aria-description={shell ? tc.field.shellTip : undefined} placeholder={shell ? tc.field.shell : hint} onKeyDown={onKey} onBlur={onBlur} {...on} />
      </div>
      <div className="chat-tools">
        <input ref={chooser} type="file" multiple hidden onChange={onChosen} />
        <button type="button" className="chat-ib" aria-label={tc.field.add} data-tip={`${tc.field.add}\n${tc.field.addTip}`} onClick={() => chooser.current!.click()}><Icon name="plus" size={14} stroke={1.8} /></button>
        {shell ? <span className="chat-shell">{tc.field.shellTip}</span> : <>
          {mode !== null && <ModePill id={id} mode={mode} can={can} aloud={aloud} />}
          {effort !== null && <span className="chat-effort" data-tip={tc.effort.tip(model, effort)}>{tc.effort.is(effort)}</span>}
        </>}
        <Mic />
        <button type="button" className="chat-send" aria-label={goes ?? does} aria-busy={!!goes} aria-disabled={empty && !goes} data-tip={goes ?? (empty ? undefined : does)} data-kbd={goes || empty ? undefined : kbd('↵')} onClick={send}><Icon name={goes ? 'clock' : 'arrowUp'} size={15} stroke={goes ? 1.8 : 2} /></button>
      </div>
    </div>
  );
});

/** Whether it is so, and has been for that long. */
function useLate(is: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!is) return;
    const timer = setTimeout(() => setLate(true), ms);
    return () => { clearTimeout(timer); setLate(false); };
  }, [is, ms]);
  return is && late;
}

/** Dictation, when it is on: its words come in the field. */
function Mic() {
  const on = useApp((s) => s.settings.dictationEnabled), listening = useApp((s) => s.dictation.phase === 'listening');
  const keys = kbd(useApp((s) => SHORTCUT_LABEL[s.settings.dictationShortcut]));
  if (!on) return null;
  return <button type="button" className={`chat-ib${listening ? ' is-on' : ''}`} aria-label={t.dictate} data-tip={t.dictateTip(keys)} onClick={toggleDictation}><Icon name="mic" size={14} stroke={1.8} /></button>;
}
