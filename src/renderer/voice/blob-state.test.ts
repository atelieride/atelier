import { expect, test } from 'vitest';
import type { VoiceView } from '@shared/api';
import { blobState, chipOf, stillReason, worked } from './blob-state';

const view = (o: Partial<VoiceView> = {}): Pick<VoiceView, 'phase' | 'muted' | 'state' | 'dialog'> =>
  ({ phase: 'listening', muted: false, state: 'idle', dialog: null, ...o });
const dialog = { wait: 'permission' as const, title: 'Allow?', options: [{ n: 1, label: 'Yes' }], several: false, key: { ask: 'ask-1', page: 'page-1' } };

test('one blob state per phase of the conversation', () => {
  expect(blobState(view())).toBe('listening');
  expect(blobState(view({ phase: 'hearing' }))).toBe('hearing');
  expect(blobState(view({ phase: 'thinking' }))).toBe('thinking');
  // Starting is its own state: the person can't talk yet, and it must not look like the blob that listens.
  expect(blobState(view({ phase: 'starting' }))).toBe('starting');
  expect(blobState(view({ phase: 'starting', muted: true }))).toBe('starting');
  expect(blobState(view({ phase: 'starting', dialog }))).toBe('needs');
  expect(blobState(view({ phase: 'speaking' }))).toBe('speaking');
});

test('Claude working is the slow orbit while the conversation is at rest, and gives way to who has the floor', () => {
  expect(blobState(view({ state: 'working' }))).toBe('working');
  expect(blobState(view({ state: 'working', phase: 'hearing' }))).toBe('hearing');
  expect(blobState(view({ state: 'working', phase: 'speaking' }))).toBe('speaking');
  expect(blobState(view({ state: 'ended' }))).toBe('listening');
});

test('an open dialog is the amber ring over everything, and a closed microphone dims the rest', () => {
  expect(blobState(view({ dialog }))).toBe('needs');
  expect(blobState(view({ state: 'dialog', phase: 'speaking' }))).toBe('needs');
  expect(blobState(view({ dialog, muted: true }))).toBe('needs');
  expect(blobState(view({ muted: true }))).toBe('muted');
  expect(blobState(view({ muted: true, phase: 'speaking' }))).toBe('muted');
});

test('the blob stands still under Reduce motion and while the window is inactive, and moves otherwise', () => {
  const root = (window?: string) => ({ dataset: window ? { window } : {} }) as unknown as HTMLElement;
  expect(stillReason(root('active'), false)).toBeNull();
  expect(stillReason(root(), false)).toBeNull();
  expect(stillReason(root('inactive'), false)).toBe('inactive');
  expect(stillReason(root('active'), true)).toBe('reduced');
  expect(stillReason(root('inactive'), true)).toBe('reduced');
});

test('how long Claude has worked: nothing under a minute, minutes, hours', () => {
  expect(worked(0)).toBe('');
  expect(worked(59_000)).toBe('');
  expect(worked(2 * 60_000 + 5000)).toBe('2m');
  expect(worked(60 * 60_000)).toBe('1h');
  expect(worked(65 * 60_000)).toBe('1h 5m');
  expect(worked(-5)).toBe('');
  expect(worked(Number.NaN)).toBe('');
});

test('the state chip: working with its time, waiting for you, idle, closed', () => {
  const now = 10 * 60_000;
  expect(chipOf('working', { lastMessageAt: now - 2 * 60_000 }, now)).toEqual({ tone: 'working', text: 'Claude · working · 2m' });
  expect(chipOf('working', { lastMessageAt: now - 5000 }, now)).toEqual({ tone: 'working', text: 'Claude · working' });
  expect(chipOf('working', null, now)).toEqual({ tone: 'working', text: 'Claude · working' });
  expect(chipOf('dialog', null, now)).toEqual({ tone: 'waiting', text: 'Claude · waiting for you' });
  expect(chipOf('idle', null, now)).toEqual({ tone: 'idle', text: 'Claude · idle' });
  expect(chipOf('ended', null, now)).toEqual({ tone: 'idle', text: 'Claude · session closed' });
  // While voice mode starts the chip says so, whatever Claude does: the person can't talk yet.
  expect(chipOf('working', { lastMessageAt: now - 2 * 60_000 }, now, 'starting')).toEqual({ tone: 'starting', text: 'Getting ready…' });
  expect(chipOf('idle', null, now, 'listening')).toEqual({ tone: 'idle', text: 'Claude · idle' });
});

test('a muted blob stands still too: one frame, no loop', () => {
  const root = (window?: string) => ({ dataset: window ? { window } : {} }) as unknown as HTMLElement;
  expect(stillReason(root('active'), false, 'muted')).toBe('muted');
  expect(stillReason(root('active'), false, 'listening')).toBeNull();
  expect(stillReason(root('inactive'), false, 'muted')).toBe('inactive');
  expect(stillReason(root('active'), true, 'muted')).toBe('reduced');
});
