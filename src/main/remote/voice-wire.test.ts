import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { buildVoiceVectors } from '../../../tests/support/voice-vectors';
import { deviceMessageSchema } from './messages';

const FILE = join(__dirname, '../../../tests/fixtures/voice-wire-vectors.json');

test('the voice vectors the iPhone app checks are exactly what this code builds', () => {
  const built = buildVoiceVectors();
  if (process.env.ATELIER_WRITE_VOICE_VECTORS === '1') writeFileSync(FILE, JSON.stringify(built, null, 1) + '\n');
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(built)));
});

test('a phone voice message is taken when the vectors accept it and refused when they refuse it', () => {
  const { device } = buildVoiceVectors();
  for (const m of device.accepted) expect(deviceMessageSchema.safeParse(m).success, JSON.stringify(m)).toBe(true);
  for (const m of device.refused) expect(deviceMessageSchema.safeParse(m).success, JSON.stringify(m)).toBe(false);
});
