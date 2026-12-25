import { type CellText, splitCells } from './behaviors';
import { applyEdits, type EditResult, failure, type Verify } from './edit';
import type { KeymapParser } from './parser';
import { blockOf, freeName, indentAt, isBlankBefore, lineStart, newlineOf } from './source-format';
import { contains, overlaps } from './text';
import type { DtNode, DtProperty, KeymapDocument, SourceRange, TextEdit } from './types';

/** A new property value: source text after `=`, true for a boolean, null to remove it. */
export type PropertyChanges = Readonly<Record<string, string | true | null>>;

interface Entry {
  /** Position in `KeymapDocument.nodes`. */
  readonly node: number;
  readonly name: string;
  /** Why it cannot be edited, or null. */
  readonly readOnly: string | null;
}

/** One number in a devicetree array, which may be written as a name. */
export interface NumberCell {
  readonly text: string;
  readonly value: number | null;
}

export interface Combo extends Entry {
  readonly keyPositions: readonly NumberCell[];
  readonly binding: LooseBinding;
  /** Layers it is limited to, as written. Empty means every layer. */
  readonly layers: readonly string[];
  readonly timeoutMs: string | null;
  readonly requirePriorIdleMs: string | null;
  readonly slowRelease: boolean;
}

export interface ConditionalLayer extends Entry {
  readonly ifLayers: readonly string[];
  readonly thenLayer: string;
}

/** A binding outside of a layer. */
export interface LooseBinding {
  readonly text: string;
  readonly behavior: string;
  readonly params: readonly { readonly text: string }[];
  readonly alias?: { readonly name: string; readonly definedAs: string };
}

export type EntryKind = 'combo' | 'conditional-layer' | 'behavior' | 'macro';

interface Container {
  /** Null if ZMK does not care where the entries are, only the name matters then. */
  readonly compatible: string | null;
  readonly name: string;
  readonly required: readonly string[];
  readonly what: string;
}

const CONTAINERS: Record<EntryKind, Container> = {
  combo: {
    compatible: 'zmk,combos',
    name: 'combos',
    required: ['key-positions', 'bindings'],
    what: 'combo',
  },
  'conditional-layer': {
    compatible: 'zmk,conditional-layers',
    name: 'conditional_layers',
    required: ['if-layers', 'then-layer'],
    what: 'conditional layer',
  },
  behavior: { compatible: null, name: 'behaviors', required: [], what: 'behavior' },
  macro: { compatible: null, name: 'macros', required: [], what: 'macro' },
};

export const propertyOf = (node: DtNode, name: string): DtProperty | undefined =>
  node.properties.findLast((property) => property.name === name);
const cellsOf = (node: DtNode, name: string): CellText[] => {
  const value = propertyOf(node, name)?.value;
  return value ? splitCells(value.text, value.start) : [];
};
const hasCompatible = (node: DtNode, compatible: string): boolean =>
  propertyOf(node, 'compatible')?.value?.text.includes(`"${compatible}"`) ?? false;

/** Nodes that make up the container; it can be written in several places. */
function containersOf(document: KeymapDocument, kind: EntryKind): number[] {
  const { nodes } = document;
  const inRoot = (node: DtNode): boolean => node.parent !== null && nodes[node.parent]!.name === '/';
  const { compatible, name } = CONTAINERS[kind];
  const names = new Set(
    compatible === null ? [name] : nodes.filter((n) => inRoot(n) && hasCompatible(n, compatible)).map((n) => n.name),
  );
  return nodes.flatMap((node, i) => (inRoot(node) && names.has(node.name) ? [i] : []));
}

/** Code that is not understood but looks like it holds entries of this kind. */
const HINTS: Record<EntryKind, RegExp> = {
  combo: /zmk,combos|combo/i,
  'conditional-layer': /zmk,conditional-layers/,
  behavior: /zmk,behavior-(?!macro)|ZMK_(?:BEHAVIOR|HOLD_TAP|MOD_MORPH|TAP_DANCE|STICKY_KEY)/,
  macro: /zmk,behavior-macro|ZMK_MACRO/,
};

