import { useLayoutEffect, useRef } from 'react';
import { inlines, type Among } from './Inlines';
import type { Flow } from './tree';

/**
 * A table, in a frame of its own that scrolls. `open`: rows are still arriving, and its columns only widen, or each of them
 * would move what is being read; when it no longer fits, the widest makes room for the others.
 */
export function Table({ table, among, open }: { table: Extract<Flow, { t: 'table' }>; among: Among; open: boolean }) {
  const box = useRef<HTMLDivElement>(null), room = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const frame = box.current!, heads = [...frame.querySelectorAll('th')], wide = frame.parentElement!.clientWidth;
    if (room.current !== wide) free(heads);
    room.current = wide;
    const widths = heads.map((h) => h.getBoundingClientRect().width);
    heads.forEach((h, n) => { h.style.minWidth = `${widths[n]}px`; });
    if (frame.scrollWidth > frame.clientWidth) heads[widths.indexOf(Math.max(...widths))]!.style.minWidth = '';
  }, [table, open]);
  // In a pane of another width it is laid out again.
  useLayoutEffect(() => {
    const frame = box.current!;
    const sizes = new ResizeObserver(([e]) => { if (room.current === null || Math.abs(e!.contentRect.width - room.current) < 1) return; room.current = null; free([...frame.querySelectorAll('th')]); });
    sizes.observe(frame.parentElement!);
    return () => sizes.disconnect();
  }, []);
  const at = (n: number) => { const align = table.align[n]; return align ? { textAlign: align } : undefined; };
  return (
    <div ref={box} className="chat-table">
      <table>
        <thead><tr>{table.head.map((c, n) => <th key={n} style={at(n)}>{inlines(c, among)}</th>)}</tr></thead>
        {table.rows.length > 0 && <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, n) => <td key={n} style={at(n)}>{inlines(c, among)}</td>)}</tr>)}</tbody>}
      </table>
    </div>
  );
}

const free = (heads: readonly HTMLElement[]) => { for (const h of heads) h.style.minWidth = ''; };
