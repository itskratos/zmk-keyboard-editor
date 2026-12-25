import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  addBehavior,
  addReconfiguration,
  appendSteps,
  changeBehavior,
  decodeKeymap,
  deleteEntry,
  type EditResult,
  formatMacro,
  formatMods,
  type KeymapDocument,
  MACRO_COMPATIBLES,
  moveStep,
  parseMacro,
  parseMods,
  readCustomBehaviors,
  readReconfigurations,
  removeStep,
  replaceStep,
  resolveBehaviors,
  sourcesOf,
} from '../src/core';
import { BUILTIN_BEHAVIORS } from '../src/data';
import { keyLabel, labelContext } from '../src/editor/labels';
import { textToKeys } from '../src/editor/text-to-keys';
import { parserPromise } from './helpers';

const parser = await parserPromise;
const BUILTINS = new Set(BUILTIN_BEHAVIORS.map(({ label }) => label));
const ok = (result: EditResult): KeymapDocument => {
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
};
const error = (result: EditResult): string => (result.ok ? 'accepted' : result.error.message);

const SOURCE = `#include <behaviors.dtsi>
#include <dt-bindings/zmk/keys.h>

&mt { quick-tap-ms = <150>; };

/ {
    macros {
        // Says hello
        hi: hello {
            compatible = "zmk,behavior-macro";
            #binding-cells = <0>;
            bindings = <&kp H &kp I>;
        };
        color: layer_color {
            compatible = "zmk,behavior-macro-two-param";
            #binding-cells = <2>;
            bindings
                = <&macro_param_2to2 &rgb_ug RGB_COLOR_HSB_CMD MACRO_PLACEHOLDER &macro_param_1to1>
                , <&macro_press>
                , <&mo MACRO_PLACEHOLDER>
                , <&macro_pause_for_release>
                , <&macro_release>
                , <&macro_param_1to1 &mo 0>
                ;
        };
    };

    behaviors {
        hm: homerow {
            compatible = "zmk,behavior-hold-tap";
            #binding-cells = <2>;
            tapping-term-ms = <200>; // tuned
            flavor = "balanced";
            bindings = <&kp>, <&kp>;
        };
        td: dance {
            compatible = "zmk,behavior-tap-dance";
            #binding-cells = <0>;
            bindings = <&kp A>, <&hm LSHIFT B>, <&hi>;
        };
    };

    keymap {
        compatible = "zmk,keymap";
        base { bindings = <&hm LCTRL A &td &hi &color 1 RGB_COLOR_HSB_VAL(1,2,3)>; };
        nav { bindings = <&trans &trans &trans &trans>; };
    };
};
`;
const document = parser.parse(SOURCE);
const find = (label: string, from = document) => readCustomBehaviors(from).find((b) => b.label === label)!;
const change = (label: string, changes: Partial<Parameters<typeof changeBehavior>[3]>): EditResult =>
  changeBehavior(parser, document, find(label).node, { label, settings: {}, ...changes }, BUILTINS);

describe('reading', () => {
  test('behaviors, macros and how often they are used', () => {
    expect(readCustomBehaviors(document)).toMatchObject([
      { label: 'hi', name: 'hello', uses: 2, readOnly: null, bindings: [{ text: '&kp H' }, { text: '&kp I' }] },
      { label: 'color', uses: 1, readOnly: null, settings: { '#binding-cells': '<2>' } },
      { label: 'hm', uses: 2, readOnly: null, settings: { flavor: '"balanced"', 'tapping-term-ms': '<200>' } },
      { label: 'td', uses: 1, readOnly: null },
    ]);
    expect(readReconfigurations(document, BUILTINS)).toMatchObject([
      { label: 'mt', settings: { 'quick-tap-ms': '<150>' }, readOnly: null },
    ]);
  });

  test('explains what cannot be edited', () => {
    const reason = (from: string, to: string, label = 'hm'): string | null => find(label, parser.parse(SOURCE.replace(from, to))).readOnly;
    expect(reason('/ {\n    macros', '&hm { retro-tap; };\n/ {\n    macros')).toMatch(/several places/);
    expect(reason('            flavor = "balanced";', '#ifdef X\n            flavor = "balanced";\n#endif')).not.toBeNull();
    expect(reason('<&kp>, <&kp>', '<&kp>')).toMatch(/number of bindings/);
    expect(reason('zmk,behavior-tap-dance', 'zmk,behavior-antecedent-morph', 'td')).toMatch(/type/);
    expect(reason('<&kp A>, <&hm', '<&kp>, <A>, <&hm', 'td')).toMatch(/written/);
  });
});

