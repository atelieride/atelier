import { execFileSync } from 'node:child_process';

const ps = (column: string, pid: number): string => execFileSync('/bin/ps', ['-o', `${column}=`, '-p', String(pid)], { encoding: 'utf8' }).trim();

/**
 * The shell of that pid runs this program in the foreground of its terminal, as the app sees it (`src/main/foreground.ts`).
 * By its name: a shell that is only just starting runs commands of its own, and what was typed in it meanwhile still waits.
 */
export function runs(pid: number, program: string): boolean {
  if (!pid) return false;
  try {
    const front = Number(ps('tpgid', pid));
    return front !== Number(ps('pgid', pid)) && ps('comm', front).endsWith(program);
  } catch { return false; }
}
