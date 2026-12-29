// What Claude Code says on its screen while the API doesn't answer: why, when it asks again, and which try that is. It
// says so nowhere else.
import type { ApiTrouble } from '@shared/chat/live';

/** `ms`: how long until it asks again. */
export interface ApiWait { why: ApiTrouble; ms: number; n: number; of: number }

/** After the mark that turns while it waits. In a narrow terminal it goes on in the next row. */
const LINE = /^[^\s\w⏺❯]\s(\S[^\n·]*?)\s·\s+(?:retrying…|(?:retrying|will\s+retry)\s+in\s+((?:\d+[hms]\s?)+?))\s*·\s+attempt\s+(\d+)\/(\d+)\s*$/gmu;
const UNIT = { h: 3_600_000, m: 60_000, s: 1000 };

const WHY: readonly [RegExp, ApiTrouble][] = [[/529|overload/i, 'busy'], [/429|rate.?limit|usage limit/i, 'limit'], [/network|connect|offline|timed? ?out/i, 'network']];

export function apiWait(rows: readonly string[]): ApiWait | null {
  const last = [...rows.join('\n').matchAll(LINE)].at(-1);
  if (!last) return null;
  const [, label, time, n, of] = last as unknown as [string, string, string | undefined, string, string];
  const ms = [...(time ?? '').matchAll(/(\d+)([hms])/g)].reduce((sum, [, count, unit]) => sum + Number(count) * UNIT[unit as keyof typeof UNIT], 0);
  return { why: WHY.find(([is]) => is.test(label))?.[1] ?? 'other', ms, n: Number(n), of: Number(of) };
}
