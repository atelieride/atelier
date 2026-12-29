/** Words written to be read: Claude's, a report, a plan. */
export function Words({ md, quiet = false }: { md: string; quiet?: boolean }) {
  return <div className={quiet ? 'chat-words is-quiet' : 'chat-words'}>{md}</div>;
}
