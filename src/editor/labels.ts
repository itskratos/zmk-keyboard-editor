import { type BehaviorInfo, type KeymapDocument, type LooseBinding, type ParamKind, PLACEHOLDER } from '../core';
import { findKeycode } from '../data';
import { COMMAND_ALIASES, COMMANDS } from '../data/commands';

export type Hsb = readonly [hue: number, saturation: number, brightness: number];

export interface Label {
  readonly text: string;
  readonly color?: string;
  readonly problem?: string;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
const SHORT: Readonly<Record<string, string>> = {
  SPACE: '␣', ENTER: '⏎', TAB: 'Tab', ESC: 'Esc', BSPC: '⌫', DEL: 'Del', INS: 'Ins', HOME: 'Home', END: 'End',
  PG_UP: 'PgUp', PG_DN: 'PgDn', LEFT: '←', RIGHT: '→', UP: '↑', DOWN: '↓',
  CAPS: 'Caps', CLCK: 'Caps', CAPSLOCK: 'Caps', PSCRN: 'PrtSc', SLCK: 'ScrLk', SCROLLLOCK: 'ScrLk',
  LSHIFT: '⇧', RSHIFT: '⇧', LCTRL: isMac ? '⌃' : 'Ctrl', RCTRL: isMac ? '⌃' : 'Ctrl',
  LALT: isMac ? '⌥' : 'Alt', RALT: isMac ? '⌥' : 'AltGr', LGUI: isMac ? '⌘' : 'Win', RGUI: isMac ? '⌘' : 'Win',
  C_VOL_UP: 'Vol +', C_VOL_DN: 'Vol −', C_MUTE: 'Mute', C_PP: '⏯', C_PLAY_PAUSE: '⏯', C_NEXT: '⏭', C_PREV: '⏮',
  C_BRI_UP: '☀ +', C_BRI_DN: '☀ −', KP_ENTER: 'KP ⏎',
};
const MODIFIER_LABELS: Readonly<Record<string, string>> = isMac
  ? { C: '⌃', S: '⇧', A: '⌥', G: '⌘' }
  : { C: 'Ctrl+', S: '⇧', A: 'Alt+', G: 'Win+' };

export function keycodeLabel(name: string): string {
  const keycode = findKeycode(name);
  if (!keycode) return name;
  const preset = [keycode.name, ...keycode.names].map((n) => SHORT[n]).find((n) => n !== undefined);
  if (preset) return preset;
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
      const prefix = modifiers.map((m) => MODIFIER_LABELS[m[1]!]).join('');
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

const PLAIN: Readonly<Record<string, string>> = { trans: '▽', none: '✕' };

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
  if (info.params.length === 0) return { behavior, main: { text: PLAIN[info.label] ?? info.name } };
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
