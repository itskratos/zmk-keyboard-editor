import { afterEach, describe, expect, test } from 'vitest';
import { replaceBindings, resolveBehaviors } from '../src/core';
import { BUILTIN_BEHAVIORS, findKeycode } from '../src/data';
import { keycodeLabel, modifierPrefix, setLabelPreferences } from '../src/editor/labels';
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/editor/preferences';
import { assignKey, findReplaceable, KeyCapture, keycodeOf, MODIFIER_KEYS, PALETTES } from '../src/editor/quick-assign';
import { layerSource, parserPromise, texts } from './helpers';

describe('key capture', () => {
  test('knows only keycodes that ZMK has', () => {
    const codes = [
      'KeyA', 'Digit0', 'Numpad9', 'F1', 'F24', 'Escape', 'Backquote', 'Minus', 'Equal', 'Backspace', 'Tab', 'BracketLeft',
      'BracketRight', 'Backslash', 'CapsLock', 'Semicolon', 'Quote', 'Enter', 'Comma', 'Period', 'Slash', 'Space', 'IntlBackslash',
      'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PrintScreen',
      'ScrollLock', 'Pause', 'ContextMenu', 'NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract', 'NumpadAdd',
      'NumpadEnter', 'NumpadDecimal', 'NumpadEqual', 'NumpadComma', 'AudioVolumeUp', 'AudioVolumeDown', 'AudioVolumeMute',
      'MediaPlayPause', 'MediaTrackNext', 'MediaTrackPrevious', 'MediaStop', ...Object.keys(MODIFIER_KEYS),
    ];
    expect(codes.filter((code) => !findKeycode(keycodeOf(code) ?? ''))).toEqual([]);
    expect(keycodeOf('F25')).toBeUndefined();
    expect(keycodeOf('Unidentified')).toBeUndefined();
    expect(PALETTES.flatMap(({ rows }) => rows.flat()).filter((name) => !findKeycode(name))).toEqual([]);
  });

  test('palettes have every letter, digit and symbol key once', () => {
    const [first, ...others] = PALETTES.map(({ rows }) => rows.flat().toSorted());
    for (const other of others) expect(other).toEqual(first);
    expect(new Set(first).size).toBe(first!.length);
  });

  test('modifiers are part of the next key, or a key themselves', () => {
    const capture = new KeyCapture();
    expect(capture.down('ControlLeft')).toBeNull();
    expect(capture.down('KeyC')).toBe('LC(C)');
    expect(capture.up('KeyC')).toBeNull();
    expect(capture.up('ControlLeft')).toBeNull();
    expect(capture.down('ShiftRight')).toBeNull();
    expect(capture.up('ShiftRight')).toBe('RSHFT');
    capture.down('ShiftLeft');
    capture.down('AltLeft');
    expect(capture.up('AltLeft')).toBe('LS(LALT)');
    expect(capture.up('ShiftLeft')).toBeNull();
    capture.down('MetaLeft');
    capture.reset();
    expect(capture.down('KeyA')).toBe('A');
  });
});

test('assigning keeps the hold of hold-taps only if asked to', async () => {
  const parser = await parserPromise;
  const document = parser.parse(layerSource('&mt LSHFT A &lt 1 B &kp C &bt BT_SEL 1 &trans'));
  const behaviors = resolveBehaviors(document, BUILTIN_BEHAVIORS);
  const items = document.layers[0]!.bindings!.items;
  const assigned = (keep: boolean) => items.map((item) => assignKey(item, 'Z', 'kp', behaviors, keep).text);
  expect(assigned(true)).toEqual(['&mt LSHFT Z', '&lt 1 Z', '&kp Z', '&kp Z', '&kp Z']);
  expect(assigned(false)).toEqual(Array(5).fill('&kp Z'));
});

test('several bindings are replaced together or not at all', async () => {
  const parser = await parserPromise;
  const document = parser.parse(layerSource('&trans  &kp A /* c */ &trans\n&none &kp'));
  const items = document.layers[0]!.bindings!.items;
  expect(findReplaceable(items, 'trans')).toEqual([0, 2]);
  expect(findReplaceable(items, 'kp')).toEqual([4]);
  const result = replaceBindings(parser, document, { layer: 0 }, [{ binding: 0, text: '&none' }, { binding: 2, text: '&none' }], { keepColumns: true });
  expect(result.ok && result.document.source).toBe(layerSource('&none   &kp A /* c */ &none\n&none &kp'));
  const bad = replaceBindings(parser, document, { layer: 0 }, [{ binding: 0, text: '&none' }, { binding: 2, text: '&none &none' }]);
  expect(bad.ok).toBe(false);
  expect(texts(document)).toHaveLength(5);
});

describe('preferences', () => {
  afterEach(() => setLabelPreferences(DEFAULT_PREFERENCES));
  const all = ['LC', 'LS', 'LA', 'LG'];

  test('decide how keys are labelled', () => {
    setLabelPreferences({ ...DEFAULT_PREFERENCES, platform: 'mac' });
    expect([keycodeLabel('LGUI'), keycodeLabel('RET'), modifierPrefix(['LC', 'RS']), modifierPrefix(all)]).toEqual(['⌘', '⏎', '⌃⇧', 'Hyper ']);
    setLabelPreferences({ ...DEFAULT_PREFERENCES, platform: 'mac', symbols: false, hyper: false });
    expect([keycodeLabel('LGUI'), keycodeLabel('RET'), modifierPrefix(all)]).toEqual(['Cmd', 'Enter', 'Ctrl+Shift+Opt+Cmd+']);
    setLabelPreferences({ ...DEFAULT_PREFERENCES, platform: 'windows' });
    expect([keycodeLabel('LGUI'), keycodeLabel('RALT'), modifierPrefix(['LG', 'LS'])]).toEqual(['Win', 'AltGr', 'Win+⇧']);
    setLabelPreferences({ ...DEFAULT_PREFERENCES, platform: 'linux' });
    expect(keycodeLabel('RIGHT_GUI')).toBe('Super');
  });

  test('ignore what they do not understand', () => {
    for (const text of [null, '', '{', '[]', '7', '{"theme":"pink","symbols":"no"}']) expect(parsePreferences(text)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('{"theme":"dark","hyper":false}')).toEqual({ ...DEFAULT_PREFERENCES, theme: 'dark', hyper: false });
  });
});
