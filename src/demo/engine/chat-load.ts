// The chat's player with the conversations it plays, as one chunk: bridge/chat.ts asks for it when the first chat opens.
/// <reference path="../env.d.ts" />
import talk from 'virtual:demo-chat';
import type { DemoContext } from '../bridge/context';
import { createPlayer, type ChatPlayer, type ChatTerminals } from './chat';

export const player = (ctx: DemoContext, terminals: ChatTerminals): ChatPlayer => createPlayer(talk, ctx, terminals);
