// Steps of Claude's as the chat holds them, for the tests of their words.
import type { ChatItem, ToolWhat } from '@shared/chat/types';
import type { ToolItem } from '@shared/chat/work';

export type Tool = Extract<ChatItem, { k: 'tool' }>;
export const tool = (name: string, what: ToolWhat, o: Partial<Tool> = {}): ToolItem => ({ k: 'tool', id: 'i', at: 0, tool: name, title: null, what, status: 'ok', ms: 10, why: null, decision: null, ...o });
export const think = (ms: number | null = 6200, at = 0): Extract<ChatItem, { k: 'thinking' }> => ({ k: 'thinking', id: 'i', at, ms, text: '' });
type Of<T extends ToolWhat['t']> = Partial<Extract<ToolWhat, { t: T }>>;
export const read = (path: string, w: Of<'read'> = {}, o: Partial<Tool> = {}) => tool('Read', { t: 'read', path, from: null, to: null, media: null, ...w }, o);
export const search = (w: Of<'search'> = {}, o: Partial<Tool> = {}) => tool('Grep', { t: 'search', words: 'addVat(', where: null, found: 2, unit: 'file', ...w }, o);
export const edit = (w: Of<'edit'> = {}, o: Partial<Tool> = {}) => tool('Edit', { t: 'edit', path: '/p/src/total.ts', made: false, added: 3, removed: 1, hunks: [], cut: false, plan: false, ...w }, o);
export const run = (w: Of<'run'> = {}, o: Partial<Tool> = {}) => tool('Bash', { t: 'run', command: 'npm run seed -- --orders 200\necho done', out: null, exit: 0, tests: null, background: false, ...w }, o);
export const web = (w: Of<'web'> = {}, o: Partial<Tool> = {}) => tool(w.query ? 'WebSearch' : 'WebFetch', { t: 'web', url: null, query: null, links: [], out: null, ...w }, o);
export const mcp = (what: string, input = '', o: Partial<Tool> = {}) => tool('mcp__tickets__x', { t: 'mcp', service: 'Tickets', tool: what, input, out: null }, o);
export const skill = (name: string, o: Partial<Tool> = {}) => tool('Skill', { t: 'skill', name, args: '' }, o);
export const other = (name: string, input = '', o: Partial<Tool> = {}) => tool(name, { t: 'other', input, out: null }, o);
export const agent = (kind: string | null, o: Partial<Extract<ChatItem, { k: 'agent' }>> = {}): Extract<ChatItem, { k: 'agent' }> => ({ k: 'agent', id: 'i', at: 0, what: 'Find who uses the total', kind, status: 'ok', steps: 14, ms: 38_000, report: null, why: null, decision: null, ...o });
