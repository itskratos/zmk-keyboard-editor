import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { summarizeSupport } from '../src/core';
import { codes, layerSource, parserPromise, reasons, texts } from './helpers';

const parser = await parserPromise;
const parse = (source: string) => parser.parse(source);
const keymap = (body: string): string => `/ { keymap { compatible = "zmk,keymap"; ${body} }; };\n`;
const names = (source: string) => parse(source).layers.map(({ name, index }) => [name, index]);

describe('bindings', () => {
  test('kitchen sink', () => {
    const source = readFileSync(new URL('./fixtures/own/kitchen-sink.keymap', import.meta.url), 'utf8');
    const document = parse(source);
    expect(summarizeSupport(document)).toMatchObject({ level: 'full', totalLayers: 3 });
    const [base, nav, extra] = document.layers;
    expect(base).toMatchObject({ name: 'base', labels: ['base_layer'], displayName: 'Base (renamed)', index: 0 });
    expect(base!.definitions).toHaveLength(2);
    expect(base!.bindings!.groups).toHaveLength(3);
    expect(texts(document)).toEqual([
      '&kp TAB', '&hm LSHFT A', '&hm LCTRL S', '&kp LC(LS(T))', '&kp MEH(X)',
      '&glow NAV RGB_COLOR_HSB_VAL(80,70,50)', 'UNDO', 'ON_NAV SPACE',
      '&rgb_ug RGB_COLOR_HSB(1,2,3)', '&kp (LSHFT)', '&trans', '&none',
    ]);
    expect(base!.sensorBindings!.items.map((b) => b.text)).toEqual([
      '&hue_knob RGB_HUI RGB_HUD', '&inc_dec_kp C_VOL_UP C_VOL_DN',
    ]);
    expect(nav).toMatchObject({ index: 1 });
    expect(nav!.bindings!.items[0]).toMatchObject({ text: '&lt BASE /* back */ ESC' });
    expect(extra).toMatchObject({ name: 'extra', index: 2 });
  });

  test('nested parameters have a structure and ranges', () => {
    const source = layerSource('&kp LC( LS(A) ) &rgb_ug RGB_COLOR_HSB(1,(2 + 3),4)');
    const [first, second] = parse(source).layers[0]!.bindings!.items;
    expect(first!.params).toMatchObject([
      { kind: 'call', callee: 'LC', args: [{ kind: 'call', callee: 'LS', args: [{ kind: 'identifier', text: 'A' }] }] },
    ]);
    const { range } = first!.params[0]!.args[0]!.args[0]!;
    expect(source.slice(range.start, range.end)).toBe('A');
    expect(second!.params[0]!.args).toMatchObject([
      { kind: 'integer', text: '1' }, { kind: 'expression', text: '(2 + 3)' }, { kind: 'integer', text: '4' },
    ]);
  });

  test('offsets are UTF-16 indices, with emoji before, between and inside', () => {
    const source = layerSource('/* 👩‍👩‍👧 */ &kp A /* 😀é漢 */ &kp /* 🎹 */ B // 😀\n &trans', '// 😀😀 𝒳\n');
    const items = parse(source).layers[0]!.bindings!.items;
    expect(items.map(({ range }) => source.slice(range.start, range.end))).toEqual([
      '&kp A', '&kp /* 🎹 */ B', '&trans',
    ]);
    expect(items[1]!.params[0]!.text).toBe('B');
  });

  test('comments may contain anything', () => {
    const document = parse(
      layerSource('&kp A // &kp B > }; #ifdef "\n /* &kp C\n#define X }\n */ &kp D', '#define Q 1 /* a\n b */\n'),
    );
    expect(texts(document)).toEqual(['&kp A', '&kp D']);
    expect(document.layers[0]!.editable).toBe(true);
    expect(document.defines).toMatchObject([{ name: 'Q', value: '1' }]);
  });

  test('comment openers inside strings are not comments', () => {
    const document = parse(keymap('base { display-name = "a // b /* \\" }"; bindings = <&kp A>; };'));
    expect(document.layers[0]).toMatchObject({ displayName: 'a // b /* " }', editable: true });
  });

  test('a comment ending in a backslash swallows the next line, as in the compiler', () => {
    const document = parse(layerSource('\n// art \\\n&kp A &kp B\n&kp C\n'));
    expect(texts(document)).toEqual(['&kp C']);
    expect(codes(document)).toContain('comment-continuation');
  });

  test('too few parameters are reported, too many make the layer read-only', () => {
    const few = parse(layerSource('&lt 1 &kp A'));
    expect(few.layers[0]!.editable).toBe(true);
    expect(codes(few)).toEqual(['missing-parameters']);
    // UNKNOWN might be a binding defined in some header.
    const many = parse(layerSource('&kp A UNKNOWN &kp B'));
    expect(reasons(many)).toEqual(['cell-count-mismatch']);
    expect(many.layers[0]!.bindings).toMatchObject({ certain: false, items: [] });
    expect(reasons(parse(layerSource('&trans ROW(X) &kp B')))).toEqual(['cell-count-mismatch']);
  });

  test('cells that belong to no binding', () => {
    expect(reasons(parse(layerSource('XXX &kp A')))).toEqual(['stray-cell']);
    expect(reasons(parse(layerSource('&lt 1>, <A')))).toEqual(['stray-cell']);
  });

  test('unknown behavior followed by an unknown macro call', () => {
    expect(reasons(parse(layerSource('&mystery FOO(1)')))).toEqual(['unknown-macro-call']);
    expect(parse(layerSource('&mystery LC(A) B')).layers[0]!.editable).toBe(true);
  });

  test('sensor bindings are checked too', () => {
    const source = layerSource('&kp A', '', 'sensor-bindings = <&inc_dec_kp A B C>;\n');
    expect(reasons(parse(source))).toEqual(['cell-count-mismatch']);
  });

  test('non-list values', () => {
    expect(reasons(parse(keymap('base { bindings = &kp; };')))).toEqual(['unsupported-value']);
    expect(reasons(parse(keymap('base { bindings; };')))).toEqual(['unsupported-value']);
    expect(parse(keymap('base { bindings = <>; };')).layers[0]).toMatchObject({ editable: true });
  });
});

