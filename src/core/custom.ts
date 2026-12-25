import { BEHAVIOR_TYPES, behaviorType, isMacro } from './behavior-types';
import { type CellText, splitCells } from './behaviors';
import { applyEdits, type EditResult, failure } from './edit';
import {
  addEntry,
  checkValues,
  describeNode,
  type LooseBinding,
  onlyNodeChanged,
  parseLooseBinding,
  plain,
  type PropertyChanges,
  propertyOf,
  readOnlyReason,
  removalRange,
  setProperties,
  squash,
} from './entries';
import type { KeymapParser } from './parser';
import { blockOf, indentAt, isBlankBefore, newlineOf } from './source-format';
import { contains, overlaps } from './text';
import type { DtNode, KeymapDocument, SourceRange, TextEdit } from './types';

export interface CustomBehavior {
  /** Position in `KeymapDocument.nodes`. */
  readonly node: number;
  /** What bindings call it, without `&`. */
  readonly label: string;
  readonly name: string;
  readonly compatible: string;
  /** Every property except `bindings`, as written. */
  readonly settings: Readonly<Record<string, string | true>>;
  readonly bindings: readonly LooseBinding[];
  /** How often the rest of the file refers to it. */
  readonly uses: number;
  readonly readOnly: string | null;
}

/** Changed settings of a built-in behavior: `&mt { ... };`. */
export interface Reconfiguration {
  readonly node: number;
  readonly label: string;
  /** False if the file turns off something that ZMK sets. */
  readonly settings: Readonly<Record<string, string | boolean>>;
  readonly bindings: readonly LooseBinding[];
  readonly readOnly: string | null;
}

interface ListItem extends LooseBinding, SourceRange {}

/** Read a list of bindings; null if it is written in a way that cannot be edited. */
function listOf(document: KeymapDocument, node: DtNode): { items: ListItem[]; groups: SourceRange[] } | null {
  const value = propertyOf(node, 'bindings')?.value;
  if (!value) return { items: [], groups: [] };
  const groups: SourceRange[] = [];
  let depth = 0;
  for (let i = 0, start = -1; i < value.text.length; i++) {
    const char = value.text[i]!;
    if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (depth === 0 && char === '<') start = i;
    else if (depth === 0 && char === '>') groups.push({ start: value.start + start, end: value.start + i + 1 });
  }
  const startsBinding = ({ text }: CellText): boolean =>
    text.startsWith('&') || document.defines.some((define) => define.name === text && define.value.startsWith('&'));
  const runs: CellText[][] = [];
  for (const cell of splitCells(value.text, value.start)) {
    if (startsBinding(cell)) runs.push([cell]);
    else if (runs.length === 0) return null;
    else runs.at(-1)!.push(cell);
  }
  const items: ListItem[] = [];
  for (const run of runs) {
    const range = { start: run[0]!.start, end: run.at(-1)!.end };
    const binding = parseLooseBinding(document, run.map(({ text }) => text).join(' '));
    if (!binding || !groups.some((group) => contains(group, range))) return null;
    items.push({ ...binding, ...range });
  }
  return { items, groups };
}

const settingsOf = (node: DtNode): Record<string, string | true> =>
  Object.fromEntries(
    node.properties
      .filter(({ name }) => name !== 'bindings')
      .map(({ name, value }) => [name, value === null ? true : squash(value.text)]),
  );
const compatibleOf = (node: DtNode): string => /"([^"]*)"/.exec(propertyOf(node, 'compatible')?.value?.text ?? '')?.[1] ?? '';

/** References to a label outside of comments and strings. */
function referencesTo(document: KeymapDocument, label: string): SourceRange[] {
  const { source, comments } = document;
  const strings = [...source.matchAll(/"(?:\\.|[^"\\\n])*"/g)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  return [...source.matchAll(new RegExp(`&\\s*${label}\\b`, 'g'))]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .filter((range) => ![...comments, ...strings].some((other) => overlaps(other, range)));
}

