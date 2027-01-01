import { memo, useLayoutEffect, useRef } from 'react';
import { inlines, type Among } from './Inlines';
import type { Flow } from './tree';

type Drawn = Extract<Flow, { t: 'table' }>;

const styleOf = (align: Drawn['align'][number] | undefined) => (align ? { textAlign: align } : undefined);

const Row = memo(function Row({ row, align, among }: { row: Drawn['rows'][number]; align: Drawn['align']; among: Among }) {
  return <tr>{row.map((c, n) => <td key={n} style={styleOf(align[n])}>{inlines(c, among)}</td>)}</tr>;
});

/**
 * A table, in a frame of its own that scrolls. `open`: rows are still arriving, and its columns only widen, or each of them
 * would move what is being read; when it no longer fits, the widest makes room for the others. `kept`: how many are finished.
 */
export function Table({ id, table, among, open, kept }: { id: string; table: Drawn; among: Among; open: boolean; kept: number }) {
  const box = useRef<HTMLDivElement>(null), room = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const frame = box.current!, heads = [...frame.querySelectorAll('th')], wide = frame.parentElement!.clientWidth;
    if (room.current !== wide) free(heads);
    room.current = wide;
    const widths = heads.map((h) => h.getBoundingClientRect().width);
    // Written only when it changes: in a long table each time it is laid out costs.
    heads.forEach((h, n) => { const w = `${widths[n]}px`; if (h.style.minWidth !== w) h.style.minWidth = w; });
    if (frame.scrollWidth > frame.clientWidth) heads[widths.indexOf(Math.max(...widths))]!.style.minWidth = '';
  }, [table, open]);
  // In a pane of another width it is laid out again.
  useLayoutEffect(() => {
    const frame = box.current!;
    const sizes = new ResizeObserver(([e]) => { if (room.current === null || Math.abs(e!.contentRect.width - room.current) < 1) return; room.current = null; free([...frame.querySelectorAll('th')]); });
    sizes.observe(frame.parentElement!);
    return () => sizes.disconnect();
  }, []);
  return (
    <div ref={box} className="chat-table" data-part={id}>
      <table>
        <thead><tr>{table.head.map((c, n) => <th key={n} style={styleOf(table.align[n])}>{inlines(c, among)}</th>)}</tr></thead>
        {table.rows.length > 0 && <tbody>{table.rows.map((r, n) => <Row key={n} row={r} align={table.align} among={n < kept ? 'words' : among} />)}</tbody>}
      </table>
    </div>
  );
}

const free = (heads: readonly HTMLElement[]) => { for (const h of heads) h.style.minWidth = ''; };