describe('defines', () => {
  test('keep the token and expose the value', () => {
    const source = layerSource('&mo NAV &kp MOD', '#define NAV 2 // comment\n#define MOD \\\n  LG(C)\n');
    const items = parse(source).layers[0]!.bindings!.items;
    expect(items.map((b) => b.params[0])).toMatchObject([
      { text: 'NAV', definedAs: '2' }, { text: 'MOD', definedAs: 'LG(C)' },
    ]);
  });

  test('only definitions before the use count', () => {
    const late = parse(layerSource('&kp A &mo X') + '#define X &kp B &kp C\n');
    expect(texts(late)).toEqual(['&kp A', '&mo X']);
    const changed = parse(layerSource('&mo X', '#define X 1\n#undef X\n#define X 2\n'));
    expect(changed.layers[0]!.bindings!.items[0]!.params[0]!.definedAs).toBe('2');
  });

  test('single-binding aliases, also nested and with parameters', () => {
    const document = parse(
      layerSource('___ THUMB SPACE NOPE &KP A', '#define ___ &trans\n#define THUMB &lt 1\n#define NOPE XX\n#define XX &none\n#define KP kp\n'),
    );
    expect(texts(document)).toEqual(['___', 'THUMB SPACE', 'NOPE', '&KP A']);
    expect(document.layers[0]!.bindings!.items.map((b) => b.behavior)).toEqual(['trans', 'lt', 'none', 'kp']);
    expect(document.layers[0]!.bindings!.items[1]!.alias).toEqual({ name: 'THUMB', definedAs: '&lt 1' });
  });

  test.each([
    ['several bindings', '#define ROW &kp A &kp B\n', '&kp X ROW'],
    ['parameter plus binding', '#define ROW A &kp B\n', '&kp ROW'],
    ['function-like, producing bindings', '#define HM(m, k) &mt m k\n', 'HM(LSHFT, A) &kp B'],
    ['nested function-like', '#define H(k) G(k)\n#define G(k) &kp k\n', 'H(A)'],
    ['nothing', '#define EMPTY\n', '&kp A EMPTY'],
    ['punctuation', '#define ODD A> , <&kp B\n', '&kp ODD'],
    ['a label', '#define kp mt LSHFT\n', '&kp A'],
    ['conditionally different', '#ifdef X\n#define K &kp A\n#else\n#define K B\n#endif\n', '&kp C K'],
    ['conditionally defined alias', '#ifdef X\n#define K &kp A\n#endif\n', '&kp C K'],
  ])('structural macro: %s', (_name, before, bindings) => {
    const document = parse(layerSource(bindings, before));
    expect(document.layers[0]!.editable).toBe(false);
    expect(reasons(document)).toContain('structural-macro');
    expect(document.layers[0]!.bindings!.items).toEqual([]);
  });

  test('function-like macros that produce a value are parameters', () => {
    const document = parse(layerSource('&kp HYPER(A) &kp B', '#define HYPER(k) LC(LS(LA(LG(k))))\n'));
    expect(texts(document)).toEqual(['&kp HYPER(A)', '&kp B']);
    expect(document.layers[0]!.editable).toBe(true);
  });

  test('conditional definitions of the same shape are fine', () => {
    const before = '#ifdef MAC\n#define MOD LGUI\n#else\n#define MOD LCTRL\n#endif\n';
    const document = parse(layerSource('&kp MOD &trans', before));
    expect(document.layers[0]).toMatchObject({ editable: true, index: 0 });
    expect(document.layers[0]!.bindings!.items[0]!.params[0]!.definedAs).toBeUndefined();
    expect(document.defines.map((d) => d.conditional)).toEqual([true]);
  });

  test('a binding passed to a macro', () => {
    const document = parse(layerSource('WRAP(&kp A) &kp B', '#define WRAP(x) x\n'));
    expect(document.layers[0]!.editable).toBe(false);
  });
});

