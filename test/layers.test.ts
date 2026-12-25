import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  addLayer,
  type BehaviorInfo,
  decodeKeymap,
  deleteLayer,
  type EditResult,
  findLayerReferences,
  type KeymapDocument,
  moveLayer,
  planLayerDeletion,
  renameLayer,
  replaceBinding,
  resolveBehaviors,
} from '../src/core';
import data from '../src/data/zmk-data.json';
import { parserPromise, texts } from './helpers';

const parser = await parserPromise;
const behaviorsOf = (document: KeymapDocument): ReadonlyMap<string, BehaviorInfo> =>
  resolveBehaviors(document, data.behaviors);
const ok = (result: EditResult): KeymapDocument => {
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
};
const error = (result: EditResult): string => (result.ok ? 'accepted' : result.error.message);

const SOURCE = `#include <behaviors.dtsi>
#define BASE 0
#define NAV 1
#define SYM 2 // symbols
/ {
    combos {
        compatible = "zmk,combos";
        esc { bindings = <&kp ESC>; key-positions = <0 1>; layers = <0 2>; };
    };
    behaviors {
        lh: layer_hold {
            compatible = "zmk,behavior-hold-tap";
            #binding-cells = <2>;
            bindings = <&mo>, <&kp>;
        };
    };
    conditional_layers {
        compatible = "zmk,conditional-layers";
        tri { if-layers = <0 2>; then-layer = <3>; };
    };
    keymap {
        compatible = "zmk,keymap";

        // The base layer
        base {
            bindings = <
                &kp A    &mo NAV
                &lt SYM X  &lh 2 B
            >;
        };

        // Arrows
        nav { /* keep */
            display-name = "Nav";
            bindings = <&kp LEFT &trans &trans &to 0>;
        };

        sym {
            bindings = <&kp N1 &kp N2 &trans &tog 3>;
        }; // end of sym

        adj {
            bindings = <&trans &trans &trans &none>;
        };
    };
};
`;
const document = parser.parse(SOURCE);
const behaviors = behaviorsOf(document);

test('finds references through custom behaviors, combos and conditional layers', () => {
  const { references, defines, blockers, cautions } = findLayerReferences(document, behaviors);
  expect(references.map((r) => r.value)).toEqual([0, 2, 0, 2, 3, 1, 2, 2, 0, 3]);
  expect(defines.map((d) => d.name)).toEqual(['BASE', 'NAV', 'SYM']);
  expect(blockers).toEqual([]);
  expect(cautions).toEqual([]);
});

describe('add', () => {
  test('inserts a transparent layer with the same shape and nothing else', () => {
    const after = ok(addLayer(parser, document, 'My Layer "2"'));
    expect(after.layers.at(-1)).toMatchObject({ name: 'my_layer_2', displayName: 'My Layer "2"', index: 4 });
    expect(texts(after, 4)).toEqual(['&trans', '&trans', '&trans', '&trans']);
    const added = `

        my_layer_2 {
            display-name = "My Layer \\"2\\"";
            bindings = <
            &trans   &trans
            &trans     &trans
            >;
        };`;
    expect(after.source.replace(added, '')).toBe(SOURCE);
  });
  test('copies bindings and picks a free node name', () => {
    const after = ok(addLayer(parser, document, 'base', 0));
    expect(after.layers.at(-1)!.name).toBe('base_2');
    expect(texts(after, 4)).toEqual(texts(document, 0));
  });
  test('refuses bad names', () => {
    expect(error(addLayer(parser, document, '  '))).toBe('Enter a layer name');
  });
});

describe('rename', () => {
  test('replaces an existing display-name', () => {
    expect(ok(renameLayer(parser, document, 1, 'Move')).source).toBe(SOURCE.replace('"Nav"', '"Move"'));
  });
  test('adds a display-name, leaving the node name alone', () => {
    const after = ok(renameLayer(parser, document, 0, 'Default'));
    expect(after.layers[0]).toMatchObject({ name: 'base', displayName: 'Default' });
    expect(after.source.replace('display-name = "Default";\n            ', '')).toBe(SOURCE);
  });
});

describe('move', () => {
  test('moves the layer with its comments and updates every reference', () => {
    const after = ok(moveLayer(parser, document, behaviors, 2, 1));
    expect(after.layers.map((l) => l.name)).toEqual(['base', 'sym', 'nav', 'adj']);
    expect(after.source).toContain('#define NAV 2\n#define SYM 1 // symbols');
    expect(after.source).toContain('layers = <0 1>');
    expect(after.source).toContain('if-layers = <0 1>; then-layer = <3>');
    expect(texts(after, 0)).toEqual(['&kp A', '&mo NAV', '&lt SYM X', '&lh 1 B']);
    expect(after.source).toMatch(/\/\/ Arrows\n +nav \{/);
    expect(after.source).toMatch(/\}; \/\/ end of sym\n/);
  });
  test('moving back restores the file', () => {
    const there = ok(moveLayer(parser, document, behaviors, 0, 3));
    expect(ok(moveLayer(parser, there, behaviorsOf(there), 3, 0)).source).toBe(SOURCE);
  });
  test('refuses if a number is used for something else as well', () => {
    const mixed = parser.parse(SOURCE.replace('&kp N2', '&unknown NAV'));
    expect(error(moveLayer(parser, mixed, behaviorsOf(mixed), 2, 1))).toContain('NAV is used for a layer, but also');
  });
  test('refuses if a macro body refers to layers', () => {
    const macro = parser.parse(SOURCE.replace('#define BASE 0', '#define BASE 0\n#define GO(x) &lt 1 x'));
    expect(error(moveLayer(parser, macro, behaviorsOf(macro), 2, 1))).toContain('inside a #define');
  });
});

