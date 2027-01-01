// The demo build's stand-in for src/renderer/chat/mount.tsx (swapped in by compile/build.ts): nothing of the chat is drawn
// or loaded there.
import type * as App from '../../renderer/chat/mount';

export const ChatMount: typeof App.ChatMount = () => null;

export const ChatSwitch: typeof App.ChatSwitch = () => null;

export const ChatSettings: typeof App.ChatSettings = Object.assign(() => null, { load: () => Promise.resolve() });

export const PastMount: typeof App.PastMount = () => null;

export const readSide: typeof App.readSide = () => undefined;

export const readItems: typeof App.readItems = () => [];

export const toggleChat: typeof App.toggleChat = () => {};

export const addToChat: typeof App.addToChat = () => false;

export const sendFromChat: typeof App.sendFromChat = () => false;

export const throughChat: typeof App.throughChat = () => false;

const NONE: ReturnType<typeof App.useChatItems> = [];
export const useChatItems: typeof App.useChatItems = () => NONE;

/** The app's module's exports, every one: a new one is a type error here. */
const _surface: { [K in keyof typeof App]: unknown } = { ChatMount, ChatSwitch, ChatSettings, PastMount, readSide, readItems, toggleChat, addToChat, sendFromChat, throughChat, useChatItems };
void _surface;
