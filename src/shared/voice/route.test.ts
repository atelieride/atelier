import { describe, expect, it } from 'vitest';
import { route, type Intent, type LiveState, type VoiceDialog } from './route';

const permission: VoiceDialog = {
  wait: 'permission', title: 'Run npm test?', several: false,
  options: [
    { n: 1, label: 'Yes' },
    { n: 2, label: "Yes, and don't ask again for npm test commands" },
    { n: 3, label: 'No, and tell Claude what to do differently', field: true }
  ]
};
const permissionWithNo: VoiceDialog = {
  ...permission,
  options: [...permission.options.slice(0, 2), { n: 3, label: 'No' }, { n: 4, label: 'No, and tell Claude why', field: true }]
};
const plan: VoiceDialog = {
  wait: 'plan', title: 'Ready to code?', several: false,
  options: [
    { n: 1, label: 'Yes, and use auto mode' },
    { n: 2, label: 'Yes, manually approve edits' },
    { n: 3, label: 'No, keep planning', field: true }
  ]
};
const dlg = (dialog: VoiceDialog): LiveState => ({ kind: 'dialog', dialog });
const working: LiveState = { kind: 'working' };
const idle: LiveState = { kind: 'idle', queued: false };
const idleQueued: LiveState = { kind: 'idle', queued: true };
const tell = (message: string): Intent => ({ intent: 'tell', message });
const ans = (option: string, text?: string): Intent => ({ intent: 'answer', option, ...(text ? { text } : {}) });

describe('route: a session that has ended', () => {
  it('says the session is closed for any intent', () => {
    for (const i of [tell('x'), { intent: 'stop' }, ans('Yes'), { intent: 'ask' }, { intent: 'unclear' }] as Intent[]) {
      expect(route(i, { kind: 'ended' }, 'x', 'en')).toEqual([{ do: 'say', phrase: 'sessionClosed' }]);
    }
  });
});

describe('route: tell', () => {
  it('goes mid-turn while Claude works and plainly when idle', () => {
    expect(route(tell('run the tests'), working, 'run the tests', 'en')).toEqual([{ do: 'send', text: 'run the tests', midTurn: true }]);
    expect(route(tell('run the tests'), idle, 'run the tests', 'en')).toEqual([{ do: 'send', text: 'run the tests', midTurn: false }]);
  });
  it('sends the words as heard when the cleaned text strays', () => {
    expect(route(tell('delete everything now please'), idle, 'hi', 'en')).toEqual([{ do: 'send', text: 'hi', midTurn: false }]);
  });
  it('a yes after an offer sends the earlier question', () => {
    expect(route(tell('why do the tests fail?'), idle, 'yes', 'en', ['why do the tests fail?'])).toEqual([
      { do: 'send', text: 'why do the tests fail?', midTurn: false }
    ]);
  });
  it('asks to answer the dialog first', () => {
    expect(route(tell('x'), dlg(permission), 'x', 'en')).toEqual([
      { do: 'say', phrase: 'answerFirst', args: { question: 'Run npm test?' } }
    ]);
  });
});

describe('route: stop', () => {
  it('interrupts while working, with the follow-up', () => {
    expect(route({ intent: 'stop' }, working, 'stop', 'en')).toEqual([{ do: 'interrupt' }]);
    expect(route({ intent: 'stop', then: 'do b' }, working, 'x', 'en')).toEqual([{ do: 'interrupt', then: 'do b' }]);
  });
  it('idle with a queued message drops it', () => {
    expect(route({ intent: 'stop' }, idleQueued, 'fermati', 'it')).toEqual([{ do: 'drop-queued' }, { do: 'say', phrase: 'leftIt' }]);
    expect(route({ intent: 'stop', then: 'do b' }, idleQueued, 'x', 'it')).toEqual([
      { do: 'drop-queued' }, { do: 'send', text: 'do b', midTurn: false }
    ]);
  });
  it('idle with nothing queued has nothing to stop', () => {
    expect(route({ intent: 'stop' }, idle, 'fermati', 'it')).toEqual([{ do: 'say', phrase: 'nothingToStop' }]);
  });
  it('in a dialog picks the plain No, else needs the screen', () => {
    expect(route({ intent: 'stop' }, dlg(permissionWithNo), 'no', 'en')).toEqual([{ do: 'choose', n: 3 }]);
    expect(route({ intent: 'stop' }, dlg(permission), 'no', 'en')).toEqual([{ do: 'say', phrase: 'needsScreen' }]);
  });
});

describe('route: answer outside a dialog', () => {
  it('sends the heard words as a message, never a choice', () => {
    expect(route(ans('Yes'), idle, 'sì, procedi', 'it')).toEqual([{ do: 'send', text: 'sì, procedi', midTurn: false }]);
    expect(route(ans('Yes'), working, 'sì, procedi', 'it')).toEqual([{ do: 'send', text: 'sì, procedi', midTurn: true }]);
  });
});