function hiddenEntries(document: KeymapDocument, kind: EntryKind): boolean {
  const { nodes, source, protectedRanges, layers } = document;
  const containers = containersOf(document, kind).map((i) => nodes[i]!.range);
  const layerRanges = layers.flatMap((layer) => layer.definitions);
  return protectedRanges.some(
    (range) =>
      !layerRanges.some((layer) => contains(layer, range)) &&
      (containers.some((container) => contains(container, range)) ||
        HINTS[kind].test(source.slice(range.start, range.end))),
  );
}

function readEntries(document: KeymapDocument, kind: EntryKind): (Entry & { source: DtNode })[] {
  const { nodes } = document;
  const containers = containersOf(document, kind);
  const several = new Set(containers.map((i) => nodes[i]!.name)).size > 1;
  const children = nodes.flatMap((node, i) =>
    node.parent !== null && containers.includes(node.parent) ? [{ node, i }] : [],
  );
  return children.map(({ node, i }) => {
    const { what, required } = CONTAINERS[kind];
    const has = (name: string): boolean => (propertyOf(node, name)?.value?.text.trim() ?? '') !== '';
    const missing = required.find((name) => !has(name));
    const readOnly = several
      ? `The file has several ${what} sections, and ZMK only uses one of them`
      : (readOnlyReason(document, i, children.map((child) => child.i)) ??
        (missing === undefined ? null : `It has no "${missing}"`));
    return { node: i, name: node.name, readOnly, source: node };
  });
}

/** Why a node cannot be edited safely. `siblings` are nodes that are the same one if the names match. */
export function readOnlyReason(document: KeymapDocument, position: number, siblings: readonly number[]): string | null {
  const { nodes, protectedRanges, directives } = document;
  const node = nodes[position]!;
  if (protectedRanges.some((range) => overlaps(range, node.range))) return 'It depends on code that cannot be edited here';
  if (directives.some((range) => overlaps(range, node.range))) return 'It contains a preprocessor directive';
  const twice =
    siblings.some((i) => i !== position && nodes[i]!.name === node.name) ||
    nodes.some((other) => node.labels.some((label) => other.name === `&${label}`));
  return twice ? 'It is defined in several places' : null;
}

function numberCell(document: KeymapDocument, { text }: CellText): NumberCell {
  if (/^\d+$/.test(text)) return { text, value: Number(text) };
  const matching = document.defines.filter((define) => define.name === text);
  const value = matching.length === 1 && !matching[0]!.conditional ? matching[0]!.value : '';
  return { text, value: /^\d+$/.test(value) ? Number(value) : null };
}

/** Numbers of a property value such as `<1 2 THUMB>`. */
export const numberCells = (document: KeymapDocument, text: string): NumberCell[] =>
  splitCells(text).map((cell) => numberCell(document, cell));

export function parseLooseBinding(document: KeymapDocument, text: string): LooseBinding | null {
  const [first, ...rest] = splitCells(text);
  if (!first || rest.some((cell) => cell.text.startsWith('&'))) return null;
  const whole = [first, ...rest].map((cell) => cell.text).join(' ');
  if (first.text.startsWith('&')) {
    return { text: whole, behavior: first.text.slice(1), params: rest.map((cell) => ({ text: cell.text })) };
  }
  const definedAs = document.defines.find((define) => define.name === first.text)?.value;
  const behavior = /^&(\w+)/.exec(definedAs ?? '')?.[1];
  // A name that is defined elsewhere can still be shown and replaced.
  return { text: whole, behavior: behavior ?? '', params: [], alias: { name: whole, definedAs: definedAs ?? '' } };
}

const NOTHING: LooseBinding = { text: '', behavior: '', params: [] };

export function readCombos(document: KeymapDocument): Combo[] {
  return readEntries(document, 'combo').map(({ source: node, ...entry }) => {
    const value = propertyOf(node, 'bindings')?.value?.text ?? '';
    const binding = parseLooseBinding(document, value);
    return {
      ...entry,
      readOnly: entry.readOnly ?? (binding ? null : 'It has more than one binding'),
      keyPositions: cellsOf(node, 'key-positions').map((cell) => numberCell(document, cell)),
      binding: binding ?? { ...NOTHING, text: value.trim() },
      layers: cellsOf(node, 'layers').map((cell) => cell.text),
      timeoutMs: cellsOf(node, 'timeout-ms')[0]?.text ?? null,
      requirePriorIdleMs: cellsOf(node, 'require-prior-idle-ms')[0]?.text ?? null,
      slowRelease: propertyOf(node, 'slow-release') !== undefined,
    };
  });
}

