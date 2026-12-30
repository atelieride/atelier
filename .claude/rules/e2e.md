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
