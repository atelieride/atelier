// What is dragged over the chat, from Finder, a web page or the window's own lists: dropped there, it is for the message.
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { TREE_PATH_TYPE, treeDragIsFolder, treeDragPath } from '../terminal/drop';
import { handed, rowOf, type Given } from './given';

/** It is over for as long as it says so: one that leaves the window all at once tells nothing sure. */
const IDLE_MS = 250;

const isRow = ({ dataTransfer: { types } }: DragEvent): boolean => types.includes(TREE_PATH_TYPE);
const isOurs = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files') || isRow(e);

/** Whether something for the message is over the element, and what the element listens to. */
export function useDrop(give: (all: Given[]) => void) {
  const [over, setOver] = useState(false), idle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const out = (): void => { clearTimeout(idle.current); setOver(false); };
  useEffect(() => () => clearTimeout(idle.current), []);
  return [over, {
    onDragOver(e: DragEvent) {
      if (!isOurs(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      clearTimeout(idle.current);
      idle.current = setTimeout(out, IDLE_MS);
      setOver(true);
    },
    onDragLeave(e: DragEvent) { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) out(); },
    onDrop(e: DragEvent) {
      if (!isOurs(e)) return;
      e.preventDefault();
      out();
      const row = isRow(e) ? treeDragPath() : null;
      give(row === null ? handed(e.dataTransfer) : [rowOf(row, treeDragIsFolder())]);
    }
  }] as const;
}
