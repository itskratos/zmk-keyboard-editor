import type { DtNode, KeymapDocument, SourceRange } from './types';

/** What a behavior parameter stands for, which decides how it is shown and edited. */
export type ParamKind =
  | 'keycode'
  | 'layer'
  | 'bluetooth'
  | 'underglow'
  | 'backlight'
  | 'output'
  | 'power'
  | 'mouse-button'
  | 'mouse-move'
  | 'mouse-scroll'
  | 'hsb'
  | 'raw';

export interface BehaviorInfo {
  readonly label: string;
  readonly name: string;
  readonly compatible: string;
  readonly params: readonly ParamKind[];
  /** Declared in the keymap file rather than built into ZMK. */
  readonly custom: boolean;
  /** For macros only used inside other macros. */
  readonly macroControl: boolean;
  /** Bound to an encoder rather than a key. */
  readonly sensor: boolean;
}

export interface BuiltinBehavior {
  readonly label: string;
  readonly compatible: string;
  readonly name: string | null;
  readonly cells: number;
  readonly sensor: boolean;
  /** Settings that ZMK gives it, as written there. */
  readonly settings: Readonly<Record<string, string | boolean | undefined>>;
}

/** Kinds that cover all cells of a behavior: a command and its optional value. */
export const COMMAND_KINDS: ReadonlySet<ParamKind> = new Set([
  'bluetooth',
  'underglow',
  'backlight',
  'output',
  'power',
]);

const PARAMS_BY_COMPATIBLE: Readonly<Record<string, readonly ParamKind[]>> = {
  'zmk,behavior-key-press': ['keycode'],
  'zmk,behavior-key-toggle': ['keycode'],
  'zmk,behavior-momentary-layer': ['layer'],
  'zmk,behavior-toggle-layer': ['layer'],
  'zmk,behavior-to-layer': ['layer'],
  'zmk,behavior-bluetooth': ['bluetooth'],
  'zmk,behavior-rgb-underglow': ['underglow'],
  'zmk,behavior-backlight': ['backlight'],
  'zmk,behavior-outputs': ['output'],
  'zmk,behavior-ext-power': ['power'],
  'zmk,behavior-mouse-key-press': ['mouse-button'],
};
const PARAMS_BY_LABEL: Readonly<Record<string, readonly ParamKind[]>> = {
  mt: ['keycode', 'keycode'],
  lt: ['layer', 'keycode'],
  sk: ['keycode'],
  sl: ['layer'],
  mmv: ['mouse-move'],
  msc: ['mouse-scroll'],
  inc_dec_kp: ['keycode', 'keycode'],
  inc_dec_cp: ['keycode', 'keycode'],
};
const NAMES: Readonly<Record<string, string>> = {
  mmv: 'Mouse Move',
  msc: 'Mouse Scroll',
  soft_off: 'Soft Off',
  inc_dec_kp: 'Key per direction',
  inc_dec_cp: 'Key per direction (old name)',
};

export interface CellText extends SourceRange {
  readonly text: string;
}

/** Split the contents of `<...>` groups into cells. Works on text without comments. */
export function splitCells(text: string, offset = 0): CellText[] {
  const cells: CellText[] = [];
  for (let i = 0; i < text.length; ) {
    if (/[\s<>,]/.test(text[i]!)) {
      i++;
      continue;
    }
    const start = i;
    let depth = 0;
    let quoted = false;
    for (; i < text.length; i++) {
      const char = text[i]!;
      if (char === '"') quoted = !quoted;
      if (quoted) continue;
      if (char === '(') depth++;
      else if (char === ')') depth--;
      else if (depth <= 0 && /[\s<>,]/.test(char)) break;
    }
    cells.push({ text: text.slice(start, i), start: offset + start, end: offset + i });
  }
  return cells;
}

const property = (node: DtNode, name: string): string | undefined =>
  node.properties.findLast((p) => p.name === name)?.value?.text;
