import { describe, expect, it } from 'vitest';
import { voiceBrainArgs } from './args';

describe('voiceBrainArgs', () => {
  it('builds the exact argv of the warm brain process', () => {
    expect(voiceBrainArgs({ model: 'haiku', system: 'be brief' })).toEqual([
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', 'haiku', '--setting-sources', '', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      '--disable-slash-commands', '--system-prompt', 'be brief'
    ]);
  });
  it('passes the chosen model', () => {
    expect(voiceBrainArgs({ model: 'sonnet', system: 'x' })).toContain('sonnet');
  });
});