/** `/delete-property/ name;` statements of a node. */
function deletionsIn({ source, comments }: KeymapDocument, { range }: DtNode): (SourceRange & { name: string })[] {
  return [...source.slice(range.start, range.end).matchAll(/\/delete-property\/\s*([\w,-]+)\s*;/g)]
    .map((match) => ({ name: match[1]!, start: range.start + match.index, end: range.start + match.index + match[0].length }))
    .filter((statement) => !comments.some((comment) => overlaps(comment, statement)));
}

/** Behaviors and macros that the file declares. */
export function readCustomBehaviors(document: KeymapDocument): CustomBehavior[] {
  const { nodes } = document;
  const positions = nodes.flatMap((node, i) => (compatibleOf(node).startsWith('zmk,behavior-') ? [i] : []));
  return positions.map((position) => {
    const node = nodes[position]!;
    const compatible = compatibleOf(node);
    const list = listOf(document, node);
    const type = behaviorType(compatible);
    const count = list?.items.length ?? 0;
    const expected = type?.bindings;
    let readOnly = readOnlyReason(document, position, positions);
    if (readOnly === null) {
      if (node.labels.length !== 1) readOnly = node.labels.length === 0 ? 'It has no label, so nothing can use it' : 'It has several labels';
      else if (!type && !isMacro(compatible)) readOnly = 'This type of behavior cannot be edited here';
      else if (deletionsIn(document, node).length > 0) readOnly = 'It deletes a setting';
      else if (list === null) readOnly = 'Its bindings are written in a way that cannot be edited here';
      else if (expected && (expected.open ? count === 0 : count !== expected.titles.length)) {
        readOnly = 'It does not have the expected number of bindings';
      }
    }
    return {
      node: position,
      label: node.labels[0] ?? '',
      name: node.name,
      compatible,
      settings: settingsOf(node),
      bindings: list?.items ?? [],
      uses: node.labels
        .flatMap((label) => referencesTo(document, label))
        .filter((range) => !contains(node.range, range)).length,
      readOnly,
    };
  });
}

/** Built-in behaviors (given by label) whose settings the file changes. */
export function readReconfigurations(document: KeymapDocument, builtins: ReadonlySet<string>): Reconfiguration[] {
  const declared = new Set(document.nodes.flatMap((node) => node.labels));
  const positions = document.nodes.flatMap(({ name }, i) =>
    name.startsWith('&') && builtins.has(name.slice(1)) && !declared.has(name.slice(1)) ? [i] : [],
  );
  return positions.map((position) => {
    const node = document.nodes[position]!;
    const list = listOf(document, node);
    const deleted = deletionsIn(document, node).map(({ name }) => name);
    const unclear =
      new Set(deleted).size < deleted.length || node.properties.some(({ name }) => deleted.includes(name));
    return {
      node: position,
      label: node.name.slice(1),
      settings: { ...settingsOf(node), ...Object.fromEntries(deleted.map((name) => [name, false])) },
      bindings: list?.items ?? [],
      readOnly:
        readOnlyReason(document, position, positions) ??
        (unclear ? 'It both sets and deletes a setting' : null) ??
        (list === null ? 'Its bindings are written in a way that cannot be edited here' : null),
    };
  });
}

// --- Editing ----------------------------------------------------------------------

/** Exactly one binding, written plainly, whose behavior or `#define` is known to be one. */
function isSingleBinding(document: KeymapDocument, text: string): boolean {
  const parsed = plain(text) ? parseLooseBinding(document, text) : null;
  return parsed?.text === text && (!parsed.alias || parsed.alias.definedAs.startsWith('&'));
}

/** Group a new list the way ZMK's documentation does: a group for every macro control. */
export function formatBindingList(bindings: readonly string[], separate: boolean): string {
  const groups: string[][] = [];
  for (const text of bindings) {
    const last = groups.at(-1);
    if (separate || !last || /^&macro_(?!param)/.test(text)) groups.push([text]);
    else last.push(text);
  }
  return groups.map((group) => `<${group.join(' ')}>`).join(', ');
}

