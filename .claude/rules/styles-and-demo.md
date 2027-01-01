---
paths:
  - "src/renderer/**/*.css"
  - "src/demo/**"
  - "site/**"
  - "src/shared/project-color.ts"
  - "tests/integration/demo-*"
---

# Styles and the live demo: pitfalls

- The live demo's first-paint budget moves by hundreds of bytes with no code change: a new hash for any lazy chunk
  renames nearly every chunk the entry lists. Compare the first-paint files before concluding code grew.
- A `:has()` on `:root`, `html` or `body` is re-matched on every DOM change: one cost the live demo 244 ms of blocking
  time. Page-wide state goes in a root data attribute the component sets (the palette's `data-palette`);
  `tests/integration/motion-budget.test.ts` refuses a root `:has()`.
- A rule that counts siblings (`:nth-last-child(…)`) with no class or tag of its own beside it is tried on every element
  there is, and Chromium then makes the style of a whole list again for each item it gets: eight times the work while
  Claude writes a long one. The same test refuses it.
- A size container (`container-type`) doesn't make a stacking context in Chromium: a `z-index: -1` layer inside one
  (the finished row's wave) needs `isolation: isolate` on its parent, or it paints under the parent's own fill.
- The workspace colors' count is `PROJECT_COLOR_COUNT` (`src/shared/project-color.ts`, 12), shared by windows,
  workspaces and activities. A change to it also needs every theme's `--ws-N` (`theme.css`, `themes*.css`), the
  `data-project-color` rules in `layout.css`, `WS_COLOR_ORDER` and the names in `en.ts`, and the look vectors copied to
  the iPhone app; the phone layout's zod schema (`ipc-schemas.ts`) reads the count, and a fixed `max(8)` there once
  refused every layout with a place wearing 9…12, silently. `src/main/ws-colors.test.ts` keeps every pair apart.
