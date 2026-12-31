import { useContext, useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type Ref } from 'react';
import { isImeComposing } from '@shared/keys';
import { beside } from '../adding';
import { Hears } from './Card';

/** Words of the person's, with an answer or in place of one. `onEnter`: what they are for is done; nothing is, where nobody asks any more. */
export function Say({ id, label, hint, value, onChange, onEnter, ref }: { id: string; label: string; hint: string; value: string; onChange: (words: string) => void; onEnter?: () => void; ref?: Ref<HTMLTextAreaElement> }) {
  const field = useRef<HTMLTextAreaElement>(null), { hears } = useContext(Hears), began = useRef<number | null>(null);
  useImperativeHandle(ref, () => field.current!, []);
  useLayoutEffect(() => beside(id, { here: () => document.activeElement === field.current, insert: (text) => { document.execCommand('insertText', false, text); } }), [id]);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.defaultPrevented || isImeComposing(e.nativeEvent) || e.key !== 'Enter' || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) began.current = e.timeStamp;
  };
  // As it is let go: held down, nothing of it reaches what the keyboard goes to.
  const onKeyUp = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    const at = began.current;
    if (at === null || e.key !== 'Enter') return;
    began.current = null;
    if (hears(e, at)) onEnter?.();
  };
  return <textarea ref={field} className="chat-reply" rows={1} aria-label={label} placeholder={hint} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onKeyUp={onKeyUp} />;
}
