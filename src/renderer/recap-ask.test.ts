import { expect, test } from 'vitest';
import { openRecap, recapAsk } from './recap-ask';
import { useApp } from './store';

const { setRecapOpen } = useApp.getState();

test('Recap opened from a session is about it, until it is closed', () => {
  expect(recapAsk()).toBeNull();
  openRecap({ terminalId: 'a', since: 5 });
  expect([useApp.getState().recapOpen, recapAsk()]).toEqual([true, { terminalId: 'a', since: 5 }]);
  // Whatever else changes meanwhile.
  useApp.setState({ paletteOpen: true });
  expect(recapAsk()).toEqual({ terminalId: 'a', since: 5 });
  setRecapOpen(false);
  expect(recapAsk()).toBeNull();
  setRecapOpen(true);
  expect(recapAsk()).toBeNull();
  // From one session, then from another.
  openRecap({ terminalId: 'a', since: 5 });
  openRecap({ terminalId: 'b', since: 7 });
  expect(recapAsk()).toEqual({ terminalId: 'b', since: 7 });
  setRecapOpen(false);
  expect(recapAsk()).toBeNull();
});
