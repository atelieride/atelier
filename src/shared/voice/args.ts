export type VoiceBrain = 'haiku' | 'sonnet';
export type VoiceTalk = 'quiet' | 'normal' | 'chatty';

/**
 * The argv of the brain: a long-lived `claude -p` fed stream-json turns, with no settings, tools, MCP servers, slash
 * commands or saved session, so it can only answer in text.
 */
export function voiceBrainArgs(o: { model: VoiceBrain; system: string }): string[] {
  return [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', o.model, '--setting-sources', '', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
    '--disable-slash-commands', '--system-prompt', o.system
  ];
}
