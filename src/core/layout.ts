/** Key shapes in key units, following QMK's `info.json`: rotation in degrees around (rx, ry). */
export interface KeyShape {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
  readonly rx: number;
  readonly ry: number;
}

export interface Layout {
  readonly name: string;
  readonly keys: readonly KeyShape[];
}

export interface LabelledLayout extends Layout {
  /** Devicetree label or node name. */
  readonly id: string;
}

const stripComments = (text: string): string => text.replace(/\/\*[^]*?\*\/|\/\/.*$/gm, ' ');

/** A rotation origin of 0,0 means the key's own corner, as in ZMK Studio. */
export const makeKey = (x: number, y: number, w = 1, h = 1, r = 0, rx = 0, ry = 0): KeyShape => ({
  x,
  y,
  w,
  h,
  r,
  rx: rx || x,
  ry: ry || y,
});

interface NodeText {
  readonly id: string;
  readonly body: string;
}

/** Innermost nodes with the given `compatible`. Expects comments to be removed. */
function nodesWithCompatible(text: string, compatible: string): NodeText[] {
  const found: NodeText[] = [];
  const header = /(?:([\w]+)\s*:\s*)?([\w,.+-]+|&\w+)\s*\{/g;
  for (let match = header.exec(text); match; match = header.exec(text)) {
    const start = header.lastIndex;
    let depth = 1;
    let end = start;
    while (end < text.length && depth > 0) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}') depth--;
      end++;
    }
    const body = text.slice(start, end - 1);
    const own = body.replace(/[\w,.+-]+\s*\{[^]*\}/, '');
    if (own.includes(`"${compatible}"`)) found.push({ id: match[1] ?? match[2]!, body });
  }
  return found;
}

/** `zmk,physical-layout` nodes in devicetree source. */
export function parsePhysicalLayouts(source: string): LabelledLayout[] {
  return nodesWithCompatible(stripComments(source), 'zmk,physical-layout').flatMap(({ id, body }) => {
    const keys = [...body.matchAll(/&key_physical_attrs((?:\s+(?:-?\d+|\(\s*-?\d+\s*\))){7})/g)].map((match) => {
      const [w, h, x, y, r, rx, ry] = [...match[1]!.matchAll(/-?\d+/g)].map((n) => Number(n[0]) / 100);
      return makeKey(x!, y!, w, h, r, rx, ry);
    });
    const declared = body.match(/&key_physical_attrs/g)?.length ?? 0;
    // Never return a layout with keys missing: every later key would shift.
    if (keys.length === 0 || keys.length !== declared) return [];
    return [{ id, name: /display-name\s*=\s*"([^"]*)"/.exec(body)?.[1] ?? id, keys }];
  });
}

/** Rough layouts from the electrical matrix, for keyboards without a physical layout. */
export function parseMatrixTransforms(source: string): LabelledLayout[] {
  return nodesWithCompatible(stripComments(source), 'zmk,matrix-transform').flatMap(({ id, body }) => {
    const map = /\bmap\s*=([^;]*);/.exec(body)?.[1] ?? '';
    const cells = [...map.matchAll(/RC\(\s*(\d+)\s*,\s*(\d+)\s*\)/g)];
    if (cells.length === 0 || map.match(/[A-Za-z_]\w*/g)!.length !== cells.length) return [];
    return [{ id, name: 'From key matrix', keys: cells.map(([, row, column]) => makeKey(Number(column), Number(row))) }];
  });
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** QMK-style `info.json`, as used by the original Keymap Editor. Throws a readable error. */
export function parseInfoJson(source: string): LabelledLayout[] {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('This is not valid JSON');
  }
  const layouts = (data as { layouts?: unknown } | null)?.layouts;
  if (typeof layouts !== 'object' || layouts === null) throw new Error('The file has no "layouts"');
  const result = Object.entries(layouts).map(([id, value]): LabelledLayout => {
    const list: unknown = Array.isArray(value) ? value : (value as { layout?: unknown } | null)?.layout;
    if (!Array.isArray(list) || list.length === 0) throw new Error(`Layout "${id}" has no keys`);
    const keys = list.map((key: Record<string, unknown> | null, i) => {
      if (!key || !isNumber(key.x) || !isNumber(key.y)) {
        throw new Error(`Key ${i} of layout "${id}" has no x and y position`);
      }
      const number = (name: string, fallback: number): number => {
        const v = key[name];
        return isNumber(v) ? v : fallback;
      };
      const { x, y } = key;
      return {
        x,
        y,
        w: number('w', number('u', 1)),
        h: number('h', 1),
        r: number('r', 0),
        rx: number('rx', x),
        ry: number('ry', y),
      };
    });
    return { id, name: id, keys };
  });
  if (result.length === 0) throw new Error('The file has no layouts');
  return result;
}

/** Read layouts from a file the user picked, by content. Throws a readable error. */
export function parseLayoutFile(source: string): LabelledLayout[] {
  if (/^[\s\uFEFF]*\{/.test(source)) return parseInfoJson(source.replace(/^\uFEFF/, ''));
  const physical = parsePhysicalLayouts(source);
  const layouts = physical.length > 0 ? physical : parseMatrixTransforms(source);
  if (layouts.length === 0) throw new Error('No physical layout or matrix transform was found in this file');
  return layouts;
}

/** Last resort: arrange keys the way the bindings are arranged in the keymap's text. */
export function layoutFromText(positions: readonly { line: number; column: number }[]): Layout {
  const rows = new Map<number, number[]>();
  for (const { line, column } of positions) rows.set(line, [...(rows.get(line) ?? []), column]);
  const lines = [...rows.values()];
  const longest = Math.max(0, ...lines.map((row) => row.length));
  const left = Math.min(...lines.map((row) => row[0]!));
  const widest = Math.max(...lines.filter((row) => row.length === longest).map((row) => row.at(-1)! - left));
  const pitch = longest > 1 ? widest / (longest - 1) : 1;
  const wrap = 14;
  const keys: KeyShape[] = [];
  let y = 0;
  for (const row of lines) {
    let next = 0;
    if (row.length > wrap && lines.length === 1) {
      row.forEach((_, i) => keys.push(makeKey(i % wrap, Math.floor(i / wrap))));
      continue;
    }
    for (const column of row) {
      const x = Math.max(next, Math.round((column - left) / pitch));
      keys.push(makeKey(x, y));
      next = x + 1;
    }
    y++;
  }
  return { name: 'From keymap text', keys };
}
