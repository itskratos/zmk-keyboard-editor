import { describe, expect, test } from 'vitest';
import {
  applyEdits,
  decodeKeymap,
  type EditResult,
  encodeKeymap,
  replaceBinding,
  replaceBindingParam,
} from '../src/core';
import { layerSource, parserPromise, texts } from './helpers';

const parser = await parserPromise;
const parse = (source: string) => parser.parse(source);
const sourceOf = (result: EditResult): string => {
  if (!result.ok) throw new Error(result.error.message);
  return result.document.source;
};
const errorOf = (result: EditResult): string => (result.ok ? 'ok' : result.error.code);
const at = (binding: number, layer = 0) => ({ layer, binding });

describe('replaceBinding', () => {
  test('inserts exactly the given text', () => {
    const document = parse(layerSource('&kp A   &kp  B\t&trans'));
    const result = replaceBinding(parser, document, at(1), '&lt 1 LC(LS(X))');
    expect(sourceOf(result)).toBe(layerSource('&kp A   &lt 1 LC(LS(X))\t&trans'));
  });

  test('sensor bindings', () => {
    const build = (sensor: string) => layerSource('&kp A', '', `sensor-bindings = <&inc_dec_kp A B>, <${sensor}>;\n`);
    const target = { layer: 0, list: 'sensorBindings', binding: 1 } as const;
    const result = replaceBinding(parser, parse(build('&inc_dec_kp C D')), target, '&inc_dec_kp X Y');
    expect(sourceOf(result)).toBe(build('&inc_dec_kp X Y'));
  });

  test('aliases can be replaced and introduced', () => {
    const before = '#define ___ &trans\n';
    const result = replaceBinding(parser, parse(layerSource('___ &kp A', before)), at(0), '&kp B');
    expect(sourceOf(result)).toBe(layerSource('&kp B &kp A', before));
    if (!result.ok) return;
    expect(sourceOf(replaceBinding(parser, result.document, at(1), '___'))).toBe(layerSource('&kp B ___', before));
  });

  test('comments inside a binding survive', () => {
    const document = parse(layerSource('&lt 1 /* nav 😀 */ SPACE &kp B'));
    expect(sourceOf(replaceBinding(parser, document, at(0), '&kp X'))).toBe(
      layerSource('&kp X /* nav 😀 */  &kp B'),
    );
    const lines = parse(layerSource('&lt // layer\n 1 // key\n SPACE &kp B'));
    expect(sourceOf(replaceBinding(parser, lines, at(0), '&kp X'))).toBe(
      layerSource('&kp X // layer\n  // key\n  &kp B'),
    );
  });

  test.each([
    '',
    ' &kp X',
    'A',
    '&kp',
    '&kp A &kp B',
    '&kp A B',
    '&kp A // note',
    '&kp A /*',
    '&kp A */',
    '&kp A>, <&kp B',
    '&kp A>; bindings = <&kp A',
    '&kp LC(A',
    '&kp LC(A))',
    '&kp A\n#define kp mt\n',
    '&kp A\n#ifdef X\n#endif\n',
    '&kp "A"',
    '&kp é',
    '&trans XXX',
    'UNKNOWN',
  ])('rejects %j', (newText) => {
    const document = parse(layerSource('&kp Q &kp W &kp E'));
    const { source } = document;
    const result = replaceBinding(parser, document, at(1), newText);
    // `&kp` alone is one binding, if a useless one: it is accepted with a warning.
    expect(errorOf(result)).toBe(newText === '&kp' ? 'ok' : 'invalid-result');
    expect(document.source).toBe(source);
  });

  test('does not merge with a neighbouring token', () => {
    const document = parse(layerSource('&kp A&kp B', '#define ___ &trans\n'));
    expect(texts(document)).toEqual(['&kp A', '&kp B']);
    expect(errorOf(replaceBinding(parser, document, at(1), '___'))).toBe('invalid-result');
    expect(sourceOf(replaceBinding(parser, document, at(1), '&mo 1'))).toContain('<&kp A&mo 1>');
  });

  test('read-only layers and unknown targets', () => {
    const document = parse(layerSource('HRM(A) &kp B', '#define HRM(k) &mt LSHFT k\n'));
    expect(errorOf(replaceBinding(parser, document, at(0), '&kp X'))).toBe('read-only');
    const plain = parse(layerSource('&kp B'));
    for (const target of [at(1), at(-1), at(0, 1), { ...at(0), list: 'sensorBindings' as const }]) {
      expect(errorOf(replaceBinding(parser, plain, target, '&kp X'))).toBe('not-found');
    }
  });

  test.each([
    ['CRLF', (s: string) => s.replaceAll('\n', '\r\n')],
    ['tabs', (s: string) => s.replaceAll('  ', '\t')],
    ['no final newline', (s: string) => s.trimEnd()],
    ['byte order mark', (s: string) => `\uFEFF${s}`],
    ['mixed line endings and trailing space', (s: string) => s.replace('\n', '\r\n').replace(';\n', '; \t\n')],
    ['final line is a directive', (s: string) => `${s}#define LAST 1`],
  ])('preserves %s', (_name, transform) => {
    const build = (key: string) =>
      transform(layerSource(`\n  &kp A // 😀 \n  &kp ${key} /* é */\n  &kp C\n`, '#include <x.h> // y\n\n'));
    const bytes = encodeKeymap(build('B'));
    const document = parse(decodeKeymap(bytes));
    const result = replaceBinding(parser, document, at(1), '&kp XYZ');
    expect(Buffer.from(encodeKeymap(sourceOf(result)))).toEqual(Buffer.from(encodeKeymap(build('XYZ'))));
  });

  test('works in a file with an unrelated error, which stays as it is', () => {
    const broken = '/ { combos { esc { key-positions = 0 1; }; }; };\n';
    const result = replaceBinding(parser, parse(broken + layerSource('&kp A')), at(0), '&kp B');
    expect(sourceOf(result)).toBe(broken + layerSource('&kp B'));
  });

  test('invalid UTF-8 is refused instead of being damaged', () => {
    expect(() => decodeKeymap(new Uint8Array([0x2f, 0xff]))).toThrow(TypeError);
  });
});

