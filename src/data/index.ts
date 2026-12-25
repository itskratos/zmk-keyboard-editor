import type { BuiltinBehavior, Layout } from '../core';
import { makeKey } from '../core';
import raw from './zmk-data.json';

export interface Keycode {
  /** The name to write into keymaps. */
  readonly name: string;
  readonly names: readonly string[];
  readonly deprecated: readonly string[];
  readonly description: string;
  readonly group: string;
}

export const ZMK_COMMIT = raw.commit;
export const BUILTIN_BEHAVIORS: readonly BuiltinBehavior[] = raw.behaviors;

function groupOf(names: readonly string[], description: string): string {
  const [name] = names;
  if (/^(LEFT|RIGHT)_(CONTROL|SHIFT|ALT|GUI)$/.test(name!)) return 'Modifiers';
  if (/^[A-Z]$/.test(name!)) return 'Letters';
  if (/^NUMBER_\d$/.test(name!)) return 'Numbers';
  if (/^F\d+$/.test(name!)) return 'Function keys';
  if (/^(KP_|KEYPAD_)/.test(name!) || description.startsWith('Keypad')) return 'Keypad';
  if (/^C_A[LC]_/.test(name!)) return 'Applications';
  if (/^(C_|M_)/.test(name!) || description.startsWith('Consumer')) return 'Media';
  if (/^(INTERNATIONAL|LANGUAGE)_/.test(name!)) return 'International';
  if (/^Keyboard \S (?:and \S )?\(/.test(description) || /BACKSLASH|NON_US|TILDE|PIPE/.test(name!)) return 'Symbols';
  if (/^K_|^SYS|^ALT_ERASE|LOCKING/.test(name!) || /^Keyboard (Clear|Cancel|Prior|Out|Oper|Separator|CrSel|ExSel)/.test(description)) {
    return 'System';
  }
  return 'Editing and navigation';
}

const PREFERRED = new Set(['SLASH', 'STAR', 'HASH']);

export const KEYCODES: readonly Keycode[] = raw.keycodes.map(({ names, deprecated, description }) => {
  const usable = names.length > 0 ? names : deprecated;
  // ZMK lists the long name first and usually a common short one second.
  const name = usable.find((n) => PREFERRED.has(n)) ?? usable[1] ?? usable[0]!;
  return { name, names, deprecated, description, group: groupOf(usable, description) };
});
export const KEYCODE_GROUPS: readonly string[] = [
  'Letters', 'Numbers', 'Symbols', 'Modifiers', 'Editing and navigation', 'Function keys',
  'Keypad', 'Media', 'Applications', 'International', 'System',
];
const byName = new Map(KEYCODES.flatMap((k) => [...k.names, ...k.deprecated].map((name) => [name, k] as const)));
export const findKeycode = (name: string): Keycode | undefined => byName.get(name);

const LAYOUTS: Readonly<Record<string, { name: string; keys: number[][] }>> = raw.layouts;

export interface LayoutOption extends Layout {
  readonly id: string;
}

const toOption = (id: string, prefix = ''): LayoutOption => {
  const { name, keys } = LAYOUTS[id]!;
  return { id, name: prefix + name, keys: keys.map(([x, y, ...rest]) => makeKey(x!, y!, ...rest)) };
};

/** ZMK's layouts with this many keys, those of the keyboard the file is named after first. */
export function layoutsFor(fileName: string, keyCount: number): LayoutOption[] {
  const id = fileName.replace(/\.keymap$/i, '').toLowerCase();
  const keyboards = raw.keyboards.toSorted((a, b) => Number(b.id === id) - Number(a.id === id));
  const options = new Map<string, LayoutOption>();
  for (const keyboard of keyboards) {
    for (const layout of keyboard.layouts) {
      if (LAYOUTS[layout]!.keys.length === keyCount && !options.has(layout)) {
        options.set(layout, toOption(layout, `${keyboard.name}: `));
      }
    }
  }
  for (const layout of raw.common) {
    if (LAYOUTS[layout]!.keys.length === keyCount && !options.has(layout)) options.set(layout, toOption(layout));
  }
  return [...options.values()];
}

/** The encoders ZMK lists for the keyboard a file is named after, in order. */
export const encodersFor = (fileName: string): readonly string[] =>
  raw.keyboards.find(({ id }) => id === fileName.replace(/\.keymap$/i, '').toLowerCase())?.encoders ?? [];

export const isKnownKeyboard = (fileName: string): boolean =>
  raw.keyboards.some(({ id }) => id === fileName.replace(/\.keymap$/i, '').toLowerCase());
