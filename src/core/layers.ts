import type { BehaviorInfo } from './behaviors';
import { applyEdits, type EditResult, failure, type Verify } from './edit';
import { findLayerReferences, type LayerReferences } from './layer-references';
import type { KeymapParser } from './parser';
import { contains } from './text';
import type { Binding, KeymapDocument, Layer, SourceRange, TextEdit } from './types';

export type Behaviors = ReadonlyMap<string, BehaviorInfo>;

/** ZMK keeps the active layers in 32 bits. */
export const MAX_LAYERS = 32;

const quote = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`;
const newlineOf = (source: string): string => (source.includes('\r\n') ? '\r\n' : '\n');
const lineStart = (source: string, offset: number): number => source.lastIndexOf('\n', offset - 1) + 1;
const indentAt = (source: string, offset: number): string =>
  /^[ \t]*/.exec(source.slice(lineStart(source, offset), offset))![0];

function badName(name: string): EditResult | null {
  if (name.trim() === '') return failure('invalid-result', 'Enter a layer name');
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001F]/.test(name) ? failure('invalid-result', 'The name contains invalid characters') : null;
}

/** Layer operations only make sense if every layer number is known. */
function checkStructure(document: KeymapDocument): EditResult | null {
  if (document.layers.length === 0) return failure('not-found', 'The keymap has no layers');
  return document.layers.some((layer) => layer.index === null)
    ? failure('read-only', 'The layer numbers in this file are uncertain, so layers cannot be added, moved or deleted')
    : null;
}

/** Change the name shown for a layer (`display-name`). The devicetree node keeps its name. */
export function renameLayer(
  parser: KeymapParser,
  document: KeymapDocument,
  position: number,
  name: string,
): EditResult {
  const layer = document.layers[position];
  if (!layer) return failure('not-found', `There is no layer ${position}`);
  if (!layer.editable) return failure('read-only', `Layer ${layer.name} is read-only`);
  const invalid = badName(name);
  if (invalid) return invalid;
  const { source } = document;
  const existing = document.nodes
    .filter((node) => layer.definitions.some(({ start }) => start === node.range.start))
    .flatMap((node) => node.properties)
    .filter((property) => property.name === 'display-name' || property.name === 'label')
    .toSorted((a, b) => Number(a.name === 'display-name') - Number(b.name === 'display-name'))
    .at(-1);
  let edit: TextEdit;
  if (existing?.value) {
    const text = existing.value.text;
    const start = existing.value.start + (text.length - text.trimStart().length);
    edit = { start, end: start + text.trim().length, newText: quote(name.trim()) };
  } else {
    const first = layer.definitions[0]!;
    const body = first.start + source.slice(first.start, first.end).indexOf('{') + 1;
    const property = layer.bindings?.range.start ?? body;
    const indent = contains(first, { start: property, end: property }) ? indentAt(source, property) : '';
    const ownLine = /^[ \t]*$/.test(source.slice(lineStart(source, property), property));
    edit = ownLine
      ? { start: property, end: property, newText: `display-name = ${quote(name.trim())};${newlineOf(source)}${indent}` }
      : { start: body, end: body, newText: ` display-name = ${quote(name.trim())};` };
  }
  return applyEdits(parser, document, [edit], (before, after) => {
    const renamed = after.layers[position];
    return after.layers.length === before.layers.length &&
      renamed?.displayName === name.trim() &&
      after.layers.every((l, i) => l.name === before.layers[i]!.name && sameBindings(l, before.layers[i]!))
      ? null
      : 'The layer could not be renamed safely';
  });
}

const bindingTexts = (layer: Layer): string[] =>
  [...(layer.bindings?.items ?? []), ...(layer.sensorBindings?.items ?? [])].map((item) => item.text);
const sameBindings = (a: Layer, b: Layer): boolean =>
  JSON.stringify(bindingTexts(a)) === JSON.stringify(bindingTexts(b));

/** A devicetree node name that no layer uses yet. */
function nodeName(document: KeymapDocument, name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(?=\d)/, 'layer_')
      .slice(0, 26) || 'layer';
  const taken = new Set(document.nodes.flatMap((node) => [node.name, ...node.labels]));
  let candidate = base;
  for (let i = 2; taken.has(candidate); i++) candidate = `${base}_${i}`;
  return candidate;
}

/** Write bindings in the same rows and columns as they have in `model`. */
function bindingGrid(source: string, items: readonly Binding[], indent: string, text: (b: Binding) => string): string {
  const rows = new Map<number, Binding[]>();
  for (const item of items) {
    const start = lineStart(source, item.range.start);
    rows.set(start, [...(rows.get(start) ?? []), item]);
  }
  const column = (item: Binding): number => {
    const before = source.slice(lineStart(source, item.range.start), item.range.start);
    // The first row may share its line with `bindings = <`.
    return before.replace(/^.*</, '').length;
  };
  const left = Math.min(...items.map(column));
  return [...rows.values()]
    .map((row) => {
      let line = '';
      for (const item of row) {
        const target = column(item) - left;
        line = line === '' ? ' '.repeat(target) : line.padEnd(Math.max(target, line.length + 1));
        line += text(item);
      }
      return indent + line;
    })
    .join(newlineOf(source));
}

/**
 * Add a layer after the last one, so no layer number changes. The new layer is
 * transparent, or a copy of the layer at `copyFrom`.
 */
export function addLayer(
  parser: KeymapParser,
  document: KeymapDocument,
  name: string,
  copyFrom?: number,
): EditResult {
  const invalid = badName(name) ?? checkStructure(document);
  if (invalid) return invalid;
  if (document.layers.length >= MAX_LAYERS) {
    return failure('invalid-result', `ZMK supports at most ${MAX_LAYERS} layers`);
  }
  const model = document.layers[copyFrom ?? 0];
  if (!model) return failure('not-found', `There is no layer ${copyFrom}`);
  if (!model.bindings?.certain || model.bindings.items.length === 0) {
    return failure('read-only', `The keys of layer ${model.name} are not known`);
  }
  const { source } = document;
  const eol = newlineOf(source);
  const lastLayer = document.layers.at(-1)!;
  const last = blockOf(document, lastLayer);
  const indent = indentAt(source, lastLayer.definitions[0]!.start);
  const modelIndent = indentAt(source, model.definitions[0]!.start);
  const propertyIndent = indentAt(source, model.bindings.range.start);
  const unit =
    propertyIndent.startsWith(modelIndent) && propertyIndent.length > modelIndent.length
      ? propertyIndent.slice(modelIndent.length)
      : '    ';
  const inner = indent + unit;
  const id = nodeName(document, name);
  const copy = copyFrom !== undefined;
  const lines = [
    `${indent}${id} {`,
    `${inner}display-name = ${quote(name.trim())};`,
    `${inner}bindings = <`,
    bindingGrid(source, model.bindings.items, inner, (item) => (copy ? item.text : '&trans')),
    `${inner}>;`,
  ];
  if (copy && model.sensorBindings) {
    lines.push(`${inner}sensor-bindings = <${model.sensorBindings.items.map((item) => item.text).join(' ')}>;`);
  }
  lines.push(`${indent}};`);
  const edit = { start: last.end, end: last.end, newText: `${eol}${eol}${lines.join(eol)}` };
  const expected = copy ? bindingTexts(model) : model.bindings.items.map(() => '&trans');
  return applyEdits(parser, document, [edit], (before, after) => {
    const added = after.layers.at(-1)!;
    return after.layers.length === before.layers.length + 1 &&
      before.layers.every((l, i) => l.name === after.layers[i]!.name && sameBindings(l, after.layers[i]!)) &&
      added.name === id &&
      added.editable &&
      added.index === before.layers.length &&
      JSON.stringify(bindingTexts(added)) === JSON.stringify(expected)
      ? null
      : 'The layer could not be added safely';
  });
}

/** Edits that make every reference follow its layer, or a reason why that is impossible. */
function renumberEdits(
  document: KeymapDocument,
  { references, defines, blockers }: LayerReferences,
  renumber: (index: number) => number,
): TextEdit[] | string {
  const count = document.layers.length;
  const next = (value: number): number => (value < count ? renumber(value) : value);
  if (!document.layers.some((_, i) => renumber(i) !== i)) return [];
  if (blockers.length > 0) return blockers.join('. ');
  const edits: TextEdit[] = [];
  for (const { start, end, value, define } of references) {
    if (!define && next(value) !== value) edits.push({ start, end, newText: String(next(value)) });
  }
  for (const define of defines) {
    const value = Number(/\d+/.exec(define.value)![0]);
    if (next(value) === value) continue;
    const text = document.source.slice(define.range.start, define.range.end);
    const after = text.indexOf(define.name) + define.name.length;
    const number = /\d+/.exec(text.slice(after));
    if (!number || Number(number[0]) !== value) return `The value of ${define.name} cannot be changed safely`;
    const start = define.range.start + after + number.index;
    edits.push({ start, end: start + number[0].length, newText: String(next(value)) });
  }
  return edits;
}

/** Check that every reference still means the same layer as before. */
const referencesFollow =
  (behaviors: Behaviors, before: readonly number[], renumber: (index: number) => number): Verify =>
  (_, after) => {
    const actual = findLayerReferences(after, behaviors).references.map(({ value }) => value);
    const expected = before.map((value) => renumber(value));
    // Moving a layer also moves the references inside it.
    const sorted = (values: readonly number[]): string => JSON.stringify(values.toSorted((a, b) => a - b));
    return sorted(actual) === sorted(expected) ? null : 'Not every reference to a layer could be updated';
  };

/** The layer node plus comments that belong to it: directly above, or behind it on the same line. */
function blockOf(document: KeymapDocument, layer: Layer): SourceRange {
  const { source } = document;
  let { start, end } = layer.definitions[0]!;
  for (const comment of document.comments.toReversed()) {
    if (comment.end > start) continue;
    const between = source.slice(comment.end, start);
    const ownLine = /^[ \t]*$/.test(source.slice(lineStart(source, comment.start), comment.start));
    if (!ownLine || !/^[ \t]*(?:\r?\n)?[ \t]*$/.test(between)) break;
    start = comment.start;
  }
  const trailing = document.comments.find((comment) => comment.start >= end);
  if (trailing && /^[ \t]*$/.test(source.slice(end, trailing.start))) end = trailing.end;
  return { start, end };
}

/** Move a layer to another position. References to all affected layers are updated. */
export function moveLayer(
  parser: KeymapParser,
  document: KeymapDocument,
  behaviors: Behaviors,
  from: number,
  to: number,
): EditResult {
  const invalid = checkStructure(document);
  if (invalid) return invalid;
  const order = document.layers.map((_, i) => i);
  if (!(from in order) || !(to in order)) return failure('not-found', 'There is no such layer');
  order.splice(to, 0, ...order.splice(from, 1));
  const renumber = (index: number): number => {
    const position = order.indexOf(index);
    return position === -1 ? index : position;
  };

  const references = findLayerReferences(document, behaviors);
  const edits = renumberEdits(document, references, renumber);
  if (typeof edits === 'string') return failure('read-only', `Layers cannot be reordered: ${edits}`);
  const numbered = applyEdits(parser, document, edits);
  if (!numbered.ok) return numbered;

  const { document: middle } = numbered;
  const blocks = middle.layers.map((layer) => blockOf(middle, layer));
  const texts = blocks.map(({ start, end }) => middle.source.slice(start, end));
  // A `//` comment must stay the last thing on its line.
  const moves = blocks.flatMap((block, i) =>
    order[i] === i ? [] : [{ ...block, newText: texts[order[i]!]! }],
  );
  const result = applyEdits(parser, middle, moves, (before, after) => {
    const same =
      after.layers.length === before.layers.length &&
      after.layers.every((layer, i) => {
        const old = before.layers[order[i]!]!;
        return layer.name === old.name && layer.index === i && sameBindings(layer, old);
      });
    if (!same) return 'The layers could not be reordered safely';
    return referencesFollow(behaviors, references.references.map((r) => r.value), renumber)(before, after);
  });
  return result.ok ? { ...result, edits: [] } : result;
}