describe('replaceBindingParam', () => {
  const document = parse(layerSource('&lt 1  SPACE &kp LC(LS(A)) &rgb_ug RGB_COLOR_HSB(1, 2,3)'));

  test.each([
    [0, 0, 'NAV', '&lt NAV  SPACE &kp LC(LS(A)) &rgb_ug RGB_COLOR_HSB(1, 2,3)'],
    [0, 1, 'LG(B)', '&lt 1  LG(B) &kp LC(LS(A)) &rgb_ug RGB_COLOR_HSB(1, 2,3)'],
    [1, [0, 0, 0], 'Z', '&lt 1  SPACE &kp LC(LS(Z)) &rgb_ug RGB_COLOR_HSB(1, 2,3)'],
    [2, [0, 1], '(4 + 5)', '&lt 1  SPACE &kp LC(LS(A)) &rgb_ug RGB_COLOR_HSB(1, (4 + 5),3)'],
  ])('binding %i, parameter %j', (binding, path, newText, expected) => {
    const result = replaceBindingParam(parser, document, at(binding), path, newText);
    expect(sourceOf(result)).toBe(layerSource(expected));
  });

  test.each([
    [0, 0, ''],
    [0, 0, '1 2'],
    [0, 0, '&kp'],
    [0, 0, '1 /* x */'],
    [2, [0, 0], '1, 2'],
    [1, [0, 0], 'A) LS(B'],
  ])('rejects binding %i, parameter %j, %j', (binding, path, newText) => {
    expect(errorOf(replaceBindingParam(parser, document, at(binding), path, newText))).toBe('invalid-result');
  });

  test('an unknown behavior does not hide an extra parameter', () => {
    const unknown = parse(layerSource('&mystery A B'));
    expect(errorOf(replaceBindingParam(parser, unknown, at(0), 0, 'X Y'))).toBe('invalid-result');
  });

  test('missing parameters and comments', () => {
    expect(errorOf(replaceBindingParam(parser, document, at(0), 2, 'X'))).toBe('not-found');
    expect(errorOf(replaceBindingParam(parser, document, at(0), [], 'X'))).toBe('not-found');
    const commented = parse(layerSource('&kp /* a */ LC(/* b */ A)'));
    expect(errorOf(replaceBindingParam(parser, commented, at(0), 0, 'X'))).toBe('comment-in-parameter');
    expect(sourceOf(replaceBindingParam(parser, commented, at(0), [0, 0], 'X'))).toBe(
      layerSource('&kp /* a */ LC(/* b */ X)'),
    );
  });
});