/** Make the bindings of a node equal to `wanted`, touching only those that differ. */
export function setBindingList(
  parser: KeymapParser,
  document: KeymapDocument,
  position: number,
  wanted: readonly string[],
): EditResult {
  if (wanted.length === 0) return failure('invalid-result', 'At least one binding is needed');
  for (const text of wanted) {
    if (!isSingleBinding(document, text)) {
      return failure('invalid-result', `"${text}" is not a single binding`);
    }
  }
  let current = document;
  for (;;) {
    const node = current.nodes[position];
    const list = node && listOf(current, node);
    if (!node || !list || list.items.length === 0) return failure('not-found', 'The bindings cannot be edited here');
    const old = list.items.map(({ text }) => text);
    let first = 0;
    while (first < old.length && first < wanted.length && old[first] === wanted[first]) first++;
    if (first === old.length && first === wanted.length) return { ok: true, document: current, edits: [] };
    let same = 0;
    while (same < Math.min(old.length, wanted.length) - first && old.at(-1 - same) === wanted.at(-1 - same)) same++;
    const removed = old.length - first - same;
    const added = wanted.slice(first, wanted.length - same);

    let edit: TextEdit;
    let next: string[];
    if (removed > 0 && added.length > 0) {
      const { start, end } = list.items[first]!;
      edit = { start, end, newText: added[0]! };
      next = old.with(first, added[0]!);
    } else if (removed > 0) {
      edit = { ...removal(list, first), newText: '' };
      next = old.toSpliced(first, 1);
    } else {
      edit = insertion(current, list, first, added);
      next = old.toSpliced(first, 0, ...added);
    }
    if (current.comments.some((comment) => overlaps(comment, edit))) {
      return failure('comment-in-parameter', 'The bindings contain a comment that the change would delete');
    }
    const result = applyEdits(parser, current, [edit], (before, after) => {
      const now = listOf(after, after.nodes[position]!)?.items.map(({ text }) => text);
      return (
        onlyNodeChanged(position, node.name, {}, ['bindings'])(before, after) ??
        (JSON.stringify(now) === JSON.stringify(next) ? null : 'The bindings could not be changed safely')
      );
    });
    if (!result.ok) return result;
    current = result.document;
  }
}

type BindingListText = NonNullable<ReturnType<typeof listOf>>;

function removal({ items, groups }: BindingListText, position: number): SourceRange {
  const item = items[position]!;
  const at = groups.findIndex((group) => contains(group, item));
  const group = groups[at]!;
  const mates = items.filter((other) => contains(group, other));
  if (mates.length === 1) {
    const previous = groups[at - 1];
    return previous ? { start: previous.end, end: group.end } : { start: group.start, end: groups[at + 1]?.start ?? group.end };
  }
  return item === mates[0] ? { start: item.start, end: mates[1]!.start } : { start: items[position - 1]!.end, end: item.end };
}

function insertion(
  { source }: KeymapDocument,
  { items, groups }: BindingListText,
  position: number,
  added: readonly string[],
): TextEdit {
  const neighbor = items[Math.max(0, position - 1)]!;
  const group = groups.find((range) => contains(range, neighbor))!;
  const shared = groups.length === 1 || items.filter((item) => contains(group, item)).length > 1;
  if (shared) {
    return position === 0
      ? { start: neighbor.start, end: neighbor.start, newText: `${added.join(' ')} ` }
      : { start: neighbor.end, end: neighbor.end, newText: ` ${added.join(' ')}` };
  }
  const between = source.slice(groups[0]!.end, groups[1]!.start);
  const separator = /^[\s,]+$/.test(between) ? between : ', ';
  const texts = added.map((text) => `<${text}>`);
  return position === 0
    ? { start: group.start, end: group.start, newText: texts.map((text) => text + separator).join('') }
    : { start: group.end, end: group.end, newText: texts.map((text) => separator + text).join('') };
}