describe('changing', () => {
  test('nothing leaves the file alone', () => {
    for (const { label, bindings, settings } of readCustomBehaviors(document)) {
      expect(ok(change(label, { settings, bindings: bindings.map(({ text }) => text) })).source).toBe(SOURCE);
    }
  });

  test('settings, keeping comments', () => {
    const settings = { flavor: '"tap-preferred"', 'tapping-term-ms': '<180>', 'retro-tap': true, 'display-name': '"Home; row"' } as const;
    expect(ok(change('hm', { settings, bindings: ['&mo', '&kp'] })).source).toBe(
      SOURCE.replace('"balanced"', '"tap-preferred"')
        .replace('<200>; //', '<180>; //')
        .replace('<&kp>, <&kp>;', '<&mo>, <&kp>;\n            retro-tap;\n            display-name = "Home; row";'),
    );
  });

  test.each([
    [['&kp H', '&kp O'], '<&kp H &kp O>'],
    [['&kp H', '&kp E', '&kp I'], '<&kp H &kp E &kp I>'],
    [['&kp O', '&kp H', '&kp I'], '<&kp O &kp H &kp I>'],
    [['&kp I'], '<&kp I>'],
    [['&kp H'], '<&kp H>'],
  ])('bindings in one group to %j', (bindings, expected) => {
    expect(ok(change('hi', { bindings })).source).toBe(SOURCE.replace('<&kp H &kp I>', expected));
  });

  test.each([
    [['&kp A', '&hi'], '<&kp A>, <&hi>'],
    [['&hi'], '<&hi>'],
    [['&kp A', '&hm LSHIFT B', '&hi', '&kp C'], '<&kp A>, <&hm LSHIFT B>, <&hi>, <&kp C>'],
    [['&kp Z', '&kp A', '&hm LSHIFT B', '&hi'], '<&kp Z>, <&kp A>, <&hm LSHIFT B>, <&hi>'],
  ])('bindings in separate groups to %j', (bindings, expected) => {
    expect(ok(change('td', { bindings })).source).toBe(SOURCE.replace('<&kp A>, <&hm LSHIFT B>, <&hi>', expected));
  });

  test('a name everywhere it is used, but not longer names or comments', () => {
    const source = SOURCE.replace('// tuned', '// &hm tuned').replace('&trans', '&hm_x');
    const from = parser.parse(source);
    const renamed = ok(changeBehavior(parser, from, find('hm', from).node, { label: 'mods', settings: {} }, BUILTINS));
    expect(renamed.source).toBe(
      source.replace('hm: homerow', 'mods: homerow').replace('&hm LSHIFT', '&mods LSHIFT').replace('&hm LCTRL', '&mods LCTRL'),
    );
  });

  test('refuses names that are taken, invalid or used where they cannot be changed', () => {
    for (const label of ['mt', 'td', '1x', 'a b', '']) expect(error(change('hm', { label }))).toMatch(/not valid or already used/);
    const from = parser.parse(SOURCE.replace('/ {\n    macros', '#define HOME &hm LCTRL A\n/ {\n    macros'));
    expect(error(changeBehavior(parser, from, find('hm', from).node, { label: 'x', settings: {} }, BUILTINS))).toMatch(/cannot be renamed/);
  });

  test.each(['&kp A> , <&kp B', '&kp A>; evil = <1', '&kp A }; x {', 'A', '', '&kp A // x', '&kp "a"', '&kp (A'])(
    'rejects the binding %j',
    (text) => {
      expect(change('hi', { bindings: ['&kp H', text] }).ok).toBe(false);
      expect(addBehavior(parser, document, 'zmk,behavior-macro', { label: 'x', settings: {}, bindings: [text] }, BUILTINS).ok).toBe(false);
    },
  );

  test('refuses to delete a comment between bindings', () => {
    const from = parser.parse(SOURCE.replace('<&kp A>, <&hm', '<&kp A>, /* hold */ <&hm'));
    expect(error(changeBehavior(parser, from, find('td', from).node, { label: 'td', settings: {}, bindings: ['&kp A', '&hi'] }, BUILTINS))).toMatch(/comment/);
  });
});

