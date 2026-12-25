import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  addEntry,
  addSensorBinding,
  decodeKeymap,
  deleteEntry,
  type EditResult,
  type KeymapDocument,
  readCombos,
  readConditionalLayers,
  removeLastSensorBinding,
  setProperties,
} from '../src/core';
import { layerSource, parserPromise } from './helpers';

const parser = await parserPromise;
const ok = (result: EditResult): KeymapDocument => {
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
};
const error = (result: EditResult): string => (result.ok ? 'accepted' : result.error.message);

const combos = (inside: string): string =>
  `#define NAV 1\n#define THUMB 3\n/ {\n    combos {\n        compatible = "zmk,combos";\n${inside}    };\n    keymap {\n        compatible = "zmk,keymap";\n        base { bindings = <&kp A &kp B>; };\n        nav { bindings = <&kp C &kp D>; };\n    };\n};\n`;
const ESC = `        esc {
            timeout-ms = <50>; // quick
            key-positions = <0 THUMB>;
            layers = <NAV>;
            bindings = <&kp ESC>;
        };
`;

describe('combos', () => {
  test('reads every setting', () => {
    const [combo] = readCombos(parser.parse(combos(ESC)));
    expect(combo).toMatchObject({
      name: 'esc',
      readOnly: null,
      keyPositions: [{ text: '0', value: 0 }, { text: 'THUMB', value: 3 }],
      binding: { behavior: 'kp', params: [{ text: 'ESC' }] },
      layers: ['NAV'],
      timeoutMs: '50',
      requirePriorIdleMs: null,
      slowRelease: false,
    });
  });

  test('changes only the given settings and keeps comments', () => {
    const source = combos(ESC);
    const document = parser.parse(source);
    const [combo] = readCombos(document);
    const changed = ok(
      setProperties(
        parser,
        document,
        combo!.node,
        { 'key-positions': '<0 1>', layers: null, 'slow-release': true, 'timeout-ms': '<80>' },
        'escape',
      ),
    );
    expect(changed.source).toBe(
      source
        .replace('esc {', 'escape {')
        .replace('<50>', '<80>')
        .replace('<0 THUMB>', '<0 1>')
        .replace('            layers = <NAV>;\n', '')
        .replace('<&kp ESC>;', '<&kp ESC>;\n            slow-release;'),
    );
  });

  test('no change gives the same document', () => {
    const document = parser.parse(combos(ESC));
    const result = setProperties(parser, document, readCombos(document)[0]!.node, { 'timeout-ms': '< 50 >'.replaceAll(' ', '') });
    expect(ok(result).source).toBe(document.source);
  });

  test.each(['<1>; evil = <2>', '<1', '<1 2>> <', '<1> /* x', '"a', '<&kp A> }; x {'])('rejects the value %s', (value) => {
    const document = parser.parse(combos(ESC));
    const result = setProperties(parser, document, readCombos(document)[0]!.node, { 'timeout-ms': value });
    expect(result.ok).toBe(false);
    expect(addEntry(parser, document, 'combo', 'x', { 'key-positions': value, bindings: '<&kp A>' }).ok).toBe(false);
  });

  test('refuses to drop a comment inside a value', () => {
    const document = parser.parse(combos(ESC.replace('<0 THUMB>', '<0 /* left */ THUMB>')));
    expect(error(setProperties(parser, document, readCombos(document)[0]!.node, { 'key-positions': '<1 2>' }))).toMatch(/comment/);
  });

  test('is read-only when defined twice, in two sections or by a macro', () => {
    const twice = parser.parse(combos(ESC + ESC));
    expect(readCombos(twice).map((c) => c.readOnly)).toEqual(Array(2).fill('It is defined in several places'));
    const sections = parser.parse(
      combos(ESC).replace('    keymap {', `    more { compatible = "zmk,combos"; b { bindings = <&kp B>; key-positions = <1 2>; }; };\n    keymap {`),
    );
    expect(readCombos(sections).every((c) => c.readOnly?.includes('several combo sections'))).toBe(true);
    expect(error(addEntry(parser, sections, 'combo', 'x', { bindings: '<&kp X>' }))).toMatch(/several combo sections/);
  });

  test('a conditional block makes the combo read-only', () => {
    const document = parser.parse(combos(ESC.replace('            layers = <NAV>;\n', '#ifdef X\n            layers = <NAV>;\n#endif\n')));
    expect(readCombos(document).every((c) => c.readOnly !== null)).toBe(true);
  });

  test('creates the section when there is none, with CRLF', () => {
    const source = layerSource('&kp A &kp B').replaceAll('\n', '\r\n');
    const added = ok(addEntry(parser, parser.parse(source), 'combo', 'My Combo!', { 'key-positions': '<0 1>', bindings: '<&kp ESC>' }));
    expect(added.source).not.toMatch(/[^\r]\n/);
    expect(readCombos(added)).toMatchObject([{ name: 'my_combo', readOnly: null }]);
    expect(added.layers[0]!.bindings!.items).toHaveLength(2);
  });

  test('deleting takes the comment above along and leaves the rest', () => {
    const other = ESC.replace('esc {', 'tab {');
    const document = parser.parse(combos(`${ESC}\n        // Tab\n${other}`));
    const deleted = ok(deleteEntry(parser, document, readCombos(document)[1]!.node));
    expect(deleted.source).toBe(combos(`${ESC}\n`));
  });
});