/** Rename a behavior together with everything that refers to it. */
export function renameBehavior(
  parser: KeymapParser,
  document: KeymapDocument,
  position: number,
  label: string,
  builtins: ReadonlySet<string>,
): EditResult {
  const { source, nodes, protectedRanges, directives } = document;
  const node = nodes[position];
  const old = node?.labels[0];
  if (!node || old === undefined) return failure('not-found', 'There is no such behavior');
  if (old === label) return { ok: true, document, edits: [] };
  if (!/^[A-Za-z_]\w*$/.test(label) || builtins.has(label) || nodes.some((other) => other.labels.includes(label))) {
    return failure('invalid-result', `The name ${label} is not valid or already used`);
  }
  const references = referencesTo(document, old);
  if (references.some((range) => [...protectedRanges, ...directives].some((other) => overlaps(other, range)))) {
    return failure('read-only', `&${old} is used in code that cannot be edited here, so it cannot be renamed`);
  }
  const at = node.range.start + source.slice(node.range.start, node.range.end).search(new RegExp(`\\b${old}\\s*:`));
  const edits = [
    { start: at, end: at + old.length, newText: label },
    ...references.map(({ start, end }) => ({ start, end, newText: `&${label}` })),
  ];
  const renamed = (text: string): string => text.replace(new RegExp(`&\\s*${old}\\b`, 'g'), `&${label}`);
  return applyEdits(parser, document, edits, (before, after) =>
    before.nodes.length === after.nodes.length &&
    before.nodes.every((other, i) => {
      const expected = {
        ...other,
        labels: other.labels.map((name) => (name === old ? label : name)),
        properties: other.properties.map((p) => ({ ...p, value: p.value && { ...p.value, text: renamed(p.value.text) } })),
      };
      return describeNode(before.nodes, expected) === describeNode(after.nodes, after.nodes[i]!);
    })
      ? null
      : 'It could not be renamed safely',
  );
}

export interface BehaviorChange {
  readonly label: string;
  /** Null removes a setting; false turns off one that ZMK sets, in a reconfiguration. */
  readonly settings: Readonly<Record<string, string | boolean | null>>;
  /** Leave out to keep them. */
  readonly bindings?: readonly string[] | undefined;
}

/** Edits that add and remove `/delete-property/` statements; no edits if they are right already. */
function deletionEdits(
  { source, ...rest }: KeymapDocument,
  node: DtNode,
  settings: BehaviorChange['settings'],
): { edits: TextEdit[] | null; wanted: string[] } {
  const present = deletionsIn({ source, ...rest }, node);
  const added = Object.keys(settings).filter((name) => settings[name] === false && !present.some((p) => p.name === name));
  const removed = present.filter(({ name }) => name in settings && settings[name] !== false);
  const edits: TextEdit[] = removed.map((range) => ({ ...removalRange(source, node, range), newText: '' }));
  if (added.length > 0) {
    const last = [...node.properties.map(({ range }) => range), ...present.filter((p) => !removed.includes(p))]
      .toSorted((a, b) => a.end - b.end)
      .at(-1);
    const at = last?.end ?? node.range.start + source.slice(node.range.start).indexOf('{') + 1;
    const separator = last && isBlankBefore(source, last.start) ? newlineOf(source) + indentAt(source, last.start) : ' ';
    edits.push({ start: at, end: at, newText: added.map((name) => `${separator}/delete-property/ ${name};`).join('') });
  }
  const wanted = [...present.filter((p) => !removed.includes(p)).map(({ name }) => name), ...added].toSorted();
  return { edits: edits.length > 0 ? edits : null, wanted };
}

/** Change a behavior declared in the file, or a reconfiguration if `label` is the one it has. */
export function changeBehavior(
  parser: KeymapParser,
  document: KeymapDocument,
  position: number,
  { label, settings, bindings }: BehaviorChange,
  builtins: ReadonlySet<string>,
): EditResult {
  const node = document.nodes[position];
  if (!node) return failure('not-found', 'There is no such behavior');
  const { edits, wanted } = deletionEdits(document, node, settings);
  const plainChanges: PropertyChanges = Object.fromEntries(
    Object.entries(settings).map(([name, value]) => [name, value === false ? null : value]),
  );
  let result = setProperties(parser, document, position, plainChanges);
  if (result.ok && edits) {
    const changed = result.document;
    const again = deletionEdits(changed, changed.nodes[position]!, settings).edits!;
    result = applyEdits(parser, changed, again, (before, after) =>
      onlyNodeChanged(position, node.name, {})(before, after) ??
      (JSON.stringify(deletionsIn(after, after.nodes[position]!).map(({ name }) => name).toSorted()) === JSON.stringify(wanted)
        ? null
        : 'The setting could not be changed safely'),
    );
  }
  if (result.ok && bindings) result = setBindingList(parser, result.document, position, bindings);
  if (result.ok && document.nodes[position]!.labels.length > 0) {
    result = renameBehavior(parser, result.document, position, label, builtins);
  }
  return result;
}