export interface LayerUse {
  readonly layer: number;
  readonly binding: number;
  /** What the key becomes if the layer is deleted. */
  readonly replacement: string;
}

export interface DeletionPlan {
  /** Keys on other layers that lead to the deleted layer. */
  readonly uses: readonly LayerUse[];
  readonly cautions: readonly string[];
  /** Set if the layer cannot be deleted. */
  readonly blocked: string | null;
}

/** Find out what deleting a layer would affect, to show before doing it. */
export function planLayerDeletion(document: KeymapDocument, behaviors: Behaviors, position: number): DeletionPlan {
  const plan = (blocked: string | null, uses: LayerUse[] = [], cautions: readonly string[] = []): DeletionPlan => ({
    blocked,
    uses,
    cautions,
  });
  const invalid = checkStructure(document);
  if (invalid && !invalid.ok) return plan(invalid.error.message);
  const layer = document.layers[position];
  if (!layer) return plan('There is no such layer');
  if (document.layers.length === 1) return plan('The only layer cannot be deleted');
  if (layer.definitions.length > 1) return plan('This layer is defined in several places');
  const { references, blockers, cautions } = findLayerReferences(document, behaviors);
  if (blockers.length > 0) return plan(blockers.join('. '));

  const uses: LayerUse[] = [];
  for (const reference of references) {
    if (reference.value !== position || contains(layer.definitions[0]!, reference)) continue;
    let found = false;
    for (const [layerIndex, other] of document.layers.entries()) {
      const binding = other.bindings?.items.findIndex((item) => contains(item.range, reference)) ?? -1;
      if (binding === -1) continue;
      const item = other.bindings!.items[binding]!;
      const tap = item.behavior === 'lt' && item.params[1] ? `&kp ${item.params[1].text}` : '&none';
      uses.push({ layer: layerIndex, binding, replacement: tap });
      found = true;
    }
    if (!found) {
      const line = document.source.slice(0, reference.start).split('\n').length;
      return plan(`Line ${line} (a combo, macro, conditional layer or encoder) still uses this layer. Change that first`);
    }
  }
  return plan(null, uses, cautions);
}

