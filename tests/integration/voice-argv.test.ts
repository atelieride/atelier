import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { posixRel } from '../support/platform';

// The voice's brain can only answer in text: its one argv is voiceBrainArgs()'s (src/shared/voice/args.ts, whose unit
// test pins every flag). Here: nothing else in main builds one, and the process wrapper spawns nothing but the binary and
// the argv it was handed.

const root = join(__dirname, '..', '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

/** Every match of `re` in main's sources (tests left out), as `file: line`. */
function uses(re: RegExp): string[] {
  return walk(join(root, 'src/main')).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((line, i) => (re.test(line) ? [`${posixRel(root, f)}:${i + 1}`] : [])));
}

const brain = readFileSync(join(root, 'src/main/voice/brain.ts'), 'utf8');

test('voiceBrainArgs() is called exactly once in main, by the voice service, never by the process wrapper', () => {
  // The service that owns the brain is the one caller: the fresh brain of a restart or a rotation is built by the same code.
  const calls = uses(/\bvoiceBrainArgs\(/);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(/^src\/main\/voice\/service\.ts:/);
  expect(calls.filter((c) => c.startsWith('src/main/voice/brain.ts:'))).toEqual([]);
});

test('the brain spawns once, the binary it was handed with the argv it was handed', () => {
  expect(brain.match(/\bspawn(Fn)?\(/g)).toHaveLength(1);
  expect(brain).toMatch(/\bspawnFn\(this\.o\.claudeBin, this\.o\.args, \{/);
  // Nothing appended to or spliced into the argv on the way.
  expect(brain).not.toMatch(/o\.args\s*(\.(push|unshift|splice|concat)\b|=[^=])/);
  expect(brain).not.toMatch(/\[\.\.\.this\.o\.args/);
});