describe('delete', () => {
  test('replaces keys that lead to the layer and renumbers the others', () => {
    const plan = planLayerDeletion(document, behaviors, 1);
    expect(plan).toEqual({ blocked: null, cautions: [], uses: [{ layer: 0, binding: 1, replacement: '&none' }] });
    const after = ok(deleteLayer(parser, document, behaviors, 1));
    expect(after.layers.map((l) => l.name)).toEqual(['base', 'sym', 'adj']);
    expect(after.source).not.toMatch(/NAV|Arrows/);
    expect(after.source).toContain('#define SYM 1 // symbols');
    expect(texts(after, 0)).toEqual(['&kp A', '&none', '&lt SYM X', '&lh 1 B']);
    expect(texts(after, 1)[3]).toBe('&tog 2');
    expect(after.source).toContain('if-layers = <0 1>; then-layer = <2>');
  });
  test('refuses while a combo or conditional layer uses it', () => {
    expect(planLayerDeletion(document, behaviors, 2).blocked).toContain('still uses this layer');
    expect(error(deleteLayer(parser, document, behaviors, 3))).toContain('still uses this layer');
  });
  test('keeps the tap key of a layer-tap', () => {
    const simple = parser.parse(SOURCE.replace(/ {4}combos \{[^]*?\n {4}\};\n/, '').replace(/ {4}conditional_layers \{[^]*?\n {4}\};\n/, ''));
    const after = ok(deleteLayer(parser, simple, behaviorsOf(simple), 2));
    expect(texts(after, 0)).toEqual(['&kp A', '&mo NAV', '&kp X', '&none']);
  });
});

test('keepColumns adjusts only the spaces after the binding', () => {
  const edit = (text: string): string => ok(replaceBinding(parser, document, { layer: 0, binding: 0 }, text, { keepColumns: true })).source;
  expect(edit('&none')).toBe(SOURCE.replace('&kp A    &mo', '&none    &mo'));
  expect(edit('&kp SPACE')).toBe(SOURCE.replace('&kp A    &mo', '&kp SPACE &mo'));
  expect(edit('&bootloader')).toBe(SOURCE.replace('&kp A    &mo', '&bootloader &mo'));
});

const fixtures = fileURLToPath(new URL('./fixtures/zmk/', import.meta.url));
describe('ZMK keymaps', () => {
  const counts = { add: 0, move: 0, delete: 0, files: 0 };
  test.each(readdirSync(fixtures).filter((f) => f.endsWith('.keymap')))('%s', (file) => {
    const source = decodeKeymap(readFileSync(fixtures + file));
    const before = parser.parse(source);
    const local = behaviorsOf(before);
    counts.files++;
    // What each layer reference points at, by layer name.
    const targets = (doc: KeymapDocument): string[] =>
      findLayerReferences(doc, behaviorsOf(doc))
        .references.map((r) => doc.layers[r.value]?.name ?? String(r.value))
        .toSorted();

    const added = addLayer(parser, before, 'Extra');
    if (added.ok) {
      counts.add++;
      expect(added.edits).toHaveLength(1);
      const [edit] = added.edits;
      expect(added.document.source).toBe(source.slice(0, edit!.start) + edit!.newText + source.slice(edit!.start));
    }
    const last = before.layers.length - 1;
    const moved = last > 0 ? moveLayer(parser, before, local, 0, last) : null;
    if (moved?.ok) {
      counts.move++;
      expect(targets(moved.document)).toEqual(targets(before));
      expect(ok(moveLayer(parser, moved.document, behaviorsOf(moved.document), last, 0)).source).toBe(source);
    }
    for (const position of before.layers.keys()) {
      const deleted = deleteLayer(parser, before, local, position);
      if (!deleted.ok) continue;
      counts.delete++;
      expect(targets(deleted.document)).not.toContain(before.layers[position]!.name);
      expect(deleted.document.layers.map((l) => l.name)).toEqual(
        before.layers.filter((_, i) => i !== position).map((l) => l.name),
      );
    }
  });
  test('the operations work on most of them', () => {
    console.log(counts);
    expect(counts.add).toBeGreaterThan(75);
    expect(counts.move).toBeGreaterThan(50);
  });
});