/** Delete a layer, replace keys that lead to it, and renumber references to later layers. */
export function deleteLayer(
  parser: KeymapParser,
  document: KeymapDocument,
  behaviors: Behaviors,
  position: number,
): EditResult {
  const plan = planLayerDeletion(document, behaviors, position);
  if (plan.blocked !== null) return failure('read-only', plan.blocked);
  const layer = document.layers[position]!;
  const { source } = document;
  const { references, defines } = findLayerReferences(document, behaviors);

  const block = blockOf(document, layer);
  // Take the rest of the line and one blank line with it.
  const start = /^[ \t]*$/.test(source.slice(lineStart(source, block.start), block.start))
    ? lineStart(source, block.start)
    : block.start;
  const end = block.end + /^[ \t]*(?:\r?\n(?:[ \t]*\r?\n)?)?/.exec(source.slice(block.end))![0].length;
  const removed: TextEdit[] = [{ start, end, newText: '' }];
  for (const { layer: other, binding, replacement } of plan.uses) {
    removed.push({ ...document.layers[other]!.bindings!.items[binding]!.range, newText: replacement });
  }
  // Its #define is unused now, and would silently name the next layer.
  for (const define of defines) {
    if (Number(/\d+/.exec(define.value)![0]) !== position) continue;
    const from = lineStart(source, define.range.start);
    const to = source.indexOf('\n', define.range.end);
    removed.push({ start: from, end: to === -1 ? source.length : to + 1, newText: '' });
  }

  const renumber = (index: number): number => (index > position ? index - 1 : index);
  const kept = references.filter((r) => !removed.some((edit) => contains(edit, r)));
  const numbering = renumberEdits(
    document,
    {
      references: kept,
      defines: defines.filter((d) => !removed.some((edit) => contains(edit, d.range))),
      blockers: [],
      cautions: [],
    },
    renumber,
  );
  if (typeof numbering === 'string') return failure('read-only', numbering);
  return applyEdits(parser, document, [...removed, ...numbering], (before, after) => {
    const rest = before.layers.filter((_, i) => i !== position);
    const same =
      after.layers.length === rest.length &&
      after.layers.every(
        (l, i) => l.name === rest[i]!.name && l.index === i && l.bindings?.items.length === rest[i]!.bindings?.items.length,
      );
    if (!same) return 'The layer could not be deleted safely';
    return referencesFollow(behaviors, kept.map((r) => r.value), (v) =>
      v < before.layers.length ? renumber(v) : v,
    )(before, after);
  });
}
