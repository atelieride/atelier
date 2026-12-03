// The mute shortcut is global only while voice mode is live. Tests never register a real system-wide shortcut: with the
// test switch on, a recording stand-in answers instead and logs what it was asked.

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface VoiceShortcut {
  register(accelerator: string, onPress: () => void): boolean;
  unregister(accelerator: string): void;
}

export function voiceShortcut(o: { fake: boolean; real: GlobalShortcutLike; log: (m: string) => void }): VoiceShortcut {
  if (!o.fake) return { register: (a, press) => o.real.register(a, press), unregister: (a) => { o.real.unregister(a); } };
  return {
    register: (a) => { o.log(`voice shortcut registered: ${a}`); return true; },
    unregister: (a) => { o.log(`voice shortcut released: ${a}`); }
  };
}
