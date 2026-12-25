import { type BehaviorInfo, type KeymapDocument, type LooseBinding, type ParamKind, PLACEHOLDER } from '../core';
import { findKeycode } from '../data';
import { COMMAND_ALIASES, COMMANDS } from '../data/commands';
import { DEFAULT_PREFERENCES, type Preferences } from './preferences';

export type Hsb = readonly [hue: number, saturation: number, brightness: number];

export interface Label {
  readonly text: string;
  readonly color?: string;
  readonly problem?: string;
}

const SYMBOLS: Readonly<Record<string, readonly [symbol: string, name: string]>> = {
  SPACE: ['␣', 'Space'], ENTER: ['⏎', 'Enter'], BSPC: ['⌫', 'Bksp'], KP_ENTER: ['KP ⏎', 'KP Enter'],
  LEFT: ['←', 'Left'], RIGHT: ['→', 'Right'], UP: ['↑', 'Up'], DOWN: ['↓', 'Down'],
  LSHIFT: ['⇧', 'Shift'], RSHIFT: ['⇧', 'Shift'],
  C_PP: ['⏯', 'Play'], C_PLAY_PAUSE: ['⏯', 'Play'], C_NEXT: ['⏭', 'Next'], C_PREV: ['⏮', 'Prev'],
  C_BRI_UP: ['☀ +', 'Bright +'], C_BRI_DN: ['☀ −', 'Bright −'],
};
const SHORT: Readonly<Record<string, string>> = {
  TAB: 'Tab', ESC: 'Esc', DEL: 'Del', INS: 'Ins', HOME: 'Home', END: 'End', PG_UP: 'PgUp', PG_DN: 'PgDn',
  CAPS: 'Caps', CLCK: 'Caps', CAPSLOCK: 'Caps', PSCRN: 'PrtSc', SLCK: 'ScrLk', SCROLLLOCK: 'ScrLk',
  C_VOL_UP: 'Vol +', C_VOL_DN: 'Vol −', C_MUTE: 'Mute',
};
const MODIFIER_NAMES: Readonly<Record<string, string>> = { LCTRL: 'C', RCTRL: 'C', LALT: 'A', RALT: 'A', LGUI: 'G', RGUI: 'G' };
const PLATFORM_NAMES = {
  mac: { C: 'Ctrl', S: 'Shift', A: 'Opt', G: 'Cmd' },
  windows: { C: 'Ctrl', S: 'Shift', A: 'Alt', G: 'Win' },
  linux: { C: 'Ctrl', S: 'Shift', A: 'Alt', G: 'Super' },
} as const;
const MAC_SYMBOLS = { C: '⌃', S: '⇧', A: '⌥', G: '⌘' } as const;
type Modifier = keyof typeof MAC_SYMBOLS;

const detected = (): keyof typeof PLATFORM_NAMES => {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /Mac|iPhone|iPad/.test(agent) ? 'mac' : /Linux|X11/.test(agent) && !agent.includes('Android') ? 'linux' : 'windows';
};
/** Labels are needed nearly everywhere, so how they look is set here instead of being passed along. */
let look: Pick<Preferences, 'platform' | 'symbols' | 'hyper'> = DEFAULT_PREFERENCES;
export const setLabelPreferences = (preferences: Preferences): void => {
  look = preferences;
};

const modifierLabel = (modifier: Modifier): string => {
  const platform = look.platform === 'auto' ? detected() : look.platform;
  if (look.symbols && platform === 'mac') return MAC_SYMBOLS[modifier];
  return look.symbols && modifier === 'S' ? '⇧' : PLATFORM_NAMES[platform][modifier];
};
/** What goes before a key that is sent with modifiers, e.g. `⌃⇧` or `Ctrl+⇧`. */
export function modifierPrefix(modifiers: readonly string[]): string {
  const kinds = modifiers.map((m) => m[1] as Modifier);
  if (look.hyper && new Set(kinds).size === 4) return 'Hyper ';
  return kinds.map(modifierLabel).map((label) => (label.length === 1 ? label : `${label}+`)).join('');
}