describe('conditional layers', () => {
  test('add, change and delete', () => {
    const document = parser.parse(combos(''));
    const added = ok(addEntry(parser, document, 'conditional-layer', 'tri', { 'if-layers': '<0 NAV>', 'then-layer': '<2>' }));
    const [tri] = readConditionalLayers(added);
    expect(tri).toMatchObject({ name: 'tri', readOnly: null, ifLayers: ['0', 'NAV'], thenLayer: '2' });
    const changed = ok(setProperties(parser, added, tri!.node, { 'then-layer': '<3>' }));
    expect(changed.source).toBe(added.source.replace('then-layer = <2>', 'then-layer = <3>'));
    expect(readConditionalLayers(ok(deleteEntry(parser, changed, tri!.node)))).toEqual([]);
  });
});

describe('encoders', () => {
  const VOLUME = '&inc_dec_kp C_VOL_UP C_VOL_DN';
  test.each([
    ['one group', `      sensor-bindings = <${VOLUME}>;\n`],
    ['two groups', `      sensor-bindings = <${VOLUME}>, <${VOLUME}>;\n`],
  ])('add then remove restores the text: %s', (_, sensors) => {
    const document = parser.parse(layerSource('&kp A', '', sensors));
    const added = ok(addSensorBinding(parser, document, 0, '&inc_dec_kp PG_UP PG_DN'));
    expect(added.layers[0]!.sensorBindings!.items).toHaveLength(document.layers[0]!.sensorBindings!.items.length + 1);
    expect(ok(removeLastSensorBinding(parser, added, 0)).source).toBe(document.source);
  });
  test('the last one of two groups takes its group along', () => {
    const document = parser.parse(layerSource('&kp A', '', `      sensor-bindings = <${VOLUME}>, <${VOLUME}>;\n`));
    expect(ok(removeLastSensorBinding(parser, document, 0)).source).toBe(
      layerSource('&kp A', '', `      sensor-bindings = <${VOLUME}>;\n`),
    );
  });
  test.each(['&kp A> <', '&kp A &kp B', 'x; y', ''])('rejects %j', (binding) => {
    expect(addSensorBinding(parser, parser.parse(layerSource('&kp A')), 0, binding).ok).toBe(false);
  });
});

const fixtures = fileURLToPath(new URL('fixtures/zmk/', import.meta.url));
describe('ZMK keymaps', () => {
  test.each(readdirSync(fixtures).filter((f) => f.endsWith('.keymap')))('%s', (file) => {
    const document = parser.parse(decodeKeymap(readFileSync(fixtures + file)));
    if (document.layers.length === 0) return;

    for (const kind of ['combo', 'conditional-layer'] as const) {
      const read = kind === 'combo' ? readCombos : readConditionalLayers;
      const properties: Record<string, string> =
        kind === 'combo' ? { 'key-positions': '<0 1>', bindings: '<&kp ESC>' } : { 'if-layers': '<0 1>', 'then-layer': '<2>' };
      const before = read(document);
      expect(before.filter((entry) => entry.readOnly !== null)).toEqual([]);
      const added = ok(addEntry(parser, document, kind, 'added_here', properties));
      expect(read(added).map((entry) => entry.name)).toEqual([...before.map((entry) => entry.name), 'added_here']);
      const { node } = read(added).at(-1)!;
      const removed = ok(deleteEntry(parser, added, node));
      if (before.length > 0) expect(removed.source.replace(/\s+/g, '')).toBe(document.source.replace(/\s+/g, ''));
      for (const entry of before) {
        expect(read(ok(deleteEntry(parser, document, entry.node)))).toHaveLength(before.length - 1);
        const [name, value] = Object.entries(properties)[0]!;
        const changed = ok(setProperties(parser, document, entry.node, { [name]: value }));
        const property = document.nodes[entry.node]!.properties.find((p) => p.name === name)!.value!;
        const end = property.start + property.text.length;
        const tail = document.source.length - end;
        expect(changed.source.slice(0, property.start)).toBe(document.source.slice(0, property.start));
        expect(changed.source.slice(changed.source.length - tail)).toBe(document.source.slice(end));
      }
    }
    for (const [i, layer] of document.layers.entries()) {
      if (!layer.editable) continue;
      const added = ok(addSensorBinding(parser, document, i, '&inc_dec_kp A B'));
      expect(added.layers[i]!.sensorBindings!.items.at(-1)!.text).toBe('&inc_dec_kp A B');
      expect(ok(removeLastSensorBinding(parser, added, i)).source).toBe(document.source);
    }
  });
});
