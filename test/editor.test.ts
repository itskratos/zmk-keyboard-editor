import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ensureIncludes, resolveBehaviors } from '../src/core';
import { BUILTIN_BEHAVIORS, KEYCODE_GROUPS, KEYCODES, layoutsFor } from '../src/data';
import { COMMANDS } from '../src/data/commands';
import { diffLines } from '../src/editor/diff';
import { type FileHandle, saveToFile } from '../src/editor/files';
import { generateFiles } from '../src/editor/generate';
import { formatKeycode, keycodeLabel, keyLabel, labelContext, parseKeycode } from '../src/editor/labels';
import { createZip } from '../src/editor/zip';
import { layerSource, parserPromise } from './helpers';

const parser = await parserPromise;

test('the zip can be unpacked by other tools', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zip-'));
  const text = '/* é 😀 */\r\n';
  const files = generateFiles({ name: 'corne.keymap', original: '', text });
  writeFileSync(join(directory, 'test.zip'), createZip([...files, { path: 'empty', bytes: new Uint8Array() }]));
  execFileSync('unzip', ['-q', 'test.zip'], { cwd: directory });
  expect(readFileSync(join(directory, 'config/corne.keymap'), 'utf8')).toBe(text);
});

describe('diff', () => {
  const show = (a: string, b: string, context = 1) =>
    diffLines(a, b, context).map((hunk) => hunk.map((l) => ({ same: ' ', added: '+', removed: '-' })[l.type] + l.text).join('|'));
  test('shows changes with context, in separate hunks', () => {
    expect(show('a\nb\nc\nd\ne\nf\ng', 'a\nB\nc\nd\ne\nf\ng\nh')).toEqual([' a|-b|+B| c', ' g|+h']);
    expect(show('a\nb\nc', 'a\nb\nc')).toEqual([]);
    expect(show('a\nb', 'b')).toEqual(['-a| b']);
  });
  test('both sides can be rebuilt from it', () => {
    const a = 'x\ny\nz\ny\nq\n';
    const b = 'y\nz\nx\ny\ny\nq';
    const lines = diffLines(a, b, 99).flat();
    expect(lines.filter((l) => l.type !== 'added').map((l) => l.text).join('\n')).toBe(a);
    expect(lines.filter((l) => l.type !== 'removed').map((l) => l.text).join('\n')).toBe(b);
  });
});

describe('saving to a file', () => {
  const fakeFile = (content: string) => {
    const state = { content };
    const handle: FileHandle = {
      name: 'a.keymap',
      getFile: () => Promise.resolve(new File([state.content], 'a.keymap')),
      createWritable: () =>
        Promise.resolve({
          write: (data) => {
            state.content = new TextDecoder('utf-8', { ignoreBOM: true }).decode(data);
            return Promise.resolve();
          },
          close: () => Promise.resolve(),
        }),
    };
    return { state, handle };
  };
  test('writes exactly the given text', async () => {
    const { state, handle } = fakeFile('\uFEFFold\r\n');
    await saveToFile(handle, '\uFEFFold\r\n', '\uFEFFnew\r\n');
    expect(state.content).toBe('\uFEFFnew\r\n');
  });
  test('refuses if the file changed in the meantime', async () => {
    const { state, handle } = fakeFile('changed elsewhere');
    await expect(saveToFile(handle, 'old', 'new')).rejects.toThrow('changed by another program');
    expect(state.content).toBe('changed elsewhere');
  });
});