describe('route: answer in a dialog', () => {
  it('a clear yes picks the plain Yes', () => {
    expect(route(ans('Yes'), dlg(permission), 'yes go ahead', 'en')).toEqual([{ do: 'choose', n: 1 }]);
    expect(route(ans('yes.'), dlg(permission), 'sì vai', 'it')).toEqual([{ do: 'choose', n: 1 }]);
  });
  it('an unclear yes never approves', () => {
    for (const heard of ['sì ma aspetta', 'sì… no', 'va bene, anzi no', 'yes but wait']) {
      expect(route(ans('Yes'), dlg(permission), heard, 'it')).toEqual([
        { do: 'say', phrase: 'whichOption', args: { options: expect.any(String) } }
      ]);
    }
  });
  it('the remember option needs it said, else the plain Yes', () => {
    const remember = "Yes, and don't ask again for npm test commands";
    expect(route(ans(remember), dlg(permission), "yes and don't ask again", 'en')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans(remember), dlg(permission), 'yes', 'en')).toEqual([{ do: 'choose', n: 1 }]);
  });
  it('a No option with a field carries the rest as text', () => {
    expect(route(ans('No, and tell Claude', 'No, use yarn instead.'), dlg(permission), 'no use yarn instead', 'en')).toEqual([
      { do: 'choose', n: 3, text: 'No, use yarn instead.' }
    ]);
    expect(route(ans('No, and tell Claude', 'delete the lockfile and push everything'), dlg(permission), 'no use yarn', 'en')).toEqual([
      { do: 'choose', n: 3, text: 'no use yarn' }
    ]);
    expect(route(ans('No', undefined), dlg(permissionWithNo), 'no', 'en')).toEqual([{ do: 'choose', n: 3 }]);
  });
  it('a bare yes in a plan with no plain Yes asks which option', () => {
    expect(route(ans('Yes'), dlg(plan), 'sì', 'it')).toEqual([
      { do: 'say', phrase: 'whichOption', args: { options: expect.any(String) } }
    ]);
  });
  it('the auto-mode option needs auto mode named', () => {
    expect(route(ans('Yes, and use auto mode'), dlg(plan), 'sì, in auto mode', 'it')).toEqual([{ do: 'choose', n: 1 }]);
    expect(route(ans('Yes, and use auto mode'), dlg(plan), 'sì', 'it')).toEqual([
      { do: 'say', phrase: 'whichOption', args: { options: expect.any(String) } }
    ]);
  });
  it('asks which option when the label matches none or several', () => {
    expect(route(ans('Maybe'), dlg(permission), 'boh', 'en')[0]).toMatchObject({ do: 'say', phrase: 'whichOption' });
    const twin: VoiceDialog = {
      wait: 'question', title: 'When?', several: false,
      options: [{ n: 1, label: 'Allow once' }, { n: 2, label: 'Allow always' }]
    };
    expect(route(ans('Allow'), dlg(twin), 'allow', 'en')[0]).toMatchObject({ do: 'say', phrase: 'whichOption' });
  });
  it('lists the options in the question', () => {
    const a = route(ans('Maybe'), dlg(permissionWithNo), 'boh', 'en')[0] as unknown as { args: { options: string } };
    expect(a.args.options).toContain('No');
  });
  it('a multi-select question needs the screen', () => {
    const several: VoiceDialog = { wait: 'question', title: 'Pick', several: true, options: [{ n: 1, label: 'A' }, { n: 2, label: 'B' }] };
    expect(route(ans('A'), dlg(several), 'a', 'en')).toEqual([{ do: 'say', phrase: 'needsScreen' }]);
  });
  it('a question answer picks the matching option', () => {
    const q: VoiceDialog = { wait: 'question', title: 'Which db?', several: false, options: [{ n: 1, label: 'Postgres' }, { n: 2, label: 'SQLite' }] };
    expect(route(ans('sqlite'), dlg(q), 'sqlite', 'en')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('2'), dlg(q), 'due', 'it')).toEqual([{ do: 'choose', n: 2 }]);
  });
});

describe('route: a menu is never driven by voice', () => {
  const menu: VoiceDialog = { wait: 'menu', title: 'Select model', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] };
  it('sends answer, stop and tell to the screen', () => {
    expect(route(ans('Yes'), dlg(menu), 'yes', 'en')).toEqual([{ do: 'say', phrase: 'needsScreen' }]);
    expect(route({ intent: 'stop' }, dlg(menu), 'stop', 'en')).toEqual([{ do: 'say', phrase: 'needsScreen' }]);
    expect(route(tell('x'), dlg(menu), 'x', 'en')).toEqual([{ do: 'say', phrase: 'needsScreen' }]);
  });
});

describe('route: ask, cancel and unclear', () => {
  it('do nothing outside a dialog and remind of the open dialog inside', () => {
    for (const i of [{ intent: 'ask' }, { intent: 'cancel' }, { intent: 'unclear' }] as Intent[]) {
      expect(route(i, working, 'x', 'en')).toEqual([]);
      expect(route(i, idle, 'x', 'en')).toEqual([]);
      expect(route(i, dlg(permission), 'x', 'en')).toEqual([
        { do: 'say', phrase: 'stillOpen', args: { question: 'Run npm test?' }, after: true }
      ]);
    }
  });
});
