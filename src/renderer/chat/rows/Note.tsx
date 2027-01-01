import type { ChatItem, ChatNote } from '@shared/chat/types';
import { tchat as tc } from '../../i18n/chat';
import { ownOfNote } from '../find/parts';
import type { GlyphName } from '../glyphs';
import { Words } from '../markdown/Words';
import { useWhole } from '../whole';
import { dividerWords, noteWords, type LineNote } from '../words';
import { Line, copyItem } from './Line';
import { Out } from './Out';
import { Own } from './Own';
import { Said } from './Step';

type NoteItem = Extract<ChatItem, { k: 'note' }>;

const GLYPHS: Record<LineNote['t'], GlyphName> = { command: 'terminal', shell: 'terminal', background: 'pulse', message: 'comment', scheduled: 'clock', hook: 'bolt', info: 'info', error: 'warning' };
const outOf = (n: ChatNote) => ((n.t === 'command' || n.t === 'shell') ? n.out : null);

function Printed({ item }: { item: NoteItem }) {
  const whole = useWhole<NoteItem>(item.id), out = (whole.item && outOf(whole.item.note)) ?? outOf(item.note);
  // What Claude Code tells is there from its beginning; of a shell's command, as anywhere, the end.
  return out && <Out out={out} of={item.id} end={item.note.t === 'shell'} state={whole.state} onAll={whole.ask} />;
}

/** What is neither Claude's nor a prompt: a line for it, or across the page where the conversation begins again. */
export function Note({ item, open }: { item: NoteItem; open: boolean }) {
  const n = item.note;
  if (n.t === 'clear' || n.t === 'compact') return <div className="chat-sep" role="separator"><Own at={`${item.id}|words`} own={n.t === 'compact' && n.words ? { of: n.words } : undefined}>{dividerWords(n)}</Own></div>;
  const w = noteWords(n), long = n.t === 'info' || n.t === 'error' || n.t === 'hook', { body } = w;
  const text = typeof body === 'string' ? body : body?.text ?? [w.lead, w.name, w.tail].filter(Boolean).join(' ');
  return (
    <Line id={item.id} glyph={n.t === 'info' && n.warns ? 'warning' : GLYPHS[n.t]} tone={w.tone} wraps={long} tip={w.tip} meta={w.meta} open={open}
      menu={() => [...(n.t === 'shell' || n.t === 'command' ? [copyItem('command', tc.menu.copyCommand, n.t === 'shell' ? n.command : w.name!)] : []), copyItem('text', body === null || typeof body === 'string' ? tc.menu.copy : tc.menu.copyOutput, text)]}
      body={body === null ? null : typeof body === 'string' ? () => <Words id={item.id} md={body} quiet /> : () => <Printed item={item} />}>
      <Said words={{ ...w, lead: w.lead ?? '' }} of={item.id} own={ownOfNote(n, w)} />
    </Line>
  );
}
