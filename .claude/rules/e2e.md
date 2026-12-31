---
paths:
  - "tests/e2e/**"
  - "playwright*.config.ts"
---

# Writing an e2e spec

- Chromium's fake audio device returns silence on macOS and still triggers the microphone prompt: don't use it.
- Screenshots to look at go through `look()` (`tests/e2e/shots.ts`): taken only with `ATELIER_E2E_SHOTS=1`, so a
  normal run pays neither the shot nor its settle wait. Production timings a test would wait for get a test-only
  `devEnv()` override (`testMs()`), never a longer `waitForTimeout`.
- The app's transitions are script animations (`play()` in `src/renderer/motion.ts`): a spec that measures or clicks
  right after a split, a new session, the palette or a tab switch waits for them with `rested()`
  (`tests/e2e/layout.ts`). The launch animation stays off in e2e unless the spec sets `ATELIER_TEST_INTRO=1`.
- What each frame shows is looked at with `eachFrame()` (same file): from an observer of sizes, once the page is laid out and
  before it is painted. A message sent from an animation frame comes after it, and at times what came next is in the page
  by then, with nothing laid out for it yet.
- What a spec types in a terminal through the window counts as a person's typing: Atelier types nothing there for a moment
  after it, and a draft stays in the fake Claude's box. What happens (`ev:…`) is told with `say()` of `chat-app.ts`, in a
  sequence that no person types (`tests/support/fake-event.ts`).
- The window is drawn at a scale of 2 here: how far a page is from its end can be half a pixel (`farBy()`, `fromEnd()`).
- A page is moved as by hand with a `WheelEvent` before its `scrollTop` changes: from a script alone it may be held where it
  was. A click that finds its target moving is tried again, and the page scrolled for it: let it rest first (`rested()`
  waits for the app's animations, not for a page on its way to its end).
- Where what counts is how long something was there, the test has a hand in the page's clock (`win.clock`): a wait is short
  for a busy computer, and never too short. It is installed first of all: it begins anew, and what the page noted before
  is then of a time to come. It holds the timers, `Date`, `performance`, animation frames and an event's `timeStamp`; what
  the browser does by itself isn't in it (what is laid out, a `ResizeObserver`, CSS animations, messages from main): let
  that come before time goes by, and after (`laidOut()` and `passes()` in `chat-cards.spec.ts`).
- What CSS writes on a button (`content`) is part of the name it is looked for by, and of what is read out: with `/ ''` after
  it, it isn't.