describe('conditionals', () => {
  test('resolvable branches', () => {
    const body = (condition: string) =>
      `#define ANSI\n#define SIZE 2\n${layerSource(`&kp A\n${condition}\n&kp B\n#else\n&kp C &kp D\n#endif\n`)}`;
    for (const condition of ['#ifdef ANSI', '#if defined(ANSI) && SIZE == 2', '#if 1', '# if !(SIZE < 2)', '#if defined ANSI || FOO']) {
      const document = parse(body(condition));
      expect(texts(document), condition).toEqual(['&kp A', '&kp B']);
      expect(document.layers[0]!.editable, condition).toBe(true);
      expect(codes(document)).toEqual(['inactive-code']);
    }
    for (const condition of ['#ifndef ANSI', '#if 0', '#if SIZE > 2']) {
      expect(texts(parse(body(condition))), condition).toEqual(['&kp A', '&kp C', '&kp D']);
    }
    for (const condition of ['#ifdef ISO', '#if FOO', '#ifndef ISO', '#if FOO(1)', '#if SIZE + 1', '#if']) {
      const document = parse(body(condition));
      expect(reasons(document), condition).toContain('conditional-code');
    }
  });

  test('#undef makes a name known to be undefined', () => {
    const document = parse(`#undef X\n#ifdef X\nnonsense }\n#endif\n${layerSource('&kp A')}`);
    expect(document.layers[0]).toMatchObject({ editable: true, index: 0 });
  });

  test('inside bindings, only that layer is affected', () => {
    const document = parse(
      keymap('one { bindings = <&kp A>; }; two { bindings = <&kp A\n#ifdef X\n&kp B\n#endif\n>; }; three { bindings = <&kp A>; };'),
    );
    expect(document.layers.map((l) => [l.name, l.index, l.editable])).toEqual([
      ['one', 0, true], ['two', 1, false], ['three', 2, true],
    ]);
  });

  test('around a layer, later layer numbers are unknown', () => {
    const document = parse(
      keymap('one { bindings = <&kp A>; };\n#ifdef X\ntwo { bindings = <&kp A>; };\n#endif\nthree { bindings = <&kp A>; };'),
    );
    expect(document.layers.map((l) => [l.name, l.index, l.editable])).toEqual([
      ['one', 0, true], ['two', null, false], ['three', null, false],
    ]);
    expect(reasons(document, 2)).toEqual(['uncertain-layer-index']);
  });

  test('elsewhere, layers are unaffected unless the block may touch them', () => {
    const base = layerSource('&kp A');
    const harmless = '#ifdef X\n&lt { tapping-term-ms = <200>; };\n#endif\n';
    expect(parse(harmless + base).layers[0]!.editable).toBe(true);
    const override = '#ifdef X\n#else\n/ { keymap { base { bindings = <&kp B>; }; }; };\n#endif\n';
    expect(reasons(parse(base + override))).toEqual(['conditional-code']);
    expect(reasons(parse(override + base))).toContain('uncertain-layer-index');
  });

  test.each(['#endif\n', '#else\n', '#ifdef A\n'])('unbalanced %j', (directive) => {
    const document = parse(layerSource('&kp A') + directive);
    expect(document.layers[0]!.editable).toBe(false);
    expect(codes(document)).toContain('unbalanced-conditional');
  });

  test('a directive in the middle of a binding', () => {
    expect(reasons(parse(layerSource('&kp\n#define X 1\nA')))).toEqual(['preserved-text-in-binding']);
    expect(parse(layerSource('&kp A\n#define X 1\n&mo X')).layers[0]!.editable).toBe(true);
  });
});

