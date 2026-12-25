import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { summarizeSupport } from '../src/core';
import { parserPromise } from './helpers';

const directory = fileURLToPath(new URL('./fixtures/zmk/', import.meta.url));

test('how much of the ZMK corpus is editable', async () => {
  const parser = await parserPromise;
  const levels = { full: [] as string[], partial: [] as string[], unsupported: [] as string[] };
  let bindings = 0;
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.keymap'))) {
    const document = parser.parse(readFileSync(directory + file, 'utf8'));
    const { level, editableLayers, totalLayers, reasons } = summarizeSupport(document);
    levels[level].push(
      level === 'full' ? file : `${file} (${editableLayers}/${totalLayers} layers: ${reasons.join(', ')})`,
    );
    for (const layer of document.layers.filter(({ editable }) => editable)) {
      bindings += (layer.bindings?.items.length ?? 0) + (layer.sensorBindings?.items.length ?? 0);
    }
  }
  console.log(
    `Corpus: ${levels.full.length} full, ${levels.partial.length} partial, ` +
      `${levels.unsupported.length} unsupported; ${bindings} editable bindings\n` +
      `Partial: ${levels.partial.join('; ')}\nUnsupported: ${levels.unsupported.join('; ')}`,
  );
  expect(levels.full).toHaveLength(84);
  expect(levels.partial).toEqual(['cradio.keymap (3/4 layers: structural-macro)']);
  expect(levels.unsupported).toEqual([
    'glove80_lh.keymap (0/0 layers: no-keymap, keymap-in-include)',
    'glove80_rh.keymap (0/0 layers: no-keymap, keymap-in-include)',
  ]);
});