const given = (settings: BehaviorChange['settings']): Record<string, string | true> =>
  Object.fromEntries(Object.entries(settings).flatMap(([key, value]) => (value === null || value === false ? [] : [[key, value] as const])));

/** Declare a new behavior or macro. */
export function addBehavior(
  parser: KeymapParser,
  document: KeymapDocument,
  compatible: string,
  { label, settings, bindings = [] }: BehaviorChange,
  builtins: ReadonlySet<string>,
): EditResult {
  if (builtins.has(label)) return failure('invalid-result', `&${label} is already a ZMK behavior`);
  const macro = isMacro(compatible);
  const type = behaviorType(compatible);
  if (!macro && (!type || type.builtinOnly)) return failure('invalid-result', 'This type of behavior cannot be added');
  for (const text of bindings) {
    if (!isSingleBinding(document, text)) return failure('invalid-result', `"${text}" is not a single binding`);
  }
  if ((macro || type?.bindings) && bindings.length === 0) return failure('invalid-result', 'At least one binding is needed');
  const cells = macro ? ['two', 'one'].findIndex((word) => compatible.includes(`-${word}-`)) : -1;
  const count = macro ? (cells === -1 ? 0 : 2 - cells) : type!.cells;
  return addEntry(
    parser,
    document,
    macro ? 'macro' : 'behavior',
    label,
    {
      compatible: `"${compatible}"`,
      [type?.sensor ? '#sensor-binding-cells' : '#binding-cells']: `<${count}>`,
      ...given(settings),
      ...(bindings.length > 0 && { bindings: formatBindingList(bindings, !macro) }),
    },
    label,
  );
}

/** Add `&label { ... };` before the root node with the keymap. */
export function addReconfiguration(
  parser: KeymapParser,
  document: KeymapDocument,
  { label, settings }: BehaviorChange,
): EditResult {
  const { source, nodes } = document;
  const properties = given(settings);
  const off = Object.keys(settings).filter((name) => settings[name] === false);
  if (Object.keys(properties).length + off.length === 0) return failure('invalid-result', 'Change at least one setting');
  if (!/^\w+$/.test(label) || Object.values(properties).some((value) => value !== true && !plain(value))) {
    return failure('invalid-result', 'A value is not valid');
  }
  if (nodes.some((node) => node.name === `&${label}`)) return failure('read-only', `&${label} is already configured in this file`);
  const start = document.layers[0]?.definitions[0]?.start;
  const root = nodes.find((node) => node.name === '/' && start !== undefined && contains(node.range, { start, end: start }));
  if (!root) return failure('not-found', 'The keymap node was not found');
  const eol = newlineOf(source);
  const lines = Object.entries(properties).map(([name, value]) => `    ${name}${value === true ? '' : ` = ${value}`};`);
  lines.push(...off.map((name) => `    /delete-property/ ${name};`));
  const at = blockOf(document, root.range).start;
  const newText = [`&${label} {`, ...lines, '};', '', ''].join(eol);
  return applyEdits(parser, document, [{ start: at, end: at, newText }], (before, after) => {
    const added = after.nodes.filter((node) => node.name === `&${label}`);
    const rest = after.nodes.filter((node) => node.name !== `&${label}`).map((node) => describeNode(after.nodes, node));
    return added.length === 1 && JSON.stringify(rest) === JSON.stringify(before.nodes.map((node) => describeNode(before.nodes, node)))
      ? checkValues(added[0]!, properties)
      : 'The settings could not be added safely';
  });
}

export const CREATABLE_TYPES = BEHAVIOR_TYPES.filter((type) => !type.builtinOnly);
