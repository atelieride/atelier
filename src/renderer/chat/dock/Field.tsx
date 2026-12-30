import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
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
import { drafts, useDraft } from '../draft';
import { commands } from '../known';
import { sending } from '../sending';
import { looking, NOWHERE } from '../suggest';
import { Menu, type MenuKeys } from './Menu';
import { Pasted } from './Pasted';
import { useWriting } from './writing';

/** Where the caret was, or what was selected, in the text of each field that isn't there now. */
const carets = new Map<string, { text: string; at: [from: number, to: number] }>();

export interface FieldProps {
  id: string;
  /** What the empty field says. */
  hint: string;
  /** What its session is, as far as its commands go: another one may have others. */
  session: string;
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
  /** What was in the field has just gone. */
  onSent: () => void;
}

/**
 * Where a message is written: Enter sends it. What is in it is kept outside React (draft.ts): a key draws this and
 * nothing else.
 */
export const Field = memo(function Field({ id, hint, session, box, stop, takeLast, back, turnPage, onSent }: FieldProps) {
  const draft = useDraft(id), { text, shell, images } = draft, empty = text.trim() === '' && images.length === 0;
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(box, () => field.current!, []);
  const [{ spot }, look] = useState(NOWHERE), menu = useRef<MenuKeys>(null);
  const { marks, insert, replace, on } = useWriting(id, field, draft, (el, typed) => { const { value, selectionStart } = el; look((was) => looking(was, value, selectionStart, typed)); });
  // The menu goes with it: what is said of a message that stays here is where the menu was.
  const send = (): void => { if (empty) return; look(NOWHERE); void sending.send(id); onSent(); };

  // The names it has are known by when one is written, or pasted.
  const asks = !shell && /^\s*\//.test(text);
  useEffect(() => { if (asks) commands.ask(id); }, [id, asks, session]);
  /** In place of the name being written. */
  const put = (words: string, go = false): void => {
    const el = field.current!, { from, to } = spot!, blank = words.endsWith(' ') && el.value[to] === ' ';
    replace(from, to, blank ? words.slice(0, -1) : words);
    // The blank that was there is enough.
    if (blank) el.setSelectionRange(el.selectionEnd + 1, el.selectionEnd + 1);
    if (go) send();
  };
  const shut = useCallback(() => look((was) => ({ spot: null, shut: was.spot?.from ?? null })), []);

  const now = useRef({ insert, send });
  now.current = { insert, send };
  useLayoutEffect(() => {
    const el = field.current!, gone = onScreen(id, { insert: (words) => now.current.insert(words), send: () => now.current.send() });
    const was = carets.get(id), [from, to] = was?.text === el.value ? was.at : [el.value.length, el.value.length];
    el.setSelectionRange(from, to);
    return () => {
      gone();
      carets.set(id, { text: el.value, at: [el.selectionStart, el.selectionEnd] });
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
        case 'ArrowUp': return plain && !shell && text === '' && takeLast();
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
  const onBlur = (): void => { if (document.activeElement !== field.current) look(NOWHERE); };

  const does = shell ? tc.field.run : tc.field.send;
  return (
    <div className={`chat-field${shell ? ' is-shell' : ''}`} onMouseDown={onPress}>
      {spot && !shell && (spot.of === 'file' || images.length === 0) && <Menu ref={menu} id={id} spot={spot} field={field} put={put} shut={shut} />}
      {marks.length > 0 && <div className="chat-chips">{marks.map((m, i) => <Pasted key={`${m.paste.n}:${i}`} paste={m.paste} onOut={() => replace(m.from, m.to, '')} />)}</div>}
      <div className="chat-write">
        {shell && <b aria-hidden="true">!</b>}
        <textarea ref={field} rows={1} value={text} aria-label={shell ? tc.field.shell : tc.field.label} aria-description={shell ? tc.field.shellTip : undefined} placeholder={shell ? tc.field.shell : hint} onKeyDown={onKey} onBlur={onBlur} {...on} />
      </div>
      <div className="chat-tools">
        {shell && <span className="chat-shell">{tc.field.shellTip}</span>}
        <Mic />
        <button type="button" className="chat-send" aria-label={does} aria-disabled={empty} data-tip={empty ? undefined : does} data-kbd={empty ? undefined : kbd('↵')} onClick={send}><Icon name="arrowUp" size={15} stroke={2} /></button>
      </div>
    </div>
  );
});

/** Dictation, when it is on: its words come in the field. */
function Mic() {
  const on = useApp((s) => s.settings.dictationEnabled), listening = useApp((s) => s.dictation.phase === 'listening');
  const keys = kbd(useApp((s) => SHORTCUT_LABEL[s.settings.dictationShortcut]));
  if (!on) return null;
  return <button type="button" className={`chat-ib${listening ? ' is-on' : ''}`} aria-label={t.dictate} data-tip={t.dictateTip(keys)} onClick={toggleDictation}><Icon name="mic" size={14} stroke={1.8} /></button>;
}
