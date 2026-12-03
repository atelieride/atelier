import { describe, expect, it } from 'vitest';
import { sayable } from './events';
import { choiceOutcome, route, spokenRequest, type Intent, type LiveState, type VoiceDialog } from './route';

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
    expect(route({ intent: 'stop', then: 'do b' }, working, 'stop and do b', 'en')).toEqual([{ do: 'interrupt', then: 'do b' }]);
  });
  it('idle with a queued message drops it: what came of it is the drop\'s own outcome, said once', () => {
    expect(route({ intent: 'stop' }, idleQueued, 'fermati', 'it')).toEqual([{ do: 'drop-queued' }]);
    expect(route({ intent: 'stop', then: 'do b' }, idleQueued, 'stop and do b', 'it')).toEqual([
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
  it('reads the options out as the voice may say them: a path by its last part, a word that may hold a secret hidden', () => {
    const remember: VoiceDialog = {
      wait: 'permission', title: 'Bash', several: false,
      options: [
        { n: 1, label: 'Yes' },
        { n: 2, label: "Yes, and don't ask again for TOKEN=hunter2 commands in /work/acme/billing" },
        { n: 3, label: 'No' }
      ]
    };
    expect(route(ans('Maybe'), dlg(remember), 'boh', 'en')).toEqual([
      { do: 'say', phrase: 'whichOption', args: { options: "Yes, Yes, and don't ask again for … commands in billing, No" } }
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

describe('route: the plan approval, answered every way', () => {
  const planNow: VoiceDialog = {
    wait: 'plan', title: 'Ready to code?', several: false,
    options: [
      { n: 1, label: 'Yes, and use auto mode' },
      { n: 2, label: 'Yes, manually approve edits' },
      { n: 3, label: 'Tell Claude what to change', field: true }
    ]
  };
  const which = [{ do: 'say', phrase: 'whichOption', args: { options: expect.any(String) } }];
  it('approving the edits oneself needs it said, as auto mode does', () => {
    expect(route(ans('Yes, manually approve edits'), dlg(planNow), 'sì, le approvo io', 'it')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('Yes, manually approve edits'), dlg(planNow), 'sì, manualmente', 'it')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('Yes, manually approve edits'), dlg(planNow), 'yes, I\'ll approve them myself', 'en')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('Yes, manually approve edits'), dlg(planNow), 'yes manually', 'en')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('Yes, manually approve edits'), dlg(planNow), 'sì', 'it')).toEqual(which);
    // Said for one, picked for the other: neither goes.
    expect(route(ans('Yes, and use auto mode'), dlg(planNow), 'sì, le approvo io', 'it')).toEqual(which);
    expect(route(ans('Yes, manually approve edits'), dlg(planNow), 'sì, in auto mode', 'it')).toEqual(which);
  });
  it('asking for changes approves nothing: the words go to Claude, no yes needed', () => {
    expect(route(ans('Tell Claude what to change', 'usa Postgres'), dlg(planNow), 'no, cambia: usa Postgres', 'it')).toEqual([
      { do: 'choose', n: 3, text: 'no, cambia: usa Postgres' }
    ]);
    expect(route(ans('No, keep planning', 'add the tests first'), dlg(plan), 'no, keep planning: add the tests first', 'en')).toEqual([
      { do: 'choose', n: 3, text: 'no, keep planning: add the tests first' }
    ]);
  });
  it('says what a choice did: approved, declined, back to planning, or simply done', () => {
    expect(choiceOutcome('plan', 'Yes, manually approve edits')).toBe('approved');
    expect(choiceOutcome('plan', 'Tell Claude what to change')).toBe('replan');
    expect(choiceOutcome('plan', 'No, keep planning')).toBe('replan');
    expect(choiceOutcome('permission', 'Yes')).toBe('approved');
    expect(choiceOutcome('permission', 'No, and tell Claude what to do differently')).toBe('declined');
    expect(choiceOutcome('question', 'Postgres')).toBe('ok');
    expect(choiceOutcome('question', 'Yes')).toBe('approved');
  });
});

describe('route: a question\'s option is chosen only when the words name it, or say a clear yes', () => {
  const q: VoiceDialog = {
    wait: 'question', title: 'Deploy?', several: false,
    options: [{ n: 1, label: 'Deploy now' }, { n: 2, label: 'Wait for review' }, { n: 3, label: 'Type something.', field: true }]
  };
  const which = [{ do: 'say', phrase: 'whichOption', args: { options: expect.any(String) } }];
  it('a hedged answer the brain mapped to an option asks which', () => {
    expect(route(ans('Deploy now'), dlg(q), 'sì ma aspetta', 'it')).toEqual(which);
    expect(route(ans('Wait for review'), dlg(q), 'mah, vediamo dopo due minuti', 'it')).toEqual(which);
  });
  it('the label said, its number, or a clear yes picks it', () => {
    expect(route(ans('Deploy now'), dlg(q), 'deploy now', 'en')).toEqual([{ do: 'choose', n: 1 }]);
    expect(route(ans('Deploy now'), dlg(q), 'deploy now please', 'en')).toEqual([{ do: 'choose', n: 1 }]);
    expect(route(ans('Wait for review'), dlg(q), 'la seconda', 'it')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('Wait for review'), dlg(q), 'option two', 'en')).toEqual([{ do: 'choose', n: 2 }]);
    expect(route(ans('Deploy now'), dlg(q), 'sì', 'it')).toEqual([{ do: 'choose', n: 1 }]);
  });
  it('an option that takes text carries the words as heard', () => {
    expect(route(ans('Type something.', 'tomorrow at nine'), dlg(q), 'tomorrow at nine', 'en')).toEqual([
      { do: 'choose', n: 3, text: 'tomorrow at nine' }
    ]);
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

describe('route: a yes is a yes on any approving label', () => {
  const allow: VoiceDialog = {
    wait: 'permission', title: 'Allow?', several: false,
    options: [{ n: 1, label: 'Allow once' }, { n: 2, label: 'Deny' }]
  };
  const proceed: VoiceDialog = {
    wait: 'permission', title: 'Go on?', several: false,
    options: [{ n: 1, label: 'Proceed' }, { n: 2, label: 'No' }]
  };
  it('a hesitant answer does not pick Allow', () => {
    expect(route(ans('Allow once'), dlg(allow), 'ehm forse', 'it')[0]).toMatchObject({ do: 'say', phrase: 'whichOption' });
  });
  it('a clear yes picks Proceed', () => {
    expect(route(ans('Proceed'), dlg(proceed), 'sì vai', 'it')).toEqual([{ do: 'choose', n: 1 }]);
    expect(route(ans('No'), dlg(proceed), 'no', 'en')).toEqual([{ do: 'choose', n: 2 }]);
  });
  it('stop on a question never chooses', () => {
    const q: VoiceDialog = { wait: 'question', title: 'Which?', several: false, options: [{ n: 1, label: 'A' }, { n: 2, label: 'No' }] };
    expect(route({ intent: 'stop' }, dlg(q), 'stop', 'en')).toEqual([{ do: 'say', phrase: 'needsScreen' }]);
  });
});

describe('route: filler words do not select a qualified yes', () => {
  const session: VoiceDialog = {
    wait: 'permission', title: 'Run?', several: false,
    options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'Yes, allow during this session' }, { n: 3, label: 'No' }]
  };
  it('ehm sì and sì, grazie on a plan with no plain Yes ask which', () => {
    for (const heard of ['ehm sì', 'sì, grazie']) {
      expect(route(ans('Yes, manually approve edits'), dlg(plan), heard, 'it')[0]).toMatchObject({ do: 'say', phrase: 'whichOption' });
    }
  });
  it('sì, grazie picks the plain Yes when the brain picked the session-wide one', () => {
    expect(route(ans('Yes, allow during this session'), dlg(session), 'sì, grazie', 'it')).toEqual([{ do: 'choose', n: 1 }]);
  });
  it('sì, non chiedermelo più still picks the remember option', () => {
    expect(route(ans("Yes, and don't ask again for npm test commands"), dlg(permission), 'sì, non chiedermelo più', 'it')).toEqual([
      { do: 'choose', n: 2 }
    ]);
  });
});

describe('route: the follow-up of a stop is checked against what was heard', () => {
  const heard = 'fermati e invece apri la pull request';
  it('keeps the brain text when it is the tail of what was heard', () => {
    expect(route({ intent: 'stop', then: 'apri la pull request' }, working, heard, 'it')).toEqual([
      { do: 'interrupt', then: 'apri la pull request' }
    ]);
    expect(route({ intent: 'stop', then: 'apri la pull request' }, idleQueued, heard, 'it')).toEqual([
      { do: 'drop-queued' }, { do: 'send', text: 'apri la pull request', midTurn: false }
    ]);
  });
  it('sends what was heard when the brain text strays', () => {
    expect(route({ intent: 'stop', then: 'cancella il branch' }, working, heard, 'it')).toEqual([{ do: 'interrupt', then: heard }]);
    expect(route({ intent: 'stop', then: 'cancella il branch' }, idleQueued, heard, 'it')).toEqual([
      { do: 'drop-queued' }, { do: 'send', text: heard, midTurn: false }
    ]);
    expect(route({ intent: 'stop', then: 'cancella il branch' }, idle, heard, 'it')).toEqual([{ do: 'send', text: heard, midTurn: false }]);
  });
});

describe('route: a negation before the follow-up is never lost', () => {
  it('sends what was heard', () => {
    expect(route({ intent: 'stop', then: 'delete the branch' }, working, "stop, don't delete the branch", 'en')).toEqual([
      { do: 'interrupt', then: "stop, don't delete the branch" }
    ]);
    expect(route({ intent: 'stop', then: 'cancella il branch' }, idleQueued, 'fermati, non cancellare il branch', 'it')).toEqual([
      { do: 'drop-queued' }, { do: 'send', text: 'fermati, non cancellare il branch', midTurn: false }
    ]);
  });
});

describe('route: persistent options and declines', () => {
  const persistent: VoiceDialog = {
    wait: 'permission', title: 'Run?', several: false,
    options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'Always allow' }, { n: 3, label: 'No' }]
  };
  const sessionOnly: VoiceDialog = {
    wait: 'permission', title: 'Run?', several: false,
    options: [{ n: 1, label: 'Allow for this session' }, { n: 2, label: 'Deny' }]
  };
  it('a plain yes never picks a persistent option', () => {
    expect(route(ans('Always allow'), dlg(persistent), 'sì', 'it')).toEqual([{ do: 'choose', n: 1 }]);
    expect(route(ans('Allow for this session'), dlg(sessionOnly), 'sì', 'it')[0]).toMatchObject({ do: 'say', phrase: 'whichOption' });
  });
  it('Deny, Reject, Cancel, Nega, Rifiuta and Annulla are declines', () => {
    for (const label of ['Deny', 'Reject', 'Cancel', 'Nega', 'Rifiuta', 'Annulla']) {
      const d: VoiceDialog = { wait: 'permission', title: 'Run?', several: false, options: [{ n: 1, label: 'Allow once' }, { n: 2, label }] };
      expect(route(ans(label), dlg(d), 'ehm', 'it'), label).toEqual([{ do: 'choose', n: 2 }]);
    }
  });
});

describe('route: names the session knows', () => {
  it('lets a tell use a respelling toward a known name', () => {
    expect(route(tell('apri il file router.ts'), idle, 'apri il file roter.ts', 'it', [], ['router.ts'])).toEqual([
      { do: 'send', text: 'apri il file router.ts', midTurn: false }
    ]);
  });
});

describe('the request as the voice reads it out', () => {
  it('a dialog with no lead of its own is read whole, its question after its title', () => {
    const d: VoiceDialog = { wait: 'question', title: 'Bash command\nRemove the build folder', question: 'Do you want to proceed?', several: false, options: [{ n: 1, label: 'Yes' }] };
    expect(spokenRequest(d)).toBe(sayable('Bash command\nRemove the build folder\nDo you want to proceed?'));
    expect(spokenRequest({ ...d, spoken: 'Bash, rm -rf build' })).toBe('Bash, rm -rf build');
  });
});
