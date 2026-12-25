/** How a setting (devicetree property) of a behavior is edited. */
export type SettingKind = 'number' | 'flag' | 'choice' | 'mods' | 'positions' | 'keycodes';

export interface SettingSpec {
  readonly name: string;
  readonly title: string;
  readonly kind: SettingKind;
  /** The firmware does not build without it. */
  readonly required?: boolean;
  /** What ZMK uses if it is not set. */
  readonly fallback?: string;
  readonly choices?: readonly (readonly [value: string, title: string])[];
}

export interface BehaviorType {
  readonly compatible: string;
  readonly title: string;
  readonly description: string;
  /** Parameters it takes in the keymap: `#binding-cells`, or `#sensor-binding-cells` for encoders. */
  readonly cells: number;
  readonly sensor?: boolean;
  /** `names` are behaviors without parameters (`<&kp>`), `full` are complete bindings. */
  readonly bindings?: {
    readonly kind: 'names' | 'full';
    readonly titles: readonly string[];
    /** More bindings than there are titles can be added. */
    readonly open?: boolean;
    readonly initial: readonly string[];
  };
  readonly settings: readonly SettingSpec[];
  /** Exists only as a built-in, so it can be reconfigured but not created. */
  readonly builtinOnly?: boolean;
}

const ms = (name: string, title: string, more: Partial<SettingSpec> = {}): SettingSpec => ({
  name,
  title: `${title} (ms)`,
  kind: 'number',
  ...more,
});
const flag = (name: string, title: string): SettingSpec => ({ name, title, kind: 'flag' });
const TOGGLE_MODE: SettingSpec = {
  name: 'toggle-mode',
  title: 'What it does',
  kind: 'choice',
  fallback: 'flip',
  choices: [
    ['flip', 'Switch between on and off'],
    ['on', 'Only turn on'],
    ['off', 'Only turn off'],
  ],
};
const LOCKING = flag('locking', 'Lock the layer, so that other layer keys do not turn it off');

