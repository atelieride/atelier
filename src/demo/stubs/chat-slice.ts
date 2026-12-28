// The demo build's stand-in for src/renderer/chat/slice.ts (swapped in by compile/build.ts): the demo doesn't offer the
// chat, and its first paint has no room for what the app's first bundle holds of it.
import type * as App from '../../renderer/chat/slice';

export const createChatSlice: typeof App.createChatSlice = () => ({ chatFaces: [], setFace: () => {}, faceTerminal: () => {}, moveFace: () => {} });

export const chatStorage: typeof App.chatStorage = () => null;

export const chatOn: typeof App.chatOn = () => false;

export const chatFronts: typeof App.chatFronts = () => '';

export const chatFront: typeof App.chatFront = () => false;

/** The app's module's exports, every one: a new one is a type error here. */
const _surface: { [K in keyof typeof App]: unknown } = { createChatSlice, chatStorage, chatOn, chatFronts, chatFront };
void _surface;