export function keycodeLabel(name: string): string {
  const keycode = findKeycode(name);
  if (!keycode) return name;
  for (const alias of [keycode.name, ...keycode.names]) {
    const modifier = MODIFIER_NAMES[alias] as Modifier | undefined;
    // On many layouts the right Alt key is a different one.
    if (alias === 'RALT' && modifierLabel('A') === 'Alt') return 'AltGr';
    if (modifier) return modifierLabel(modifier);
    const preset = SYMBOLS[alias]?.[look.symbols ? 0 : 1] ?? SHORT[alias];
    if (preset) return preset;
  }
  const { description } = keycode;
  const keypad = description.startsWith('Keypad') ? 'KP ' : '';
  const symbol = /^(?:Keyboard|Keypad) (\S)(?: and \S)?(?: \(.*)?$/.exec(description)?.[1];
  if (symbol) return keypad + symbol.toUpperCase();
  return keycode.name.replace(/^(C_AL_|C_AC_|C_|K_|KP_)/, keypad).replaceAll('_', ' ');
}

export interface ParsedKeycode {
  /** Modifier functions from the outside in, e.g. `['LC', 'LS']`. */
  readonly modifiers: readonly string[];
  readonly code: string;
}

export function parseKeycode(text: string): ParsedKeycode {
  const modifiers: string[] = [];
  let code = text.trim();
  for (let match = /^([LR][CSAG])\s*\(([^]*)\)$/.exec(code); match; match = /^([LR][CSAG])\s*\(([^]*)\)$/.exec(code)) {
    modifiers.push(match[1]!);
    code = match[2]!.trim();
  }
  return { modifiers, code };
}

export const formatKeycode = ({ modifiers, code }: ParsedKeycode): string =>
  modifiers.reduceRight((inner, modifier) => `${modifier}(${inner})`, code);

export const parseHsb = (text: string): Hsb | null => {
  const match = /\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
};
export const cssColor = ([h, s, b]: Hsb): string => {
  const lightness = (b / 100) * (1 - s / 200);
  const saturation = lightness === 0 || lightness === 1 ? 0 : (b / 100 - lightness) / Math.min(lightness, 1 - lightness);
  return `hsl(${h} ${saturation * 100}% ${lightness * 100}%)`;
};

export interface LabelContext {
  readonly document: KeymapDocument;
  readonly behaviors: ReadonlyMap<string, BehaviorInfo>;
  /** Included files that are not read may define any name. */
  readonly mayBeElsewhere: boolean;
}

export const labelContext = (
  document: KeymapDocument,
  behaviors: ReadonlyMap<string, BehaviorInfo>,
): LabelContext => ({
  document,
  behaviors,
  mayBeElsewhere: document.diagnostics.some(({ code }) => code === 'uninspected-include'),
});

export function paramLabel(kind: ParamKind, texts: readonly string[], context: LabelContext): Label {
  const [text = ''] = texts;
  if (text === PLACEHOLDER) return { text: 'parameter' };
  const defined = context.document.defines.some((define) => define.name === text);
  const unknown = (what: string): Label =>
    defined || context.mayBeElsewhere ? { text } : { text, problem: `${text} is not a known ${what}` };
  switch (kind) {
    case 'keycode': {
      const { modifiers, code } = parseKeycode(text);
      const prefix = modifierPrefix(modifiers);
      if (findKeycode(code) || !/^[A-Za-z_]\w*$/.test(code)) return { text: prefix + keycodeLabel(code) };
      const isDefined = context.document.defines.some((define) => define.name === code);
      return isDefined || context.mayBeElsewhere
        ? { text: prefix + code }
        : { text: prefix + code, problem: `${code} is not a known keycode` };
    }
    case 'layer': {
      const value = /^\d+$/.test(text)
        ? text
        : context.document.defines.find((d) => d.name === text && !d.conditional)?.value;
      if (value === undefined) return unknown('layer');
      const layer = /^\d+$/.test(value) ? context.document.layers.find((l) => l.index === Number(value)) : undefined;
      if (layer) return { text: layer.displayName ?? layer.name };
      return context.document.layers.every((l) => l.index !== null) && /^\d+$/.test(value)
        ? { text, problem: `There is no layer ${value}` }
        : { text };
    }
    case 'hsb': {
      const color = parseHsb(text);
      return color ? { text: '', color: cssColor(color) } : { text };
    }
    case 'raw':
      return { text: texts.join(' ') };
    default: {
      const name = text.replace(/\s*\([^]*$/, '');
      const command = COMMANDS[kind]?.find((c) => c.code === (COMMAND_ALIASES[name] ?? name));
      // `RGB_TOG_CMD` and the like are the bare numbers behind the commands.
      if (!command) return /^[A-Z]\w*$/.test(text) && !text.endsWith('_CMD') ? unknown('command') : { text: texts.join(' ') };
      if (command.value === 'hsb') {
        const color = parseHsb(text);
        return { text: command.short, ...(color && { color: cssColor(color) }) };
      }
      return { text: [command.short, ...texts.slice(1)].join(' ') };
    }
  }
}

export interface KeyLabel {
  readonly behavior: string;
  readonly main: Label;
  /** What the key does when held, for behaviors with two parameters. */
  readonly secondary?: Label;
  readonly problem?: string;
}

const PLAIN: Readonly<Record<string, readonly [symbol: string, name: string]>> = { trans: ['▽', 'Trans'], none: ['✕', 'None'] };

export function keyLabel(binding: LooseBinding, context: LabelContext): KeyLabel {
  const info = context.behaviors.get(binding.behavior);
  const behavior = `&${binding.behavior}`;
  if (binding.alias) return { behavior, main: { text: binding.alias.name } };
  const texts = binding.params.map((param) => param.text);
  if (!info) {
    return {
      behavior,
      main: { text: texts.join(' ') || binding.behavior },
      ...(!context.mayBeElsewhere && { problem: `${behavior} is not a known behavior` }),
    };
  }
  if (info.params.length === 0) return { behavior, main: { text: PLAIN[info.label]?.[look.symbols ? 0 : 1] ?? info.name } };
  if (texts.length === 0) return { behavior, main: { text: '?' }, problem: `${behavior} needs a parameter` };
  if (info.params.length === 1) {
    const main = paramLabel(info.params[0]!, texts, context);
    return { behavior, main, ...(main.problem && { problem: main.problem }) };
  }
  const secondary = paramLabel(info.params[0]!, texts.slice(0, 1), context);
  const main = paramLabel(info.params[1]!, texts.slice(1), context);
  const problem = secondary.problem ?? main.problem;
  return { behavior, main, secondary, ...(problem && { problem }) };
}
