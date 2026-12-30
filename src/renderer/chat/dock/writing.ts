// How text gets in the chat's field: typed, pasted, or put there by Atelier, all of it undone with ⌘Z. A long paste is one
// word there, which nothing cuts.
import { useRef, type ClipboardEvent, type FormEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { clean } from '../adding';
import { drafts, type Draft } from '../draft';
import { broken, fold, marksIn, outside, type Mark } from '../pastes';

/** In place of what is selected, as if it were typed. Only where the keyboard is. */
const type = (text: string): void => { document.execCommand(text === '' ? 'delete' : 'insertText', false, text); };
/** An edit that brings back what was there. */
const isUndo = (e: Event): boolean => e instanceof InputEvent && e.inputType.startsWith('history');

export interface Writing {
  /** The pastes that stand in it. */
  marks: readonly Mark[];
  /** Puts it where the caret is. */
  insert(text: string): void;
  /** Puts it there, in place of what is. */
  replace(from: number, to: number, text: string): void;
  /** What the field itself tells. */
  on: { onChange(e: FormEvent<HTMLTextAreaElement>): void; onSelect(): void; onPaste(e: ClipboardEvent): void; onFocus(): void };
}

/** `moved`: told of each edit, and of the caret's moves; `typed`: something was written there by the person. */
export function useWriting(id: string, field: RefObject<HTMLTextAreaElement | null>, { text, pastes }: Draft, moved: (el: HTMLTextAreaElement, typed: boolean) => void): Writing {
  const marks = marksIn(text, pastes);
  /** Typed by Atelier, not by the person. */
  const ours = useRef(false);
  const put = (words: string): void => { ours.current = true; try { type(words); } finally { ours.current = false; } };
  /** What was put there while the keyboard was elsewhere. */
  const unseen = useRef<{ now: string; steps: { was: string; at: number; put: string }[] } | null>(null);
  /** Where the caret was, or what was selected. */
  const last = useRef({ from: 0, to: 0 });

  return {
    marks,
    insert(words) {
      const el = field.current!;
      if (document.activeElement === el) { put(words); return; }
      const { value: was, selectionEnd: at } = el, now = was.slice(0, at) + words + was.slice(at);
      flushSync(() => drafts.set(id, { text: now }));
      el.setSelectionRange(at + words.length, at + words.length);
      if (at === was.length) el.scrollTop = el.scrollHeight;
      unseen.current = { now, steps: [...(unseen.current?.now === was ? unseen.current.steps : []), { was, at, put: words }] };
    },
    replace(from, to, words) {
      const el = field.current!;
      el.focus();
      el.setSelectionRange(from, to);
      put(words);
    },
    on: {
      onChange(e) {
        const el = e.currentTarget, to = el.value, d = drafts.get(id);
        // Typed first, it is the shell's, as in Claude Code's own field.
        if (to === '!' && d.text === '' && !d.shell && !ours.current) { drafts.set(id, { shell: true }); return; }
        const undo = isUndo(e.nativeEvent), cut = undo ? null : broken(d.text, to, marksIn(d.text, d.pastes));
        if (cut) { el.setSelectionRange(cut.from, cut.to); put(cut.put); return; }
        drafts.set(id, { text: to });
        // What `replace` had selected would be so again, and the next key take its place.
        if (undo) el.setSelectionRange(el.selectionEnd, el.selectionEnd);
        moved(el, !undo && !ours.current);
      },
      // The caret, and the ends of what is selected, are never in the word of a paste.
      onSelect() {
        const el = field.current!, { selectionStart, selectionEnd } = el;
        const from = outside(selectionStart, last.current.from, marks), to = selectionEnd === selectionStart ? from : outside(selectionEnd, last.current.to, marks);
        if (from !== selectionStart || to !== selectionEnd) el.setSelectionRange(from, to, el.selectionDirection);
        last.current = { from, to };
        moved(el, false);
      },
      onPaste(e) {
        const its = clean(e.clipboardData.getData('text/plain'), 'text');
        if (!its) return;
        e.preventDefault();
        const { put: words, pastes: kept } = fold(its, text, pastes);
        drafts.set(id, { pastes: kept });
        put(words);
      },
      // With the keyboard here it is typed again, for ⌘Z to take it away.
      onFocus() {
        const el = field.current!, its = unseen.current;
        unseen.current = null;
        if (!its || its.now !== el.value) return;
        const { selectionStart: from, selectionEnd: to, scrollTop } = el;
        el.value = its.steps[0]!.was;
        for (const s of its.steps) { el.setSelectionRange(s.at, s.at); put(s.put); }
        el.setSelectionRange(from, to);
        el.scrollTop = scrollTop;
      }
    }
  };
}