export const BEHAVIOR_TYPES: readonly BehaviorType[] = [
  {
    compatible: 'zmk,behavior-hold-tap',
    title: 'Hold-tap',
    description: 'One action when held, another when tapped.',
    cells: 2,
    bindings: { kind: 'names', titles: ['Hold', 'Tap'], initial: ['&kp', '&kp'] },
    settings: [
      {
        name: 'flavor',
        title: 'When it counts as a hold',
        kind: 'choice',
        fallback: 'hold-preferred',
        choices: [
          ['hold-preferred', 'Held long enough, or another key is pressed'],
          ['balanced', 'Held long enough, or another key is pressed and released'],
          ['tap-preferred', 'Only when held long enough'],
          ['tap-unless-interrupted', 'Only when another key is pressed in time'],
        ],
      },
      ms('tapping-term-ms', 'Counts as held after', { required: true }),
      ms('quick-tap-ms', 'Tap again within this time to repeat the tap', { fallback: 'off' }),
      ms('require-prior-idle-ms', 'Always tap if another key was pressed within', { fallback: 'off' }),
      flag('retro-tap', 'Tap when released without pressing another key, even after a long hold'),
      flag('hold-while-undecided', 'Hold at once, before it is decided'),
      flag('hold-while-undecided-linger', 'Keep that hold until the tap is pressed'),
      { name: 'hold-trigger-key-positions', title: 'Only hold together with these keys', kind: 'positions' },
      flag('hold-trigger-on-release', 'Check those keys when they are released instead of pressed'),
    ],
  },
  {
    compatible: 'zmk,behavior-mod-morph',
    title: 'Mod-morph',
    description: 'A different action while a modifier is held.',
    cells: 0,
    bindings: { kind: 'full', titles: ['Normally', 'With a modifier'], initial: ['&kp BSPC', '&kp DEL'] },
    settings: [
      { name: 'mods', title: 'Modifiers that switch the action', kind: 'mods', required: true },
      { name: 'keep-mods', title: 'Modifiers still sent with the second action', kind: 'mods' },
    ],
  },
  {
    compatible: 'zmk,behavior-tap-dance',
    title: 'Tap dance',
    description: 'A different action for each number of taps.',
    cells: 0,
    bindings: { kind: 'full', titles: ['1 tap', '2 taps'], open: true, initial: ['&kp N1', '&kp N2'] },
    settings: [ms('tapping-term-ms', 'Tap again within', { fallback: '200' })],
  },
  {
    compatible: 'zmk,behavior-sticky-key',
    title: 'Sticky key',
    description: 'Stays active until the next key is pressed.',
    cells: 1,
    bindings: { kind: 'names', titles: ['Action'], initial: ['&kp'] },
    settings: [
      ms('release-after-ms', 'Release if no key follows within', { required: true }),
      flag('quick-release', 'Release when the next key is pressed instead of released'),
      flag('lazy', 'Only become active when the next key is pressed'),
      flag('ignore-modifiers', 'Stay active while modifiers are pressed'),
    ],
  },
  {
    compatible: 'zmk,behavior-sensor-rotate-var',
    title: 'Encoder, set per layer',
    description: 'For encoders: the values for each direction are chosen in the layer.',
    cells: 2,
    sensor: true,
    bindings: { kind: 'names', titles: ['Clockwise', 'Counterclockwise'], initial: ['&kp', '&kp'] },
    settings: [ms('tap-ms', 'Hold each tap for', { fallback: '5' })],
  },
  {
    compatible: 'zmk,behavior-sensor-rotate',
    title: 'Encoder, fixed actions',
    description: 'For encoders: always the same action for each direction.',
    cells: 0,
    sensor: true,
    bindings: { kind: 'full', titles: ['Clockwise', 'Counterclockwise'], initial: ['&kp C_VOL_UP', '&kp C_VOL_DN'] },
    settings: [ms('tap-ms', 'Hold each tap for', { fallback: '5' })],
  },
  {
    compatible: 'zmk,behavior-caps-word',
    title: 'Caps word',
    description: 'Capitalizes letters until another key is pressed.',
    cells: 0,
    settings: [
      { name: 'continue-list', title: 'Keys that do not end it, besides letters and numbers', kind: 'keycodes', required: true },
      { name: 'mods', title: 'Modifiers applied to letters', kind: 'mods', fallback: 'Left Shift' },
    ],
  },
  {
    compatible: 'zmk,behavior-key-toggle',
    title: 'Key toggle',
    description: 'Presses a key until it is used again.',
    cells: 1,
    settings: [TOGGLE_MODE],
  },
  {
    compatible: 'zmk,behavior-toggle-layer',
    title: 'Layer toggle',
    description: 'Turns a layer on or off.',
    cells: 1,
    settings: [TOGGLE_MODE, LOCKING],
  },
  {
    compatible: 'zmk,behavior-momentary-layer',
    title: 'Momentary layer',
    description: 'Turns a layer on while it is held.',
    cells: 1,
    settings: [LOCKING],
  },
  {
    compatible: 'zmk,behavior-soft-off',
    title: 'Soft off',
    description: 'Turns the keyboard off.',
    cells: 0,
    builtinOnly: true,
    settings: [
      ms('hold-time-ms', 'Has to be held for'),
      flag('split-peripheral-off-on-press', 'Turn the other half off on press'),
    ],
  },
  {
    compatible: 'zmk,behavior-input-two-axis',
    title: 'Mouse movement',
    description: 'Moves or scrolls with the mouse.',
    cells: 1,
    builtinOnly: true,
    settings: [
      ms('time-to-max-speed-ms', 'Time to reach full speed'),
      ms('delay-ms', 'Wait before moving'),
      ms('trigger-period-ms', 'Time between movements', { fallback: '16' }),
      { name: 'acceleration-exponent', title: 'Acceleration (0 is constant speed)', kind: 'number' },
    ],
  },
];

export const MACRO_COMPATIBLES = [
  'zmk,behavior-macro',
  'zmk,behavior-macro-one-param',
  'zmk,behavior-macro-two-param',
] as const;
export const MACRO_SETTINGS: readonly SettingSpec[] = [
  ms('wait-ms', 'Wait between steps', { fallback: '15' }),
  ms('tap-ms', 'Hold each tap for', { fallback: '30' }),
];

export const isMacro = (compatible: string): boolean => (MACRO_COMPATIBLES as readonly string[]).includes(compatible);
export const behaviorType = (compatible: string): BehaviorType | undefined =>
  BEHAVIOR_TYPES.find((type) => type.compatible === compatible);

const MODS = ['LCTL', 'LSFT', 'LALT', 'LGUI', 'RCTL', 'RSFT', 'RALT', 'RGUI'];
/** Read `<(MOD_LSFT|MOD_RSFT)>`; null if it is written in another way. */
export function parseMods(text: string): string[] | null {
  const inner = text.replace(/[<>()\s]/g, '');
  if (inner === '') return [];
  const mods = inner.split('|').map((part) => part.replace(/^MOD_/, ''));
  return /^[^<>]*<[^<>]*>\s*$/.test(text) && inner.split('|').every((part) => part.startsWith('MOD_')) && mods.every((mod) => MODS.includes(mod))
    ? mods
    : null;
}
export const formatMods = (mods: readonly string[]): string =>
  `<(${MODS.filter((mod) => mods.includes(mod)).map((mod) => `MOD_${mod}`).join('|')})>`;