describe('adding and deleting', () => {
  test('a behavior next to the others, and deleting it again', () => {
    const added = ok(
      addBehavior(
        parser,
        document,
        'zmk,behavior-mod-morph',
        { label: 'Bspc', settings: { mods: '<(MOD_LSFT|MOD_RSFT)>', 'keep-mods': null }, bindings: ['&kp BSPC', '&kp DEL'] },
        BUILTINS,
      ),
    );
    expect(added.source).toContain(`        Bspc: bspc {
            compatible = "zmk,behavior-mod-morph";
            #binding-cells = <0>;
            mods = <(MOD_LSFT|MOD_RSFT)>;
            bindings = <&kp BSPC>, <&kp DEL>;
        };`);
    expect(find('Bspc', added)).toMatchObject({ uses: 0, readOnly: null });
    expect(ok(deleteEntry(parser, added, find('Bspc', added).node)).source).toBe(SOURCE);
  });

  test('the first behavior, macro and settings of a file', () => {
    const plain = parser.parse('/ {\n    keymap {\n        compatible = "zmk,keymap";\n        base { bindings = <&kp A>; };\n    };\n};\n');
    let next = ok(addBehavior(parser, plain, 'zmk,behavior-sticky-key', { label: 'skq', settings: { 'release-after-ms': '<900>', 'quick-release': true }, bindings: ['&kp'] }, BUILTINS));
    next = ok(addBehavior(parser, next, 'zmk,behavior-macro-one-param', { label: 'shifted', settings: {}, bindings: ['&macro_press', '&kp LSHFT', '&macro_tap', '&macro_param_1to1', '&kp MACRO_PLACEHOLDER', '&macro_release', '&kp LSHFT'] }, BUILTINS));
    next = ok(addReconfiguration(parser, next, { label: 'sk', settings: { 'release-after-ms': '<2000>', lazy: true } }));
    expect(next.source).toBe(`&sk {
    release-after-ms = <2000>;
    lazy;
};

/ {
    behaviors {
        skq: skq {
            compatible = "zmk,behavior-sticky-key";
            #binding-cells = <1>;
            release-after-ms = <900>;
            quick-release;
            bindings = <&kp>;
        };
    };

    macros {
        shifted: shifted {
            compatible = "zmk,behavior-macro-one-param";
            #binding-cells = <1>;
            bindings = <&macro_press &kp LSHFT>, <&macro_tap &macro_param_1to1 &kp MACRO_PLACEHOLDER>, <&macro_release &kp LSHFT>;
        };
    };

    keymap {
        compatible = "zmk,keymap";
        base { bindings = <&kp A>; };
    };
};
`);
    expect(resolveBehaviors(next, BUILTIN_BEHAVIORS).get('shifted')?.params).toEqual(['keycode']);
    expect(error(addReconfiguration(parser, next, { label: 'sk', settings: { lazy: true } }))).toMatch(/already/);
  });

  test('every type can be added', () => {
    for (const compatible of MACRO_COMPATIBLES) {
      const added = ok(addBehavior(parser, document, compatible, { label: 'x', settings: {}, bindings: ['&kp A'] }, BUILTINS));
      expect(resolveBehaviors(added, BUILTIN_BEHAVIORS).get('x')?.params).toHaveLength(MACRO_COMPATIBLES.indexOf(compatible));
    }
    expect(error(addBehavior(parser, document, 'zmk,behavior-macro', { label: 'hm', settings: {}, bindings: ['&kp A'] }, BUILTINS))).toMatch(/used/);
    expect(error(addBehavior(parser, document, 'zmk,behavior-macro', { label: 'kp', settings: {}, bindings: ['&kp A'] }, BUILTINS))).toMatch(/already/);
    expect(error(addBehavior(parser, document, 'zmk,behavior-soft-off', { label: 'x', settings: {} }, BUILTINS))).toMatch(/cannot be added/);
  });
});