export function readConditionalLayers(document: KeymapDocument): ConditionalLayer[] {
  return readEntries(document, 'conditional-layer').map(({ source: node, ...entry }) => {
    const target = cellsOf(node, 'then-layer');
    return {
      ...entry,
      readOnly: entry.readOnly ?? (target.length === 1 ? null : 'It does not have exactly one target layer'),
      ifLayers: cellsOf(node, 'if-layers').map((cell) => cell.text),
      thenLayer: target[0]?.text ?? '',
    };
  });
}

/** Whether the list may be incomplete because of macros or conditional code. */
export const mayHideEntries = hiddenEntries;

// --- Editing ----------------------------------------------------------------------

export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** Everything about the nodes that an edit elsewhere must leave alone. */
export const describeNode = (nodes: readonly DtNode[], node: DtNode, ignore: readonly string[] = []): string =>
  JSON.stringify([
    node.name,
    node.labels,
    node.parent === null ? null : nodes[node.parent]!.name,
    node.properties
      .filter((property) => !ignore.includes(property.name))
      .map(({ name, value }) => [name, value && squash(value.text)]),
  ]);

/** Check a changed node, and that every other node is the same as before. */
export function onlyNodeChanged(
  position: number,
  name: string,
  changes: PropertyChanges,
  alsoIgnore: readonly string[] = [],
): Verify {
  const ignore = [...Object.keys(changes), ...alsoIgnore];
  return (before, after) => {
    if (before.nodes.length !== after.nodes.length) return 'The edit changes the structure of the file';
    for (const [i, old] of before.nodes.entries()) {
      const now = after.nodes[i]!;
      const expected = i === position ? { ...old, name } : old;
      const skip = i === position ? ignore : [];
      if (describeNode(before.nodes, expected, skip) !== describeNode(after.nodes, { ...now, parent: old.parent === null ? null : now.parent }, skip)) {
        // Children of a renamed node report its new name as their parent.
        if (!(old.parent === position && name !== before.nodes[position]!.name)) return 'The edit changes something else';
      }
    }
    return checkValues(after.nodes[position]!, changes);
  };
}

export function checkValues(node: DtNode, changes: PropertyChanges): string | null {
  for (const [name, wanted] of Object.entries(changes)) {
    const found = node.properties.filter((property) => property.name === name);
    const last = found.at(-1);
    const ok =
      wanted === null
        ? found.length === 0
        : wanted === true
          ? last !== undefined && last.value === null
          : last?.value !== undefined && last.value !== null && squash(last.value.text) === squash(wanted);
    if (!ok) return `The value of "${name}" is not valid`;
  }
  return null;
}

/** Text that cannot end the property early: numbers, bindings and names, or a single string. */
export const plain = (value: string): boolean =>
  /^"[^"\\\r\n]*"$/.test(value) || !/[;{}#"]|\/\/|\/\*/.test(value);

