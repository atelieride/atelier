import { useEffect, useRef, useState } from 'react';
import type { ChosenMode } from '@shared/api';
import { permissionModeLabel } from '@shared/session-view';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import type { Aloud } from '../aloud';
import { Choices } from '../Choices';
import { useEach } from '../each';
import { Glyph } from '../glyphs';
import { sending } from '../sending';
import { MODES, modeLook } from './modes';

/** A change is over sooner than this, as a rule: only one that takes longer is told. */
const SLOW_MS = 200;

/**
 * How much Claude does without asking: the `mode` Claude Code says it is in, never one that was only asked for. `can`: it
 * is changed here; else in the terminal.
 */
export function ModePill({ id, mode, can, aloud }: { id: string; mode: string; can: boolean; aloud: Aloud }) {
  const button = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false);
  const change = useEach(sending.changing, id), asked = change?.is === 'going', goes = !!change && !(change.is === 'done' && change.to === mode);
  // Claude Code goes through others on its way: none of those is where it is to be.
  const is = useRef(mode), [slow, setSlow] = useState(false);
  if (!goes) is.current = mode;
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  useEffect(() => { if (!goes) setSlow(false); }, [goes]);

  const { name, does, glyph } = modeLook(is.current), told = goes && slow, own = permissionModeLabel(is.current);
  const tip = [name, does, own !== name && tc.mode.own(own)].filter(Boolean).join('\n'), only = tc.mode.only(kbd('⇧Tab'));
  const inside = <><Glyph name={glyph} size={12} /><span>{told ? tc.mode.changing : name}</span></>;
  if (!can) return <span className="chat-mode" data-mode={is.current} role="img" aria-label={`${tc.mode.is(name)}. ${only}`} data-tip={`${tip}\n${only}`}>{inside}</span>;

  const pick = (to: ChosenMode): void => { if (to !== mode) void sending.mode(id, to).then((ok) => { if (ok) aloud(tc.mode.is(modeLook(to).name)); }); };
  return (
    <>
      <button ref={button} type="button" className={`chat-mode${open ? ' is-on' : ''}`} data-mode={told ? undefined : is.current} aria-haspopup="menu" aria-expanded={open} aria-disabled={goes}
        aria-label={told ? tc.mode.changing : tc.mode.is(name)} data-tip={open || told ? undefined : tip} onClick={() => { if (!goes) setOpen(true); }}>{inside}</button>
      {open && <Choices<ChosenMode> label={tc.mode.label} opener={button.current!} value={MODES.find((m) => m === mode) ?? null} options={MODES.map((m) => ({ value: m, label: modeLook(m).name, detail: modeLook(m).does! }))} onPick={pick} onClose={() => setOpen(false)} />}
    </>
  );
}