describe('labels', () => {
  const label = (binding: string, before = '') => {
    const document = parser.parse(layerSource(binding, before));
    return keyLabel(document.layers[0]!.bindings!.items[0]!, labelContext(document, resolveBehaviors(document, BUILTIN_BEHAVIORS)));
  };
  test('keycodes', () => {
    expect(['A', 'N1', 'NUM_1', 'EXCL', 'MINUS', 'SQT', 'KP_N4', 'F5', 'NUMBER_0', 'SLASH'].map(keycodeLabel)).toEqual(
      ['A', '1', '1', '!', '-', "'", 'KP 4', 'F5', '0', '/'],
    );
  });
  test('bindings', () => {
    expect(label('&lt 0 SPACE')).toMatchObject({ main: { text: '␣' }, secondary: { text: 'base' } });
    expect(label('&bt BT_SEL 2').main.text).toBe('BT 2');
    expect(label('&rgb_ug RGB_COLOR_HSB(0,100,100)').main).toEqual({ text: 'Color', color: 'hsl(0 100% 50%)' });
    expect(label('&mkp MB1').main.text).toBe('Left click');
  });
  test('problems', () => {
    expect(label('&kp ESCAP').problem).toBe('ESCAP is not a known keycode');
    expect(label('&kp LS(FOO)').problem).toBe('FOO is not a known keycode');
    expect(label('&mo 7').problem).toBe('There is no layer 7');
    expect(label('&nope').problem).toBe('&nope is not a known behavior');
    expect(label('&kp MINE', '#define MINE A\n').problem).toBeUndefined();
    expect(label('&kp DE_Z', '#include "keys_de.h"\n').problem).toBeUndefined();
  });
  test('every default binding in ZMK data has a label and no problem', () => {
    for (const { name } of KEYCODES) expect(label(`&kp ${name}`).problem).toBeUndefined();
    expect(KEYCODES.every((k) => KEYCODE_GROUPS.includes(k.group))).toBe(true);
  });
  test('modifiers survive a round trip', () => {
    for (const text of ['A', 'LC(LS(A))', 'RA(E)', 'FOO(LS(A))']) expect(formatKeycode(parseKeycode(text))).toBe(text);
    expect(parseKeycode('LC( LS(A) )')).toEqual({ modifiers: ['LC', 'LS'], code: 'A' });
  });
});

describe('includes', () => {
  const add = (source: string, kinds: Parameters<typeof ensureIncludes>[2]) => {
    const result = ensureIncludes(parser, parser.parse(source), kinds);
    if (!result.ok) throw new Error(result.error.message);
    return result.document.source;
  };
  const source = layerSource('&kp A', '#include <behaviors.dtsi>\r\n#include <dt-bindings/zmk/keys.h>\r\n');
  test('adds only what is missing, after the last include', () => {
    expect(add(source, ['keycode'])).toBe(source);
    expect(add(source, ['bluetooth', 'keycode'])).toBe(source.replace('keys.h>\r\n', 'keys.h>\r\n#include <dt-bindings/zmk/bt.h>\r\n'));
  });
  test('does not rely on a conditional include', () => {
    const conditional = layerSource('&kp A', '#ifdef X\n#include <dt-bindings/zmk/bt.h>\n#endif\n');
    expect(add(conditional, ['bluetooth'])).toBe(`#include <dt-bindings/zmk/bt.h>\n${conditional}`);
  });
  test('accepts the former name of the pointing header', () => {
    const mouse = layerSource('&kp A', '#include <dt-bindings/zmk/mouse.h>\n');
    expect(add(mouse, ['mouse-button'])).toBe(mouse);
  });
});

test('layouts of the keyboard the file is named after come first', () => {
  expect(layoutsFor('kyria.keymap', 50)[0]!.name).toMatch(/^Kyria/);
  expect(layoutsFor('unknown.keymap', 42).every((l) => l.keys.length === 42)).toBe(true);
});

test('all commands are defined in the ZMK version the data comes from', () => {
  const zmk = process.env.ZMK_PATH;
  if (!zmk) return;
  const headers = ['bt', 'rgb', 'backlight', 'outputs', 'ext_power', 'pointing']
    .map((name) => readFileSync(join(zmk, `app/include/dt-bindings/zmk/${name}.h`), 'utf8'))
    .join('\n');
  for (const { code } of Object.values(COMMANDS).flat()) expect(headers).toMatch(new RegExp(`#define ${code}\\b`));
});