/** Set, add and remove properties of one node, touching only those properties. */
export function setProperties(
  parser: KeymapParser,
  document: KeymapDocument,
  position: number,
  changes: PropertyChanges,
  newName?: string,
): EditResult {
  const node = document.nodes[position];
  if (!node) return failure('not-found', 'There is no such node');
  const { source } = document;
  const preserved = [...document.comments, ...document.directives];
  const edits: TextEdit[] = [];
  const additions: string[] = [];
  const applied: Record<string, string | true | null> = {};

  for (const [name, wanted] of Object.entries(changes)) {
    if (typeof wanted === 'string' && !plain(wanted)) return failure('invalid-result', `The value of "${name}" is not valid`);
    const existing = node.properties.filter((property) => property.name === name);
    const last = existing.at(-1);
    if (wanted === null) {
      if (!last) continue;
      for (const { range } of existing) edits.push({ ...removalRange(source, node, range), newText: '' });
    } else if (!last) {
      additions.push(wanted === true ? `${name};` : `${name} = ${wanted};`);
    } else if (wanted === true) {
      continue;
    } else {
      if (!last.value) return failure('invalid-result', `"${name}" has no value to change`);
      const { text } = last.value;
      if (squash(text) === squash(wanted)) continue;
      const start = last.value.start + (text.length - text.trimStart().length);
      const range = { start, end: start + text.trim().length };
      if (preserved.some((other) => overlaps(other, range))) {
        return failure('comment-in-parameter', `"${name}" contains a comment that the change would delete`);
      }
      edits.push({ ...range, newText: wanted });
    }
    applied[name] = wanted;
  }
  for (const edit of edits) {
    if (edit.newText === '' && preserved.some((other) => overlaps(other, edit))) {
      return failure('comment-in-parameter', 'A setting contains a comment that the change would delete');
    }
  }
  if (additions.length > 0) edits.push(additionEdit(document, node, additions));
  const name = newName ?? node.name;
  if (name !== node.name) {
    const range = nameRange(source, node);
    if (!range) return failure('invalid-result', 'This cannot be renamed');
    edits.push({ ...range, newText: name });
  }
  if (edits.length === 0) return { ok: true, document, edits: [] };
  return applyEdits(parser, document, edits, onlyNodeChanged(position, name, applied));
}

function nameRange(source: string, node: DtNode): SourceRange | null {
  const header = /^(?:\w+\s*:\s*)*/.exec(source.slice(node.range.start, node.range.end))![0].length;
  const start = node.range.start + header;
  const end = start + node.name.length;
  return source.slice(start, end) === node.name ? { start, end } : null;
}

/** The property plus its line, or the space before it if it shares a line. */
export function removalRange(source: string, node: DtNode, range: SourceRange): SourceRange {
  const start = lineStart(source, range.start);
  const after = /^[ \t]*\r?\n/.exec(source.slice(range.end))?.[0].length;
  if (isBlankBefore(source, range.start) && after !== undefined && start > node.range.start) {
    return { start, end: range.end + after };
  }
  const space = /[ \t]*$/.exec(source.slice(node.range.start, range.start))![0].length;
  return { start: range.start - space, end: range.end };
}

/** Add properties after the last one, following the way the node is written. */
function additionEdit({ source }: KeymapDocument, node: DtNode, additions: readonly string[]): TextEdit {
  const last = node.properties.at(-1);
  if (!last) {
    const at = node.range.start + source.slice(node.range.start).indexOf('{') + 1;
    const multiline = /^[ \t]*\r?\n/.test(source.slice(at));
    const before = multiline ? `${newlineOf(source)}${indentAt(source, node.range.start)}    ` : ' ';
    return { start: at, end: at, newText: additions.map((text) => before + text).join('') };
  }
  const separator = isBlankBefore(source, last.range.start)
    ? newlineOf(source) + indentAt(source, last.range.start)
    : ' ';
  return { start: last.range.end, end: last.range.end, newText: additions.map((text) => separator + text).join('') };
}

