import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  applyEdits,
  type BindingTarget,
  decodeKeymap,
  encodeKeymap,
  type KeymapDocument,
  replaceBinding,
  replaceBindingParam,
} from '../src/core';
import { parserPromise, texts } from './helpers';

const directory = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}/`, import.meta.url));
const files = ['zmk', 'own'].flatMap((name) =>
  readdirSync(directory(name))
    .filter((file) => file.endsWith('.keymap'))
    .map((file) => directory(name) + file),
);
// Optional extra files that cannot be vendored, e.g. for licensing reasons.
for (const file of process.env.EXTRA_KEYMAPS?.split(':') ?? []) {
  if (!existsSync(file)) throw new Error(`EXTRA_KEYMAPS: ${file} does not exist`);
  files.push(file);
}
const parser = await parserPromise;

function* editableBindings(document: KeymapDocument): Generator<BindingTarget> {
  for (const [layer, { editable, ...lists }] of document.layers.entries()) {
    if (!editable) continue;
    for (const list of ['bindings', 'sensorBindings'] as const) {
      for (const binding of (lists[list]?.items ?? []).keys()) yield { layer, list, binding };
    }
  }
}

describe.each(files.map((file) => [basename(file), file] as const))('%s', (_name, file) => {
  const bytes = readFileSync(file);
  const source = decodeKeymap(bytes);
  const document = parser.parse(source);
  const targets = [...editableBindings(document)];
  const bindingAt = ({ layer, list, binding }: BindingTarget) =>
    document.layers[layer]![list ?? 'bindings']!.items[binding]!;

  test('decoding and encoding is lossless', () => {
    expect(Buffer.from(encodeKeymap(source)).equals(bytes)).toBe(true);
  });

  test('replacing a binding with itself changes nothing', () => {
    for (const target of targets) {
      const { range, text } = bindingAt(target);
      expect(source.slice(range.start, range.end)).toBe(text);
      const viaBinding = replaceBinding(parser, document, target, text);
      const viaEdit = applyEdits(parser, document, [{ ...range, newText: text }]);
      if (!viaBinding.ok) throw new Error(`${text}: ${viaBinding.error.message}`);
      if (!viaEdit.ok) throw new Error(`${text}: ${viaEdit.error.message}`);
      expect(Buffer.from(encodeKeymap(viaBinding.document.source)).equals(bytes)).toBe(true);
      expect(viaEdit.document.source === source).toBe(true);
    }
  });

  test('replacing a binding changes only its own text', () => {
    for (const target of targets) {
      const { range, text } = bindingAt(target);
      if (text.includes('/*')) continue; // covered by its own test
      const newText = target.list === 'sensorBindings' ? '&inc_dec_kp F23 LC(F24)' : '&mt LC(LSHFT) F24';
      const result = replaceBinding(parser, document, target, newText);
      if (!result.ok) throw new Error(`${text}: ${result.error.message}`);
      const updated = result.document.source;
      expect(updated.length).toBe(source.length - text.length + newText.length);
      expect(updated.slice(0, range.start) === source.slice(0, range.start)).toBe(true);
      expect(updated.slice(range.start, range.start + newText.length)).toBe(newText);
      expect(updated.slice(range.start + newText.length) === source.slice(range.end)).toBe(true);
    }
  });

  test('replacing a parameter changes only its own text', () => {
    for (const target of targets) {
      const { params } = bindingAt(target);
      const last = params.length - 1;
      const param = params[last];
      if (!param) continue;
      const result = replaceBindingParam(parser, document, target, last, 'LG(F24)');
      if (!result.ok) throw new Error(`${param.text}: ${result.error.message}`);
      const { start, end } = param.range;
      expect(result.document.source === `${source.slice(0, start)}LG(F24)${source.slice(end)}`).toBe(true);
    }
  });

  test('line endings, a BOM and emoji do not change what is read', () => {
    const variant = `\uFEFF// 😀 é 漢字 👩‍👩‍👧\r\n${source.replace(/\r?\n/g, '\r\n')}`;
    const other = parser.parse(variant);
    const normalize = (text: string): string => text.replace(/\r\n/g, '\n');
    expect(other.layers.map((layer) => [layer.name, layer.index, layer.editable])).toEqual(
      document.layers.map((layer) => [layer.name, layer.index, layer.editable]),
    );
    for (const layer of document.layers.keys()) {
      expect(texts(other, layer).map(normalize)).toEqual(texts(document, layer).map(normalize));
    }
    for (const layer of other.layers) {
      for (const { range, text } of layer.bindings?.items ?? []) {
        expect(variant.slice(range.start, range.end)).toBe(text);
      }
    }
  });
});

/**
 * Count bindings without using any of the code under test: strip comments, cut
 * out the keymap node and count references and known aliases in `bindings`.
 */
function countNaively(source: string): number {
  const text = source.replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
  const aliases = new Set([...text.matchAll(/^\s*#define\s+(\w+)\s+&/gm)].map((match) => match[1]!));
  const body = text.slice(text.search(/\bkeymap\s*\{/));
  let count = 0;
  for (const [, cells] of body.matchAll(/[^-\w]bindings\s*=\s*([^;]*);/g)) {
    count += cells!.match(/&?\w+/g)!.filter((word) => word.startsWith('&') || aliases.has(word)).length;
  }
  return count;
}

test('binding counts agree with an independent count', () => {
  let compared = 0;
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const document = parser.parse(source);
    const simple = !/^\s*#\s*if/m.test(source) && document.layers.every((layer) => layer.editable);
    if (!simple || document.layers.length === 0) continue;
    const total = document.layers.reduce((sum, layer) => sum + (layer.bindings?.items.length ?? 0), 0);
    expect([basename(file), total]).toEqual([basename(file), countNaively(source)]);
    compared++;
  }
  expect(compared).toBeGreaterThanOrEqual(80);
});
