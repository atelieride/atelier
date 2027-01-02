// The lines of the list, each drawn by itself: a head, something the chat names, one of the places where it does.
import { memo } from 'react';
import { toNative } from '@shared/paths';
import { currentPlatform } from '@shared/platform';
import { FileIcon } from '../../components/FileIcon';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { addressTip, seen } from '../address';
import { Glyph, type GlyphName } from '../glyphs';
import { whenOf } from '../ticks';
import type { Row } from './list';
import type { Line } from './tree';

const tm = tc.mentioned;

/** A task wears its source's, a pull request and an issue their own, a page the world's or this computer's. */
function glyphFor({ in: sec, url, here }: Row): GlyphName {
  if (sec === 'artifacts') return 'artifact';
  if (sec === 'code') return /\/issues\//.test(url!) ? 'issue' : 'prOpen';
  if (sec === 'tasks') { const host = new URL(url!).hostname; return host.endsWith('.atlassian.net') ? 'jira' : host === 'app.clickup.com' ? 'clickup' : /(^|\.)notion\.(so|com|site)$/.test(host) ? 'notion' : 'task'; }
  return here ? 'screen' : 'globe';
}

/** Where it leads for certain, whatever it is called. */
export const tipOf = (row: Row): string => (row.url !== undefined ? addressTip(row.url) : `${seen(toNative(row.path!))}${row.gone ? `\n${tm.gone}` : row.away ? `\n${tm.away}` : ''}`);

/** Its folder, or its site, and what else there is to know of it. `top`: what a file with no folder is in. */
function Under({ row, top }: { row: Row; top: string }) {
  if (row.here) return <span className="mn-under">{tm.local(currentPlatform() === 'win32')}</span>;
  const note = row.gone ? tm.gone : row.away ? tm.away : null;
  return (
    <span className="mn-under">
      <span className={`mn-dir${row.url === undefined && row.under ? ' mono' : ''}`}>{row.under ? toNative(row.under) : top}</span>
      {note && <span className="mn-note">{note}</span>}
    </span>
  );
}

export interface LineProps {
  line: Line;
  i: number;
  top: number;
  height: number;
  on: boolean;
  /** Tab comes to it. */
  first: boolean;
  /** What a file with no folder is in: the project. */
  project: string;
}

/** One line of the tree: what is done on it is the list's, which hears it by `data-i`. */
export const TreeLine = memo(function TreeLine({ line, i, top, height, on, first, project }: LineProps) {
  const common = {
    role: 'treeitem', 'data-i': i, 'data-key': line.key, tabIndex: first ? 0 : -1, 'aria-selected': on, 'aria-level': line.level, 'aria-posinset': line.pos, 'aria-setsize': line.size,
    style: { top, height }
  } as const;
  const is = on ? ' is-on' : '';
  if (line.k === 'head') {
    return (
      <div {...common} className={`mn-head${is}`} aria-expanded={line.open} data-tip={line.in === 'steps' ? tm.stepsTip : undefined}>
        <span className="mn-cv" aria-hidden="true"><Icon name="chevron" size={11} stroke={2} /></span>
        <span className="section-label">{tm.in[line.in]}</span>
        <span className="mn-of mono">{line.count.toLocaleString('en-US')}</span>
      </div>
    );
  }
  if (line.k === 'mention') {
    const { m } = line, { text, from, to } = m.around;
    return (
      <div {...common} className={`mn-at${is}`} data-tip={tm.show}>
        <span className="mn-who"><b>{tm.who[m.who]}</b>{m.when !== null && <time>{whenOf(m.when, Date.now())}</time>}{m.line !== null && <span className="mono">:{m.line}</span>}</span>
        <span className="mn-words">{text.slice(0, from)}<b>{text.slice(from, to)}</b>{text.slice(to)}</span>
      </div>
    );
  }
  const { row } = line, opens = row.mentions.length > 0;
  return (
    <div {...common} className={`mn-row is-${row.in}${is}${row.gone ? ' is-gone' : ''}`} aria-expanded={opens ? line.open : undefined} data-tip={tipOf(row)}>
      <span className="mn-ic" aria-hidden="true">{row.away ? <Icon name="lock" size={14} stroke={1.6} /> : row.in === 'files' ? <FileIcon name={row.name} /> : <Glyph name={glyphFor(row)} size={15} />}</span>
      <span className="mn-t"><span className="mn-name">{row.name}</span>{' '}<Under row={row} top={project} /></span>
      {/* The keyboard opens it with →. */}
      {opens && (
        <button type="button" className="mn-more" tabIndex={-1} aria-label={tm.times(row.count)} data-tip={tm.times(row.count)}>
          {row.count > 1 && <span className="mono">×{row.count.toLocaleString('en-US')}</span>}<Icon name="chevron" size={12} stroke={2} />
        </button>
      )}
    </div>
  );
}, (a, b) => a.i === b.i && a.top === b.top && a.height === b.height && a.on === b.on && a.first === b.first && a.project === b.project && alike(a.line, b.line));

function alike(a: Line, b: Line): boolean {
  if (a.key !== b.key || a.pos !== b.pos || a.size !== b.size) return false;
  if (a.k === 'head') return b.k === 'head' && a.open === b.open && a.count === b.count;
  return a.k === 'row' ? b.k === 'row' && a.open === b.open && a.row === b.row : b.k === 'mention' && a.m === b.m;
}
