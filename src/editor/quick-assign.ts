import type { BehaviorInfo, Binding, LooseBinding } from '../core';
import { formatKeycode } from './labels';

const NAMED: Readonly<Record<string, string>> = {
  Escape: 'ESC', Backquote: 'GRAVE', Minus: 'MINUS', Equal: 'EQUAL', Backspace: 'BSPC', Tab: 'TAB',
  BracketLeft: 'LBKT', BracketRight: 'RBKT', Backslash: 'BSLH', CapsLock: 'CAPS', Semicolon: 'SEMI', Quote: 'SQT',
  Enter: 'RET', Comma: 'COMMA', Period: 'DOT', Slash: 'FSLH', Space: 'SPACE', IntlBackslash: 'NON_US_BSLH',
  Insert: 'INS', Delete: 'DEL', Home: 'HOME', End: 'END', PageUp: 'PG_UP', PageDown: 'PG_DN',
  ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
  PrintScreen: 'PSCRN', ScrollLock: 'SLCK', Pause: 'PAUSE_BREAK', ContextMenu: 'K_APP',
  NumLock: 'KP_NUM', NumpadDivide: 'KP_DIVIDE', NumpadMultiply: 'KP_MULTIPLY', NumpadSubtract: 'KP_MINUS',
  NumpadAdd: 'KP_PLUS', NumpadEnter: 'KP_ENTER', NumpadDecimal: 'KP_DOT', NumpadEqual: 'KP_EQUAL', NumpadComma: 'KP_COMMA',
  AudioVolumeUp: 'C_VOL_UP', AudioVolumeDown: 'C_VOL_DN', AudioVolumeMute: 'C_MUTE',
  MediaPlayPause: 'C_PP', MediaTrackNext: 'C_NEXT', MediaTrackPrevious: 'C_PREV', MediaStop: 'C_STOP',
};
/** Modifier keys: the keycode when used alone, and the function that adds them to a key. */
export const MODIFIER_KEYS: Readonly<Record<string, { readonly code: string; readonly wrap: string }>> = {
  ControlLeft: { code: 'LCTRL', wrap: 'LC' }, ShiftLeft: { code: 'LSHFT', wrap: 'LS' },
  AltLeft: { code: 'LALT', wrap: 'LA' }, MetaLeft: { code: 'LGUI', wrap: 'LG' },
  ControlRight: { code: 'RCTRL', wrap: 'RC' }, ShiftRight: { code: 'RSHFT', wrap: 'RS' },
  AltRight: { code: 'RALT', wrap: 'RA' }, MetaRight: { code: 'RGUI', wrap: 'RG' },
};

/** The ZMK keycode for `KeyboardEvent.code`. Both name the key's position, whatever the computer's layout is. */
export function keycodeOf(code: string): string | undefined {
  const [, letter, digit, keypad, fn] = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d)|F(\d{1,2}))$/.exec(code) ?? [];
  if (letter) return letter;
  if (digit) return `N${digit}`;
  if (keypad) return `KP_N${keypad}`;
  if (fn) return Number(fn) >= 1 && Number(fn) <= 24 ? `F${fn}` : undefined;
  return NAMED[code] ?? MODIFIER_KEYS[code]?.code;
}

/** Turns presses and releases into keycodes. A modifier counts as a key only if it is released unused. */
export class KeyCapture {
  readonly #held = new Set<string>();
  #used = false;

  down(code: string): string | null {
    if (MODIFIER_KEYS[code]) {
      this.#held.add(code);
      this.#used = false;
      return null;
    }
    const key = keycodeOf(code);
    if (key === undefined) return null;
    this.#used = true;
    return formatKeycode({ modifiers: [...this.#held].map((held) => MODIFIER_KEYS[held]!.wrap), code: key });
  }
  up(code: string): string | null {
    if (!this.#held.delete(code) || this.#used) return null;
    // Of several modifiers pressed together, the last one is the key.
    this.#used = true;
    return formatKeycode({ modifiers: [...this.#held].map((held) => MODIFIER_KEYS[held]!.wrap), code: MODIFIER_KEYS[code]!.code });
  }
  /** Releases are not reported once the page has lost the focus. */
  reset(): void {
    this.#held.clear();
    this.#used = false;
  }
}

/** Behaviors that take nothing but a key. */
export const takesOnlyKey = ({ params, sensor, macroControl }: BehaviorInfo): boolean =>
  !sensor && !macroControl && params.length === 1 && params[0] === 'keycode';

/** The new binding. With `keepHold`, a hold-tap keeps what it does when held. */
export function assignKey(
  binding: Binding,
  key: string,
  behavior: string,
  behaviors: ReadonlyMap<string, BehaviorInfo>,
  keepHold: boolean,
): LooseBinding {
  const params = binding.alias ? [] : (behaviors.get(binding.behavior)?.params ?? []);
  if (keepHold && params.length === 2 && params[1] === 'keycode' && binding.params.length === 2) {
    return loose(binding.behavior, [binding.params[0]!.text, key]);
  }
  return loose(behavior, [key]);
}
const loose = (behavior: string, params: readonly string[]): LooseBinding => ({
  text: [`&${behavior}`, ...params].join(' '),
  behavior,
  params: params.map((text) => ({ text })),
});

const row = (letters: string): string[] => letters.split(' ');
const TOP = row('ESC F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12');
const DIGITS = row('GRAVE N1 N2 N3 N4 N5 N6 N7 N8 N9 N0 MINUS EQUAL BSPC');
const BOTTOM = row('LCTRL LALT LGUI SPACE RGUI RALT RCTRL');
const palette = (name: string, upper: string, home: string, lower: string, digits = DIGITS) => ({
  name,
  rows: [TOP, digits, row(`TAB ${upper}`), row(`CAPS ${home} RET`), row(`LSHFT ${lower} RSHFT`), BOTTOM],
});
export const PALETTES = [
  palette('QWERTY', 'Q W E R T Y U I O P LBKT RBKT BSLH', 'A S D F G H J K L SEMI SQT', 'Z X C V B N M COMMA DOT FSLH'),
  palette('Dvorak', 'SQT COMMA DOT P Y F G C R L FSLH EQUAL BSLH', 'A O E U I D H T N S MINUS', 'SEMI Q J K X B M W V Z',
    row('GRAVE N1 N2 N3 N4 N5 N6 N7 N8 N9 N0 LBKT RBKT BSPC')),
  palette('Colemak', 'Q W F P G J L U Y SEMI LBKT RBKT BSLH', 'A R S T D H N E I O SQT', 'Z X C V B K M COMMA DOT FSLH'),
  palette('Colemak Mod-DH', 'Q W F P B J L U Y SEMI LBKT RBKT BSLH', 'A R S T G M N E I O SQT', 'X C D V Z K H COMMA DOT FSLH'),
] as const;

export type Replaceable = 'trans' | 'none' | 'kp';
/** Positions of the keys to replace; for `kp`, those that were never given a key. */
export const findReplaceable = (items: readonly Binding[], what: Replaceable): number[] =>
  items.flatMap(({ behavior, params, alias }, i) => (behavior === what && !alias && params.length === 0 ? [i] : []));
