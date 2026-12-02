import { describe, expect, test } from 'vitest';
import { MAX_TOOLS_IN_FLIGHT, NO_TOOLS_IN_FLIGHT, TOOL_USE_ID_CHARS, armsSubmitGuard, toolsInFlight, type ToolsInFlight } from './tools-in-flight';
import { applyToolCallHook } from './tool-calls';
import { reduceHook } from './session';

const pre = (id?: string, tool = 'Bash') => ({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name: tool, ...(id ? { tool_use_id: id } : {}) });
const post = (id?: string, event = 'PostToolUse') => ({ hook_event_name: event, session_id: 's1', tool_name: 'Bash', ...(id ? { tool_use_id: id } : {}) });
const run = (...payloads: object[]): ToolsInFlight => payloads.reduce<ToolsInFlight>((s, p) => toolsInFlight(s, p), NO_TOOLS_IN_FLIGHT);
const count = (s: ToolsInFlight) => s.ids.length + s.anon;

describe('armsSubmitGuard', () => {
  test('a tool about to run, a permission request and an elicitation arm it', () => {
    expect(armsSubmitGuard(pre('a', 'Bash'))).toBe(true);
    expect(armsSubmitGuard(pre('b', 'AskUserQuestion'))).toBe(true);
    expect(armsSubmitGuard({ hook_event_name: 'PermissionRequest', session_id: 's1' })).toBe(true);
    expect(armsSubmitGuard({ hook_event_name: 'Elicitation', session_id: 's1' })).toBe(true);
  });
  test('a finished tool and a notification do not', () => {
    expect(armsSubmitGuard(post('a'))).toBe(false);
    expect(armsSubmitGuard({ hook_event_name: 'Notification', session_id: 's1' })).toBe(false);
  });
  test('a payload without an event name does not', () => {
    expect(armsSubmitGuard({ session_id: 's1' })).toBe(false);
    expect(armsSubmitGuard(null)).toBe(false);
    expect(armsSubmitGuard('PreToolUse')).toBe(false);
  });
});

describe('toolsInFlight', () => {
  test('a PreToolUse adds and its PostToolUse removes, by tool_use_id', () => {
    const s = run(pre('a'));
    expect(s.ids).toEqual(['a']);
    expect(run(pre('a'), post('a'))).toEqual(NO_TOOLS_IN_FLIGHT);
  });
  test('two parallel calls need both ends', () => {
    expect(count(run(pre('a'), pre('b'), post('a')))).toBe(1);
    expect(count(run(pre('a'), pre('b'), post('a'), post('b')))).toBe(0);
  });
  test('PostToolUseFailure removes too', () => {
    expect(count(run(pre('a'), post('a', 'PostToolUseFailure')))).toBe(0);
  });
  test('an end for an unknown id changes nothing', () => {
    const s = run(pre('a'));
    expect(toolsInFlight(s, post('zzz'))).toEqual(s);
    expect(toolsInFlight(run(pre()), post('zzz'))).toEqual(run(pre()));
  });
  test('hooks with no id count up and down, never below zero', () => {
    expect(count(run(pre(), pre()))).toBe(2);
    expect(count(run(pre(), pre(), post()))).toBe(1);
    expect(count(run(post(), post()))).toBe(0);
    expect(count(run(pre(), post(), post(), pre()))).toBe(1);
  });
  test('a repeated PreToolUse of the same id counts once', () => {
    expect(count(run(pre('a'), pre('a')))).toBe(1);
  });
  test.each(['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd'])('%s empties it', (event) => {
    expect(run(pre('a'), pre(), { hook_event_name: event, session_id: 's1' })).toEqual(NO_TOOLS_IN_FLIGHT);
  });
  test('other events leave it alone', () => {
    const s = run(pre('a'));
    for (const event of ['Notification', 'PermissionRequest', 'Elicitation', 'SubagentStop', 'PreCompact']) {
      expect(toolsInFlight(s, { hook_event_name: event, session_id: 's1' })).toEqual(s);
    }
    expect(toolsInFlight(s, 'junk')).toEqual(s);
  });
  test('more than 256 ids keep the newest 256', () => {
    expect(MAX_TOOLS_IN_FLIGHT).toBe(256);
    const s = run(...Array.from({ length: 300 }, (_, i) => pre(`t${i}`)));
    expect(s.ids).toHaveLength(256);
    expect(s.ids[0]).toBe('t44');
    expect(s.ids[255]).toBe('t299');
  });
  test('the id is cut where tool-calls cuts it, so both name a call alike', () => {
    const long = 'x'.repeat(TOOL_USE_ID_CHARS + 72);
    const windows = applyToolCallHook([], 'term', pre(long), 1000);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.id).toHaveLength(TOOL_USE_ID_CHARS);
    expect(run(pre(long)).ids).toEqual([windows[0]!.id]);
  });
});

describe('Elicitation in the session reducer', () => {
  test('is a known event that changes nothing', () => {
    const s = reduceHook(null, { hook_event_name: 'SessionStart', session_id: 's1' }, 1)!;
    expect(reduceHook(s, { hook_event_name: 'Elicitation', session_id: 's1' }, 2)).toEqual(s);
    expect(reduceHook(s, { hook_event_name: 'ElicitationResult', session_id: 's1' }, 3)).toEqual(s);
    expect(reduceHook(null, { hook_event_name: 'Elicitation', session_id: 's1' }, 2)).toBeNull();
  });
});
