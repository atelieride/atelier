---
paths:
  - "scripts/sign-app.mjs"
  - "scripts/*update*"
  - "electron-builder.yml"
  - "build/**"
  - "tests/e2e/packaged*"
  - ".github/workflows/release.yml"
---

# Signing and packaging: pitfalls

- Signing: unsigned builds break Spotlight/Finder registration and TCC grants; a Developer ID keeps the identity
  stable. The hardened runtime needs `audio-input` for dictation; Playwright attaches with `--inspect`, so that fuse
  stays on.
- Spotlight/Finder icon caches can lie after reinstalling; `lsregister -f` helps, a reboot fixes the rest.