/** Add an entry at the end of its container, creating the container if there is none. */
export function addEntry(
  parser: KeymapParser,
  document: KeymapDocument,
  kind: EntryKind,
  name: string,
  properties: Readonly<Record<string, string | true>>,
  label?: string,
): EditResult {
  const { source, nodes } = document;
  const { compatible, name: containerName, what } = CONTAINERS[kind];
  for (const [key, value] of Object.entries(properties)) {
    if (value !== true && !plain(value)) return failure('invalid-result', `The value of "${key}" is not valid`);
  }
  const containers = containersOf(document, kind);
  if (label !== undefined && (!/^[A-Za-z_]\w*$/.test(label) || nodes.some((n) => n.labels.includes(label)))) {
    return failure('invalid-result', `The name ${label} is not valid or already used`);
  }
  if (new Set(containers.map((i) => nodes[i]!.name)).size > 1) {
    return failure('read-only', `The file has several ${what} sections, and ZMK only uses one of them`);
  }
  if (compatible !== null && containers.length === 0 && hiddenEntries(document, kind)) {
    return failure('read-only', `The file seems to define its ${what}s in code that cannot be edited here`);
  }
  const eol = newlineOf(source);
  const id = freeName(document, name, what.replace(' ', '_'));
  const lines = Object.entries(properties).map(([key, value]) => (value === true ? `${key};` : `${key} = ${value};`));
  const entry = (indent: string, unit: string): string =>
    [`${indent}${label === undefined ? '' : `${label}: `}${id} {`, ...lines.map((line) => indent + unit + line), `${indent}};`].join(eol);

  let edit: TextEdit;
  const container = containers.at(-1);
  if (container !== undefined) {
    const node = nodes[container]!;
    const child = nodes.findLast((n) => n.parent === container);
    const last = child ? blockOf(document, child.range) : node.properties.at(-1)?.range;
    const own = indentAt(source, node.range.start);
    const close = node.range.start + source.slice(node.range.start, node.range.end).lastIndexOf('}');
    if (last && isBlankBefore(source, child?.range.start ?? last.start)) {
      const indent = indentAt(source, child?.range.start ?? last.start);
      const unit = indent.startsWith(own) && indent.length > own.length ? indent.slice(own.length) : '    ';
      // Keep entries apart the way the existing ones are.
      const siblings = nodes.filter((n) => n.parent === container);
      const tight = siblings.length > 1 && !/\n[ \t]*\r?\n/.test(source.slice(siblings.at(-2)!.range.end, siblings.at(-1)!.range.start));
      edit = { start: last.end, end: last.end, newText: eol + (tight ? '' : eol) + entry(indent, unit) };
    } else {
      edit = { start: close, end: close, newText: `${eol}${entry(`${own}    `, '    ')}${eol}${own}` };
    }
  } else {
    const layerStart = document.layers[0]?.definitions[0]?.start;
    const keymap = nodes.findLast((n) => layerStart !== undefined && contains(n.range, { start: layerStart, end: layerStart }) && n.parent !== null && nodes[n.parent]!.name === '/');
    if (!keymap) return failure('not-found', 'The keymap node was not found');
    const block = blockOf(document, keymap.range);
    const indent = indentAt(source, keymap.range.start);
    const unit = indent === '' ? '    ' : indent;
    const text = [
      `${compatible === null ? containerName : freeName(document, containerName, containerName)} {`,
      ...(compatible === null ? [] : [`${indent}${unit}compatible = "${compatible}";`, '']),
      entry(indent + unit, unit),
      `${indent}};`,
      '',
      indent,
    ].join(eol);
    edit = { start: block.start, end: block.start, newText: text };
  }
  return applyEdits(parser, document, [edit], (before, after) => {
    const added = after.nodes.filter((n) => n.name === id);
    const oldNodes = before.nodes.map((n) => describeNode(before.nodes, n));
    const isContainer = (n: DtNode): boolean =>
      container === undefined && (compatible === null ? n === after.nodes[added[0]?.parent ?? -1] : hasCompatible(n, compatible));
    const extra = after.nodes.filter((n) => !(n.name === id || isContainer(n)));
    const same = JSON.stringify(extra.map((n) => describeNode(after.nodes, n))) === JSON.stringify(oldNodes);
    if (added.length !== 1 || !same || added[0]!.labels.join() !== (label ?? '') || containersOf(after, kind).length !== Math.max(1, containers.length)) {
      return `The ${what} could not be added safely`;
    }
    return checkValues(added[0]!, properties);
  });
}

/** Delete an entry together with the comment directly above it. */
export function deleteEntry(parser: KeymapParser, document: KeymapDocument, position: number): EditResult {
  const node = document.nodes[position];
  if (!node) return failure('not-found', 'There is no such node');
  const { source } = document;
  const block = blockOf(document, node.range);
  const start = isBlankBefore(source, block.start) ? lineStart(source, block.start) : block.start;
  const end = block.end + /^[ \t]*(?:\r?\n(?:[ \t]*\r?\n)?)?/.exec(source.slice(block.end))![0].length;
  return applyEdits(parser, document, [{ start, end, newText: '' }], (before, after) => {
    const expected = before.nodes.filter((n) => !contains(node.range, n.range)).map((n) => describeNode(before.nodes, n));
    return JSON.stringify(expected) === JSON.stringify(after.nodes.map((n) => describeNode(after.nodes, n)))
      ? null
      : 'It could not be deleted safely';
  });
}