describe('layers', () => {
  test('several roots, reopened keymap, references and paths', () => {
    const source =
      keymap('a: one { bindings = <&kp A>; }; two { bindings = <&kp B>; };').replace('keymap', 'km: keymap') +
      '&km { three { bindings = <&kp C>; }; };\n' +
      '&a { bindings = <&kp D>; };\n' +
      '&{/keymap/two} { display-name = "Two"; };\n' +
      '/ { keymap { one { sensor-bindings = <&inc_dec_kp A B>; }; }; };\n';
    const document = parse(source);
    expect(names(source)).toEqual([['one', 0], ['two', 1], ['three', 2]]);
    expect(texts(document)).toEqual(['&kp D']);
    expect(document.layers[0]!.sensorBindings!.items).toHaveLength(1);
    expect(document.layers[1]!.displayName).toBe('Two');
    expect(document.layers.every((layer) => layer.editable)).toBe(true);
  });

  test('deleted nodes and properties', () => {
    const source = `${keymap('one { bindings = <&kp A>; }; b: two { bindings = <&kp B>; }; three { }; /delete-node/ one;')}/delete-node/ &b;\n`;
    expect(names(source)).toEqual([['three', 0]]);
    const property = keymap('one { bindings = <&kp A>; /delete-property/ bindings; };');
    expect(parse(property).layers[0]!.bindings).toBeNull();
  });

  test('macros that generate layers', () => {
    const layer = 'one { bindings = <&kp A>; };';
    const inside = parse(keymap(`${layer} LAYER(two, &kp B) three { bindings = <&kp A>; };`));
    expect(inside.layers.map((l) => [l.index, l.editable])).toEqual([[0, true], [null, false]]);
    const before = parse(`ZMK_LAYER(zero, &kp B)\n${keymap(layer)}`);
    expect(reasons(before)).toEqual(['uncertain-layer-index']);
    const local = '#define L(n) / { keymap { n { bindings = <&kp A>; }; }; };\nL(x)\n';
    expect(reasons(parse(local + keymap(layer)))).toEqual(['uncertain-layer-index']);
    const bare = '#define ALL / { keymap { n { bindings = <&kp A>; }; }; };\nALL\n';
    expect(reasons(parse(bare + keymap(layer)))).toEqual(['uncertain-layer-index']);
    expect(parse(keymap(layer) + local).layers[0]).toMatchObject({ index: 0, editable: true });
  });

  test('macros that cannot affect layers', () => {
    const macro = '#define COMBO(n, b, k) / { combos { n { bindings = <b>; key-positions = <k>; }; }; };\nCOMBO(esc, &kp ESC, 0 1)\n';
    const document = parse(macro + layerSource('&kp A'));
    expect(document.layers[0]).toMatchObject({ index: 0, editable: true });
    expect(codes(document)).toEqual(['macro-invocation']);
    const nested = parse(`/ { combos { ANYTHING(1, &kp A) }; };\n${layerSource('&kp A')}`);
    expect(nested.layers[0]!.editable).toBe(true);
  });

  test('macros and conditionals that may override or delete an earlier layer', () => {
    const base = keymap('x: a { bindings = <&kp A>; }; b { bindings = <&kp A>; };');
    const states = (suffix: string) => parse(base + suffix).layers.map((l) => [l.name, l.index, l.editable]);
    const onlyFirstLocked = [['a', 0, false], ['b', 1, true]];
    expect(states('#define OV(n) / { keymap { n { bindings = <&kp Z>; }; }; };\nOV(a)\n')).toEqual(onlyFirstLocked);
    expect(states('#define FIX &x { bindings = <&kp Z>; };\nFIX\n')).toEqual(onlyFirstLocked);
    expect(states('MYSTERY(x)\n')).toEqual(onlyFirstLocked);
    const allUnknown = [['a', null, false], ['b', null, false]];
    expect(states('#ifdef Q\n/delete-node/ &x;\n#endif\n')).toEqual(allUnknown);
    expect(states('#ifdef Q\n#else\n/delete-node/ &x;\n#endif\n')).toEqual(allUnknown);
    expect(states('#ifdef Q\n/delete-node/ &battery;\n#endif\n').every(([, , editable]) => editable)).toBe(true);
  });

  test('macro inside a layer', () => {
    const document = parse(keymap('one { BINDINGS(1) }; two { bindings = <&kp A>; };'));
    expect(document.layers.map((l) => l.editable)).toEqual([false, true]);
    expect(reasons(document)).toEqual(['macro-invocation']);
  });

  test('includes', () => {
    const base = layerSource('&kp A');
    expect(codes(parse(`#include "combos.dtsi"\n${base}`))).toEqual(['uninspected-include']);
    expect(reasons(parse(`#include "other.keymap"\n${base}`))).toEqual(['uncertain-layer-index']);
    const inKeymap = parse(keymap('\n#include "layers.dtsi"\n one { bindings = <&kp A>; };'));
    expect(reasons(inKeymap)).toEqual(['uncertain-layer-index']);
    expect(summarizeSupport(parse('#include "other.keymap"\n')).level).toBe('unsupported');
  });

  test('disabled and reserved layers', () => {
    const document = parse(
      keymap('a { status = "okay"; bindings = <&kp A>; }; b { status = "reserved"; }; c { bindings = <&kp A>; };'),
    );
    expect(document.layers.map((l) => [l.index, l.editable])).toEqual([[0, true], [null, false], [null, false]]);
  });

  test('two keymap nodes', () => {
    const source = '/ { a { compatible = "zmk,keymap"; x { }; }; b { compatible = "zmk,keymap"; y { }; }; };';
    expect(reasons(parse(source))).toEqual(['multiple-keymaps']);
  });

  test('the keymap node may have any name', () => {
    expect(names('/ { my_map { compatible = "zmk,keymap"; x { }; }; };')).toEqual([['x', 0]]);
    expect(codes(parse('/ { keymap { x { bindings = <&kp A>; }; }; };'))).toEqual(['unverified-keymap']);
  });
});

