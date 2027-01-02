// chat.* in the demo: a chat on each of its Claude sessions, played beside the terminal (engine/chat.ts). Here is only the
// door: the player, and what the sessions say in their chats, come with the first one that opens.
import type { ChatApi } from '@shared/api';
import type { ChatPlayer, ChatTerminals } from '../engine/chat';
import type { DemoContext } from './context';

export type LoadChatPlayer = (ctx: DemoContext, terminals: ChatTerminals) => Promise<ChatPlayer>;
const loadPlayer: LoadChatPlayer = async (...a) => (await import('../engine/chat-load')).player(...a);

export function createChat(ctx: DemoContext, terminals: ChatTerminals, load = loadPlayer): ChatApi {
  let player: Promise<ChatPlayer> | null = null;
  // One that didn't come is asked for again.
  const its = () => (player ??= load(ctx, terminals).catch((e: unknown) => { player = null; throw e; }));
  const asks = <K extends Exclude<keyof ChatPlayer, 'close' | 'sendWaiting' | 'mentionedClose'>>(k: K) =>
    (async (...a: unknown[]) => ((await its())[k] as (...a: unknown[]) => unknown)(...a)) as ChatApi[K];
  const tells = <K extends 'close' | 'sendWaiting'>(k: K) => (id: string, key?: string) => { its().then((p) => p[k](id, key), () => {}); };
  return {
    offered: true, open: asks('open'), close: tells('close'), older: asks('older'), newer: asks('newer'), around: asks('around'), whole: asks('whole'), image: asks('image'), marks: asks('marks'),
    mentioned: asks('mentioned'), mentionedClose: () => {},
    find: asks('find'), past: asks('past'), send: asks('send'), sendWaiting: tells('sendWaiting'), stop: asks('stop'), takeBack: asks('takeBack'), mode: asks('mode'), closeMenu: asks('closeMenu'),
    leave: asks('leave'), answer: asks('answer'), unwait: asks('unwait'), commands: asks('commands'), draft: asks('draft'), keepPicture: asks('keepPicture')
  };
}