const stringValue = (node: DtNode, name: string): string | undefined =>
  /"([^"]*)"/.exec(property(node, name) ?? '')?.[1];

/** Everything that can be bound to a key: ZMK's own behaviors and those in the file. */
export function resolveBehaviors(
  document: Pick<KeymapDocument, 'nodes'>,
  builtins: readonly BuiltinBehavior[],
): ReadonlyMap<string, BehaviorInfo> {
  const result = new Map<string, BehaviorInfo>();
  for (const { label, compatible, name, cells, sensor } of builtins) {
    result.set(label, {
      label,
      compatible,
      name: name ?? NAMES[label] ?? label,
      params: PARAMS_BY_LABEL[label] ?? PARAMS_BY_COMPATIBLE[compatible] ?? Array<ParamKind>(cells).fill('raw'),
      custom: false,
      macroControl: compatible.startsWith('zmk,macro-'),
      sensor,
    });
  }

  const nodes = new Map<string, DtNode>();
  for (const node of document.nodes) {
    // `&mt { ... }` only reconfigures; it is not a declaration.
    if (!stringValue(node, 'compatible')?.startsWith('zmk,behavior')) continue;
    for (const label of node.labels) nodes.set(label, node);
  }

  const resolving = new Set<string>();
  const paramsOf = (label: string): readonly ParamKind[] => {
    const node = nodes.get(label);
    if (!node) return result.get(label)?.params ?? [];
    if (resolving.has(label)) return [];
    resolving.add(label);
    const params = customParams(node, paramsOf);
    resolving.delete(label);
    return params;
  };
  for (const [label, node] of nodes) {
    result.set(label, {
      label,
      compatible: stringValue(node, 'compatible')!,
      name: stringValue(node, 'display-name') ?? node.name,
      params: paramsOf(label),
      custom: true,
      macroControl: false,
      sensor: property(node, '#sensor-binding-cells') !== undefined,
    });
  }
  return result;
}

function customParams(node: DtNode, paramsOf: (label: string) => readonly ParamKind[]): ParamKind[] {
  const compatible = stringValue(node, 'compatible')!;
  const cells = Number(/\d+/.exec(property(node, '#binding-cells') ?? property(node, '#sensor-binding-cells') ?? '')?.[0] ?? 0);
  const bindings = splitCells(property(node, 'bindings') ?? '').map((cell) => cell.text);
  const nested = bindings.filter((text) => text.startsWith('&')).map((text) => text.slice(1));
  const params = Array<ParamKind>(cells).fill('raw');
  const known = PARAMS_BY_COMPATIBLE[compatible];
  if (known) return [...known];
  if (/^zmk,behavior-(?:hold-tap|sticky-key|sensor-rotate-var)$/.test(compatible)) {
    return params.map((_, i) => {
      const inner = nested[i] === undefined ? undefined : paramsOf(nested[i])[0];
      const usable = inner && (compatible === 'zmk,behavior-sensor-rotate-var' || !COMMAND_KINDS.has(inner));
      return usable ? inner : 'raw';
    });
  }
  if (compatible.startsWith('zmk,behavior-macro')) {
    let pending: [from: number, to: number][] = [];
    for (let i = 0; i < bindings.length; i++) {
      const cell = bindings[i]!;
      const mapping = /^&macro_param_([12])to([12])$/.exec(cell);
      if (mapping) pending.push([Number(mapping[1]) - 1, Number(mapping[2]) - 1]);
      else if (cell.startsWith('&') && !cell.startsWith('&macro_') && pending.length > 0) {
        for (const [from, to] of pending) {
          const inner = paramsOf(cell.slice(1));
          const kind = bindings[i + 1] === 'RGB_COLOR_HSB_CMD' && to === 1 ? 'hsb' : inner[to];
          if (from < cells && params[from] === 'raw' && kind && !COMMAND_KINDS.has(kind)) params[from] = kind;
        }
        pending = [];
      }
    }
  }
  return params;
}