describe('applyEdits', () => {
  const source = layerSource('&kp A &kp B &kp C', '#define NAV 1\n// 😀\n');
  const document = parse(source);
  const rangeOf = (text: string) => ({ start: source.indexOf(text), end: source.indexOf(text) + text.length });

  test('applies several edits, in any order, against the original offsets', () => {
    const result = applyEdits(parser, document, [
      { ...rangeOf('&kp C'), newText: '&trans' },
      { ...rangeOf('&kp A'), newText: '&mo NAV' },
      { start: source.length, end: source.length, newText: '&sk { quick-release; };\n' },
    ]);
    expect(sourceOf(result)).toBe(
      `${source.replace('&kp A', '&mo NAV').replace('&kp C', '&trans')}&sk { quick-release; };\n`,
    );
    if (result.ok) expect(result.edits.map((edit) => edit.start)).toEqual(result.edits.map((e) => e.start).toSorted((a, b) => a - b));
  });

  test('can insert a layer', () => {
    const position = source.indexOf('    };\n  };') + '    };\n'.length;
    const newText = '    nav {\n      bindings = <&trans &trans &trans>;\n    };\n';
    const result = applyEdits(parser, document, [{ start: position, end: position, newText }]);
    expect(sourceOf(result)).toBe(source.slice(0, position) + newText + source.slice(position));
    if (result.ok) expect(result.document.layers.map((l) => l.index)).toEqual([0, 1]);
  });

  test('is atomic', () => {
    const result = applyEdits(parser, document, [
      { ...rangeOf('&kp A'), newText: '&kp X' },
      { ...rangeOf('&kp C'), newText: '&kp C>' },
    ]);
    expect(errorOf(result)).toBe('invalid-result');
    expect(document.source).toBe(source);
  });

  test('rejects overlapping and invalid ranges', () => {
    const { start, end } = rangeOf('&kp A');
    const attempt = (...edits: [number, number][]) =>
      errorOf(applyEdits(parser, document, edits.map(([from, to]) => ({ start: from, end: to, newText: 'x' }))));
    expect(attempt([start, end], [end - 1, end + 2])).toBe('overlapping-edits');
    expect(attempt([start, end], [start + 1, start + 1])).toBe('overlapping-edits');
    expect(attempt([start, start], [start, start])).toBe('overlapping-edits');
    expect(attempt([end, start])).toBe('invalid-range');
    expect(attempt([-1, 0])).toBe('invalid-range');
    expect(attempt([0, source.length + 1])).toBe('invalid-range');
    expect(attempt([Number.NaN, 1])).toBe('invalid-range');
    const emoji = source.indexOf('😀') + 1;
    expect(attempt([emoji, emoji])).toBe('invalid-range');
  });

  test('notices changes outside the edited range', () => {
    const { start } = rangeOf('&kp B');
    const insert = (position: number, newText: string) =>
      errorOf(applyEdits(parser, document, [{ start: position, end: position, newText }]));
    expect(insert(start, '/*')).toBe('invalid-result');
    expect(insert(start, '// ')).toBe('invalid-result');
    expect(insert(start - 1, 'B')).toBe('invalid-result');
    expect(insert(0, '#if 0\n')).toBe('invalid-result');
    expect(insert(0, '#define kp mt A\n')).toBe('invalid-result');
    expect(insert(start, '/* fine */ ')).toBe('ok');
  });

  test('refuses to touch read-only text, but allows edits next to it', () => {
    const text = `#ifdef X\n#define Y 1\n#endif\nFOO(1)\n${layerSource('&kp A')}`;
    const locked = parse(text);
    const edit = (start: number, end: number, newText: string) =>
      errorOf(applyEdits(parser, locked, [{ start, end, newText }]));
    expect(edit(text.indexOf('Y'), text.indexOf('Y') + 1, 'Z')).toBe('read-only');
    expect(edit(text.indexOf('1)'), text.indexOf('1)') + 1, '2')).toBe('read-only');
    expect(edit(text.indexOf('&kp'), text.indexOf('&kp') + 5, '&kp B')).toBe('read-only');
    expect(edit(0, 0, '// hi\n')).toBe('ok');
  });

  test('a caller can veto the result', () => {
    const edit = { ...rangeOf('&kp A'), newText: '&kp X' };
    expect(errorOf(applyEdits(parser, document, [edit], () => 'no'))).toBe('invalid-result');
  });
});
