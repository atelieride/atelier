// The number of things a chat mentions, in the store while somebody sees it there.
import { useApp } from '../../store';
import { mentionsOf } from './lists';

export function watch(terminalId: string): () => void {
  const list = mentionsOf(terminalId);
  const tell = () => { const { count } = list.get(); if (useApp.getState().mentionedCount !== count) useApp.setState({ mentionedCount: count }); };
  const off = list.subscribe(tell), leave = list.look('count');
  tell();
  return () => { off(); leave(); };
}
