// What a person typed in Claude Code's transcript (~/.claude/projects/<encoded cwd>/<id>.jsonl). Pure: main's history
// (claude-history.ts), Ask's chat digest (companion/chat.ts) and the phones' conversation (conversation/parse.ts) read
// it. Not in src/shared/history.ts, which atelierd bundles (a byte change there asks every user to restart it).
import { moved, type Span } from './chat/spans';

type Entry = Record<string, unknown>;
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const PROMPT_MAX = 300;

/** Messages Claude Code submits itself (commands, their output, bash mode, caveats, interruptions): never a prompt. */
export const PROMPT_SKIP_PREFIXES: readonly string[] = ['<command-', '<local-command-', '<bash-input>', '<bash-stdout>', '<bash-stderr>', 'Caveat:', '[Request interrupted by user'];

const REMINDER_OPEN = '<system-reminder>', REMINDER_CLOSE = '</system-reminder>';

/**
 * `text` without the `<system-reminder>…</system-reminder>` blocks Claude Code adds to what it records, each up to the
 * first close after it; an unclosed one stays. In one pass: a lazy regex sent every unclosed tag to the end of the
 * text, quadratic on a pasted text full of them.
 */
export function withoutReminders(text: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = text.indexOf(REMINDER_OPEN, from);
    if (open < 0) break;
    const close = text.indexOf(REMINDER_CLOSE, open + REMINDER_OPEN.length);
    // No close after this one: none after any later one either.
    if (close < 0) break;
    out += text.slice(from, open);
    from = close + REMINDER_CLOSE.length;
  }
  return out + text.slice(from);
}

/**
 * Claude Code (2.1.3xx) records a pasted text of three lines or more between tags that name it by a short id, the
 * closing tag repeating it, with a line break after the opening tag and one before the closing tag:
 * `<pasted_content id="f9cb">\n…\n</pasted_content id="f9cb">`. Typed text may come before or after it, and a prompt
 * may hold several. A phone's prompt is typed as one paste: of three lines or more, it is such a block alone.
 */
const PASTED_TAG = /<(\/?)pasted_content id="([\w-]{1,64})">/g;

/**
 * The well-formed pasted blocks of `text`, in order: an opening tag up to the first closing tag after it with the same
 * id, and the text pasted between them. A tag without its pair stays as it is. Each closing tag is found once, walking
 * the tags backwards, so a text full of unpaired tags is still read in one pass.
 */
function pastedBlocks(text: string): { start: number; end: number; pasted: string }[] {
  const tags = [...text.matchAll(PASTED_TAG)];
  const closeAfter: (number | undefined)[] = [];
  const nextClose = new Map<string, number>();
  for (let i = tags.length - 1; i >= 0; i--) {
    const [, slash, id] = tags[i]!;
    if (slash) nextClose.set(id!, i);
    else closeAfter[i] = nextClose.get(id!);
  }
  const out: { start: number; end: number; pasted: string }[] = [];
  let from = 0;
  tags.forEach((open, i) => {
    const c = closeAfter[i];
    // A tag inside a block already taken is part of what was pasted.
    if (c === undefined || open.index < from) return;
    const close = tags[c]!;
    const pasted = text.slice(open.index + open[0].length, close.index).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    from = close.index + close[0].length;
    out.push({ start: open.index, end: from, pasted });
  });
  return out;
}

/** `text` with each well-formed pasted block replaced by the text pasted; the rest as typed. */
export function withPastedText(text: string): string {
  let out = '';
  let from = 0;
  for (const b of pastedBlocks(text)) {
    out += text.slice(from, b.start) + b.pasted;
    from = b.end;
  }
  return from === 0 ? text : out + text.slice(from);
}

/** The breaks Claude Code puts before a block; and after one: a second where the words that follow don't begin with one. */
const BEFORE = /\n\n$/, AFTER = /^\n(?:\n(?=[ \t])|(?=\n|$))/;
/** It marks a tag like its own that a person wrote. */
const MARKED = /<\\(?=\/?pasted_content)/g;

/**
 * A prompt as it was in Claude Code's box, the blanks at its ends aside, and where in it something was pasted. Words right
 * behind a block are on a line of their own, unless they begin with a blank: whether they were on one isn't told.
 */
export function pastedIn(told: string): { text: string; pasted: Span[] } {
  const blocks = pastedBlocks(told), pasted: Span[] = [];
  let text = '', from = 0;
  // At the two ends of the prompt there is no such break; one that is taken for it there is blank all the same, and off.
  const words = (to?: number): string => told.slice(from, to).replace(BEFORE, '').replace(AFTER, '').replace(MARKED, '<');
  for (const { start, end, pasted: was } of blocks) {
    text += words(start);
    const its = was.replace(MARKED, '<');
    pasted.push({ from: text.length, to: text.length + its.length });
    text += its;
    from = end;
  }
  text += words();
  const its = text.trim();
  return { text: its, pasted: moved(pasted, text.trimStart().length - text.length, its.length) };
}

/**
 * Whether `text` opens with a well-formed pasted block: then it is a prompt the person sent, even when the text pasted
 * starts with a tag like Claude Code's own messages (a command, a notification, bash mode).
 */
export function startsPasted(text: string): boolean {
  return text.startsWith('<pasted_content ') && pastedBlocks(text)[0]?.start === 0;
}

/** The text a person typed in a user entry; null for anything else (meta, agents, tool results, commands, notices). */
export function promptText(e: unknown): string | null {
  const o = e as Entry | null;
  if (!o || typeof o !== 'object' || o.type !== 'user' || o.isMeta === true || o.isSidechain === true) return null;
  const content = (o.message as Entry | undefined)?.content;
  let text: string;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    if (content.some((c) => (c as Entry | null)?.type === 'tool_result')) return null;
    text = content.filter((c) => (c as Entry | null)?.type === 'text' && typeof (c as Entry).text === 'string').map((c) => (c as Entry).text as string).join(' ');
  } else return null;
  text = withoutReminders(text).trim();
  if (PROMPT_SKIP_PREFIXES.some((p) => text.startsWith(p))) return null;
  text = oneLine(text.replace(/<\/?[a-zA-Z][\w-]*(?:\s[^<>]*)?>/g, ''));
  return text ? text.slice(0, PROMPT_MAX) : null;
}