describe('turning off what ZMK sets', () => {
  const base = SOURCE.replace('&mt { quick-tap-ms = <150>; };', '&sk {\n    release-after-ms = <900>;\n    /delete-property/ ignore-modifiers; // no\n};');
  const from = parser.parse(base);
  const [sk] = readReconfigurations(from, BUILTINS);
  const edit = (settings: Parameters<typeof changeBehavior>[3]['settings']) =>
    ok(changeBehavior(parser, from, sk!.node, { label: 'sk', settings }, BUILTINS)).source;

  test('is read and can be changed', () => {
    expect(sk).toMatchObject({ readOnly: null, settings: { 'release-after-ms': '<900>', 'ignore-modifiers': false } });
    expect(edit({ 'ignore-modifiers': false })).toBe(base);
    expect(edit({ 'release-after-ms': '<1>', lazy: true })).toBe(base.replace('<900>;', '<1>;\n    lazy;'));
    expect(edit({ 'quick-release': false })).toBe(
      base.replace('ignore-modifiers;', 'ignore-modifiers;\n    /delete-property/ quick-release;'),
    );
    expect(edit({ 'ignore-modifiers': null })).not.toContain('delete-property');
    expect(edit({ 'release-after-ms': false })).toContain('&sk {\n    /delete-property/ ignore-modifiers;\n    /delete-property/ release-after-ms;');
  });

  test('a block without other settings keeps its shape', () => {
    const only = parser.parse(base.replace('    release-after-ms = <900>;\n', ''));
    const { node } = readReconfigurations(only, BUILTINS)[0]!;
    const changed = ok(changeBehavior(parser, only, node, { label: 'sk', settings: { 'ignore-modifiers': null, lazy: true } }, BUILTINS));
    expect(changed.source).toContain('&sk {\n    lazy;\n');
  });

  test('can be the only change', () => {
    const added = ok(addReconfiguration(parser, document, { label: 'sl', settings: { 'quick-release': false } }));
    expect(added.source).toContain('&sl {\n    /delete-property/ quick-release;\n};\n\n/ {');
  });
});

