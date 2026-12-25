import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { Language, LANGUAGE_VERSION, MIN_COMPATIBLE_VERSION } from 'web-tree-sitter';
import { parserPromise } from './helpers';

const vendor = new URL('../vendor/tree-sitter-devicetree/', import.meta.url);

test('the vendored grammar is the documented file and fits the pinned runtime', async () => {
  await parserPromise; // initializes the runtime
  const bytes = readFileSync(new URL('tree-sitter-devicetree.wasm', vendor));
  const hash = createHash('sha256').update(bytes).digest('hex');
  expect(readFileSync(new URL('README.md', vendor), 'utf8')).toContain(hash);
  const { abiVersion } = await Language.load(bytes);
  console.log(`Grammar ABI ${abiVersion}, runtime supports ${MIN_COMPATIBLE_VERSION}-${LANGUAGE_VERSION}`);
  expect(abiVersion).toBeGreaterThanOrEqual(MIN_COMPATIBLE_VERSION);
  expect(abiVersion).toBeLessThanOrEqual(LANGUAGE_VERSION);
});