describe('malformed input', () => {
  test.each([
    ['empty', ''],
    ['whitespace', ' \n\t'],
    ['prose', 'hello, world 😀'],
    ['binary junk', '\0\uFFFF\uD800"\\'],
    ['open comment', `${layerSource('&kp A')}/* oops`],
    ['open string', '/ { keymap { a { display-name = "x; }; }; };'],
    ['missing closing brace', '/ { keymap { compatible = "zmk,keymap"; a { bindings = <&kp A>; };'],
    ['extra closing brace', `${layerSource('&kp A')}};`],
    ['missing layer end', keymap('a { bindings = <&kp A>; b { bindings = <&kp B>; };')],
    ['unclosed macro call', `FOO(1, 2\n${layerSource('&kp A')}`],
  ])('%s: diagnostics and nothing editable', (_name, source) => {
    const document = parse(source);
    expect(document.diagnostics.some((d) => d.severity === 'error')).toBe(true);
    expect(document.layers.filter((layer) => layer.editable)).toEqual([]);
  });

  test('an error in one layer does not lock the others', () => {
    const document = parse(keymap('a { bindings = <&kp A; }; b { bindings = <&kp B>; };'));
    expect(document.layers.map((l) => [l.name, l.editable])).toEqual([['a', false], ['b', true]]);
    expect(codes(document)).toContain('syntax-error');
  });

  test('an error next to the layers locks everything', () => {
    const document = parse(keymap('a { bindings = <&kp A>; }; ??? b { bindings = <&kp B>; };'));
    expect(document.layers.some((l) => l.editable)).toBe(false);
  });

  test('positions are 1-based', () => {
    const document = parse('\n  FOO(1)\n');
    expect(document.diagnostics.find((d) => d.code === 'macro-invocation')!.position).toEqual({ line: 2, column: 3 });
  });

  test('randomly damaged files never throw, and ranges stay consistent', () => {
    const source = readFileSync(new URL('./fixtures/own/kitchen-sink.keymap', import.meta.url), 'utf8');
    let seed = 42;
    const random = (limit: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * limit);
    };
    const junk = ['', '{', '}', '<', '>', '"', '/*', '*/', '//', '#if X\n', '\n#endif\n', '&', ';', '(', ')', '\\\n'];
    for (let i = 0; i < 2000; i++) {
      const at = random(source.length);
      const damaged = source.slice(0, at) + junk[random(junk.length)] + source.slice(at + random(30));
      for (const layer of parse(damaged).layers) {
        for (const { range, text } of layer.bindings?.items ?? []) {
          expect(damaged.slice(range.start, range.end)).toBe(text);
        }
      }
    }
  });
});