describe('macro steps', () => {
  const macro = parseMacro(find('color').bindings.map(({ text }) => text));
  const texts = macro.steps.map(({ text }) => text);
  const actions = (m: typeof macro) =>
    m.steps.flatMap((step, i) => (step.text.startsWith('&macro_') ? [] : [[step.text, ...sourcesOf(m, i)]]));

  test('parameters reach the next action, past other controls', () => {
    expect(formatMacro(macro)).toEqual(find('color').bindings.map(({ text }) => text));
    expect(actions(macro)).toEqual([
      ['&rgb_ug RGB_COLOR_HSB_CMD MACRO_PLACEHOLDER', null, 2],
      ['&mo MACRO_PLACEHOLDER', 1, null],
      ['&mo 0', 1, null],
    ]);
  });

  test('moving and removing steps keeps every parameter with its action', () => {
    for (let i = 0; i < texts.length; i++) {
      const removed = removeStep(macro, i);
      expect(actions(macro).map(String)).toEqual(expect.arrayContaining(actions(removed).map(String)));
      expect(removed.steps).toHaveLength(texts.length - 1);
      if (i > 0) expect(actions(moveStep(macro, i, -1)).map(String).toSorted()).toEqual(actions(macro).map(String).toSorted());
    }
  });

  test('changing a step leaves the others as they are written', () => {
    const at = texts.indexOf('&mo MACRO_PLACEHOLDER');
    const other = replaceStep(macro, at, '&tog MACRO_PLACEHOLDER');
    expect(formatMacro(other)).toEqual(formatMacro(macro).with(formatMacro(macro).indexOf('&mo MACRO_PLACEHOLDER'), '&tog MACRO_PLACEHOLDER'));
    expect(actions(replaceStep(macro, at, '&mo 1', [null, null]))[1]).toEqual(['&mo 1', null, null]);
    expect(actions(replaceStep(macro, at, '&mo MACRO_PLACEHOLDER', [2, null]))[1]).toEqual(['&mo MACRO_PLACEHOLDER', 2, null]);
  });

  test('a control after the last step does not affect an added one', () => {
    const added = appendSteps(parseMacro(['&kp A', '&macro_param_1to1']), ['&kp B']);
    expect(formatMacro(added)).toEqual(['&kp A', '&kp B']);
  });
});

test('modifier lists', () => {
  expect(parseMods('<(MOD_LSFT|MOD_RSFT)>')).toEqual(['LSFT', 'RSFT']);
  expect(parseMods('<MOD_LCTL>')).toEqual(['LCTL']);
  expect(parseMods('<(MOD_LSFT & 1)>')).toBeNull();
  expect(parseMods('<0x02>')).toBeNull();
  expect(formatMods(['RSFT', 'LSFT'])).toBe('<(MOD_LSFT|MOD_RSFT)>');
});

test('text becomes known key presses', () => {
  const every = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  const { bindings, unknown } = textToKeys(`${every}\n\t`);
  expect([bindings.length, unknown]).toEqual([97, []]);
  const context = labelContext(document, resolveBehaviors(document, BUILTIN_BEHAVIORS));
  for (const text of bindings) {
    expect(keyLabel({ text, behavior: 'kp', params: [{ text: text.slice(4) }] }, context).problem).toBeUndefined();
  }
  expect(textToKeys('Hi é')).toEqual({ bindings: ['&kp LS(H)', '&kp I', '&kp SPACE'], unknown: ['é'] });
});

// --- Real keymaps -----------------------------------------------------------------
const fixtures = fileURLToPath(new URL('fixtures/zmk/', import.meta.url));
const extra = (process.env.EXTRA_KEYMAPS ?? '').split(':').filter(Boolean);
const files = [
  ...readdirSync(fixtures, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.keymap')).map((f) => fixtures + f),
  ...extra,
];
const real = files.map((file) => ({ file, source: decodeKeymap(readFileSync(file)) })).filter(({ source }) => /zmk,behavior-/.test(source));

test.each(real)('$file: behaviors can be edited and nothing else changes', ({ source }) => {
  const from = parser.parse(source);
  const editable = readCustomBehaviors(from).filter(({ readOnly }) => readOnly === null);
  for (const { node, label, settings, bindings } of editable) {
    const texts = bindings.map(({ text }) => text);
    const same = ok(changeBehavior(parser, from, node, { label, settings, bindings: texts }, BUILTINS));
    expect(same.source).toBe(source);
    // There and back again.
    const renamed = changeBehavior(parser, from, node, { label: 'renamed_x', settings: {} }, BUILTINS);
    if (renamed.ok) {
      expect(ok(changeBehavior(parser, renamed.document, node, { label, settings: {} }, BUILTINS)).source).toBe(source);
    }
    if (texts.length > 0) {
      const longer = ok(changeBehavior(parser, from, node, { label, settings: {}, bindings: [...texts, '&kp A'] }, BUILTINS));
      expect(ok(changeBehavior(parser, longer, node, { label, settings: {}, bindings: texts }, BUILTINS)).source).toBe(source);
    }
  }
});