// --- Encoders ---------------------------------------------------------------------

/**
 * Set how many encoder bindings a layer has: append `binding`, or drop the last
 * one. The order corresponds to the keyboard's encoders, so only the end moves.
 */
export function addSensorBinding(
  parser: KeymapParser,
  document: KeymapDocument,
  layerPosition: number,
  binding: string,
): EditResult {
  const layer = document.layers[layerPosition];
  if (!layer?.editable) return failure('read-only', 'This layer is read-only');
  if (!plain(binding) || !parseLooseBinding(document, binding)) return failure('invalid-result', 'This is not a single binding');
  const last = layer.sensorBindings?.items.at(-1);
  const count = layer.sensorBindings?.items.length ?? 0;
  const verify: Verify = (before, after) => {
    const items = after.layers[layerPosition]?.sensorBindings?.items ?? [];
    const old = before.layers[layerPosition]!.sensorBindings?.items ?? [];
    return items.length === count + 1 &&
      items.at(-1)!.text === binding &&
      old.every((item, i) => item.text === items[i]!.text) &&
      after.layers.every((l, i) => i === layerPosition || JSON.stringify(textsOf(l)) === JSON.stringify(textsOf(before.layers[i]!)))
      ? null
      : 'The encoder could not be added safely';
  };
  if (last) {
    return applyEdits(parser, document, [{ start: last.range.end, end: last.range.end, newText: ` ${binding}` }], verify);
  }
  const node = layerNode(document, layerPosition);
  if (node === -1) return failure('not-found', 'The layer was not found');
  return setProperties(parser, document, node, { 'sensor-bindings': `<${binding}>` });
}

const textsOf = (layer: KeymapDocument['layers'][number]): string[] =>
  [...(layer.bindings?.items ?? []), ...(layer.sensorBindings?.items ?? [])].map((item) => item.text);

const layerNode = (document: KeymapDocument, position: number): number =>
  document.nodes.findIndex((node) => node.range.start === document.layers[position]?.definitions[0]?.start);

export function removeLastSensorBinding(
  parser: KeymapParser,
  document: KeymapDocument,
  layerPosition: number,
): EditResult {
  const layer = document.layers[layerPosition];
  if (!layer?.editable) return failure('read-only', 'This layer is read-only');
  const list = layer.sensorBindings;
  const last = list?.items.at(-1);
  if (!list || !last) return failure('not-found', 'This layer has no encoder bindings');
  if (list.items.length === 1) {
    const node = document.nodes.findIndex((n) => n.properties.some((p) => p.range.start === list.range.start));
    return node === -1
      ? failure('not-found', 'The encoder bindings were not found')
      : setProperties(parser, document, node, { 'sensor-bindings': null });
  }
  // The last binding may be alone in its `<...>` group; then the group goes too.
  const group = list.groups.find((range) => contains(range, last.range))!;
  const alone = list.items.filter((item) => contains(group, item.range)).length === 1;
  const previous = list.items.at(-2)!;
  const previousGroup = list.groups.find((range) => contains(range, previous.range))!;
  const edit = alone
    ? { start: previousGroup.end + 1, end: group.end + 1, newText: '' }
    : { start: previous.range.end, end: last.range.end, newText: '' };
  if (document.comments.some((comment) => overlaps(comment, edit))) {
    return failure('comment-in-parameter', 'Removing this would delete a comment');
  }
  return applyEdits(parser, document, [edit], (before, after) =>
    before.layers.every((old, i) => {
      const expected = i === layerPosition ? textsOf(old).slice(0, -1) : textsOf(old);
      return JSON.stringify(expected) === JSON.stringify(textsOf(after.layers[i]!));
    })
      ? null
      : 'The encoder could not be removed safely',
  );
}
