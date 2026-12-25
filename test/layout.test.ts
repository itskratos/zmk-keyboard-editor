import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { layoutFromText, parseLayoutFile, parsePhysicalLayouts, resolveBehaviors } from '../src/core';
import data from '../src/data/zmk-data.json';
import { parserPromise } from './helpers';

const parser = await parserPromise;
const fixture = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test('reads physical layouts, including negative values', () => {
  const [layout] = parsePhysicalLayouts(`/ { l0: layout_0 { compatible = "zmk,physical-layout"; display-name = "Two";
    keys // w h x y rot rx ry
      = <&key_physical_attrs 100 150 50 0 0 0 0>
      , <&key_physical_attrs 100 100 752 283 (-2400) 852 433>; }; };`);
  expect(layout).toEqual({
    id: 'l0',
    name: 'Two',
    keys: [
      { x: 0.5, y: 0, w: 1, h: 1.5, r: 0, rx: 0.5, ry: 0 },
      { x: 7.52, y: 2.83, w: 1, h: 1, r: -24, rx: 8.52, ry: 4.33 },
    ],
  });
});
test('rejects a physical layout with a key it cannot read, rather than shifting the rest', () => {
  expect(() =>
    parseLayoutFile(`/ { a { compatible = "zmk,physical-layout"; keys = <&key_physical_attrs 100 100 0 0 0 0 0>, <&key_physical_attrs W 100 0 0 0 0 0>; }; };`),
  ).toThrow('No physical layout');
});
test('reads matrix transforms and info.json', () => {
  expect(
    parseLayoutFile('/ { t: t { compatible = "zmk,matrix-transform"; map = <RC(0,0) RC(0,1) RC(1,1)>; }; };')[0]!.keys.map(
      ({ x, y }) => [x, y],
    ),
  ).toEqual([[0, 0], [1, 0], [1, 1]]);
  expect(parseLayoutFile('{"layouts":{"L":{"layout":[{"x":0,"y":0},{"x":1,"y":0,"u":2,"r":15,"rx":1,"ry":2}]}}}')[0]).toMatchObject({
    id: 'L',
    keys: [{ w: 1 }, { w: 2, r: 15, rx: 1, ry: 2 }],
  });
  expect(() => parseLayoutFile('{"layouts":{"L":{"layout":[{"y":0}]}}}')).toThrow('Key 0');
  expect(() => parseLayoutFile('{oops')).toThrow('not valid JSON');
});
test('arranges keys like the text when nothing else is known', () => {
  const at = (line: number, columns: number[]) => columns.map((column) => ({ line, column }));
  const { keys } = layoutFromText([...at(1, [1, 11, 21, 31]), ...at(2, [11, 21])]);
  expect(keys.map(({ x, y }) => [x, y])).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [1, 1], [2, 1]]);
});

describe('generated ZMK data', () => {
  test.each(data.keyboards.map((k) => [k.id, k] as const))('%s has a default layout matching its keymap', (id, keyboard) => {
    const file = fixture(`zmk/${id}.keymap`);
    expect(existsSync(file)).toBe(true);
    const count = parser.parse(readFileSync(file, 'utf8')).layers.find((l) => l.bindings?.certain)?.bindings?.items.length;
    const layouts: Record<string, { keys: number[][] }> = data.layouts;
    expect(layouts[keyboard.layouts[0]!]!.keys).toHaveLength(count!);
  });
  test('names are unique', () => {
    const names = data.keycodes.flatMap((k) => [...k.names, ...k.deprecated]);
    expect(new Set(names).size).toBe(names.length);
    expect(data.keycodes.find((k) => k.names.includes('N1'))?.deprecated).toEqual(['NUM_1']);
  });
});

test('resolves parameter types of custom behaviors', () => {
  const kinds = (file: string) =>
    Object.fromEntries(
      [...resolveBehaviors(parser.parse(readFileSync(file, 'utf8')), data.behaviors).values()]
        .filter((b) => b.custom)
        .map((b) => [b.label, b.params.join(' ')]),
    );
  expect(kinds(fixture('own/kitchen-sink.keymap'))).toMatchSnapshot();
});

test('keycode names defined over several lines are included', () => {
  expect(data.keycodes.find((k) => k.names.includes('LPAR'))).toMatchObject({
    names: ['LEFT_PARENTHESIS', 'LPAR'],
    deprecated: ['LPRN'],
  });
});
