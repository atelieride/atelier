import { expect, test, vi } from 'vitest';
import type { VoiceDialog } from '@shared/voice/route';

vi.mock('./actions', () => ({ choose: vi.fn() }));

import { optionLook } from './DialogOptions';

const dialog = (wait: VoiceDialog['wait'], options: VoiceDialog['options'], several = false): VoiceDialog =>
  ({ wait, title: 'Bash: npm test', options, several });

test('only a permission\'s plain "Yes" is drawn as the primary option', () => {
  const permission = dialog('permission', [{ n: 1, label: 'Yes' }, { n: 2, label: 'Yes, and don\'t ask again for npm test' }, { n: 3, label: 'No' }]);
  expect(permission.options.map((o) => optionLook(permission, o).primary)).toEqual([true, false, false]);
  // A plan's first option is "Yes, and use auto mode": not the one to push.
  const plan = dialog('plan', [{ n: 1, label: 'Yes, and use auto mode' }, { n: 2, label: 'Yes, manually approve edits' }, { n: 3, label: 'No, keep planning' }]);
  expect(plan.options.some((o) => optionLook(plan, o).primary)).toBe(false);
  const question = dialog('question', [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }]);
  expect(question.options.some((o) => optionLook(question, o).primary)).toBe(false);
});

test('an option that needs words is said, not clicked; a menu or a choice of several is answered on the screen', () => {
  const plan = dialog('plan', [{ n: 1, label: 'Yes, and use auto mode' }, { n: 4, label: 'Tell Claude what to change', field: true }]);
  expect(plan.options.map((o) => optionLook(plan, o).kind)).toEqual(['click', 'say']);
  const several = dialog('question', [{ n: 1, label: 'Red' }, { n: 2, label: 'Blue' }], true);
  expect(several.options.map((o) => optionLook(several, o).kind)).toEqual(['screen', 'screen']);
  const menu = dialog('menu', [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }]);
  expect(menu.options.map((o) => optionLook(menu, o))).toEqual([{ kind: 'screen', primary: false }, { kind: 'screen', primary: false }]);
});
