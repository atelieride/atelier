import { describe, expect, it } from 'vitest';
import { apiWait } from './waits';

const under = '────────────────────────────';
const read = (...rows: string[]) => apiWait(['❯ Explain the cart    ', ...rows, '            ◐ medium · /effort', under, '❯  ', under]);

describe('why Claude Code waits for the API, by its own line', () => {
  it('what is wrong, when it is asked again, and which try that is', () => {
    expect(read('✻ API error · retrying in 1s · attempt 1/10')).toEqual({ why: 'other', ms: 1000, n: 1, of: 10 });
    expect(read('✻ 529 Overloaded · retrying in 32s · attempt 7/10', '  ⎿  If it persists, check your inference gateway (127.0.0.1:57443).')).toEqual({ why: 'busy', ms: 32_000, n: 7, of: 10 });
    expect(read('✶ API overloaded · retrying in 1m 5s · attempt 12/15')).toEqual({ why: 'busy', ms: 65_000, n: 12, of: 15 });
    expect(read('· 429 Rate limited · retrying in 2m · attempt 3/10')).toEqual({ why: 'limit', ms: 120_000, n: 3, of: 10 });
    expect(read('✻ Connection error · retrying in 4s · attempt 3/10')).toEqual({ why: 'network', ms: 4000, n: 3, of: 10 });
    expect(read('✻ Network is down · will retry in 1h 2m · attempt 3/10')).toEqual({ why: 'network', ms: 3_720_000, n: 3, of: 10 });
    const why = (label: string) => read(`✻ ${label} · retrying in 4s · attempt 3/10`)?.why;
    expect(['API overloaded', 'Rate limited', 'Usage limit reached', 'Request timed out', 'You are offline', '500 Internal server error'].map(why)).toEqual(['busy', 'limit', 'limit', 'network', 'network', 'other']);
  });

  it('asking again now', () => {
    expect(read('✻ 529 Overloaded · retrying… · attempt 3/10')).toEqual({ why: 'busy', ms: 0, n: 3, of: 10 });
  });

  it('on two rows in a narrow terminal', () => {
    expect(read('✻ API error · retrying in 1s · ', '  attempt 1/10')).toEqual({ why: 'other', ms: 1000, n: 1, of: 10 });
    expect(read('✻ API overloaded · retrying in ', '  3s · attempt 3/10', '  ⎿  If it persists, check your ')).toEqual({ why: 'busy', ms: 3000, n: 3, of: 10 });
    expect(read('✻ API error · retrying in 2s · attempt ', '  2/10')).toEqual({ why: 'other', ms: 2000, n: 2, of: 10 });
  });

  it('nothing but that line: not what is said about one, nor another', () => {
    expect(read('✻ Cooked for 8s · done 10:01 AM')).toBeNull();
    expect(read('⏺ The log says: 529 Overloaded · retrying in 3s · attempt 3/10')).toBeNull();
    expect(read('  529 Overloaded · retrying in 3s · attempt 3/10')).toBeNull();
    expect(read('✻ API error · retrying in soon · attempt 1/10')).toBeNull();
    expect(apiWait([])).toBeNull();
    // The last one, where an older one is still in sight.
    expect(read('✻ API error · retrying in 1s · attempt 1/10', '', '✻ API error · retrying in 2s · attempt 2/10')).toMatchObject({ n: 2 });
  });
});
