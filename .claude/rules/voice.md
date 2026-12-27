---
paths:
  - "src/main/dictation/**"
  - "src/main/speech/**"
  - "src/main/voice/**"
  - "src/renderer/voice/**"
  - "src/renderer/dictation/**"
  - "src/shared/dictation*.ts"
  - "native/atelier-speech/**"
  - "native/atelier-whisper*"
---

# Dictation and voice mode: pitfalls

- whisper.cpp: encoder window proportional to audio (1.5× + 256) is ~4× faster; flash attention + reduced window
  produces garbage; warm up Metal at engine start.
- Voice processing (`native/atelier-speech/Capture.swift`) starts only with the microphone's and the speaker's client
  sides at one rate (-10875 otherwise), gives the voice in several unnamed channels (7 on a MacBook Air's own microphone:
  the first is taken, a converter left to choose gives silence), and for about 0.7 s after its engine closes any other
  engine may fail to start: that start is tried again, never taken for a lost microphone. The self-tests open no device:
  a change there needs a run on a real microphone.
- Dictation vocabulary: whisper keeps the *last* prompt tokens, so the most relevant terms go last: "Claude",
  "CLAUDE.md" and "Atelier" always end the list (dictated "Claude" came out as "cloud").
