import type { Node } from 'web-tree-sitter';
import { type CellItem, type Expansion, IDENTIFIER, type MacroTable, tokenize } from './defines';
import type { Binding, BindingList, BindingParam, ReadOnlyReason, SourceRange } from './types';
import { BEHAVIOR_CELLS, MULTI_CELL_PARAM_BEHAVIORS, SENSOR_BEHAVIOR_CELLS } from './zmk';

export interface BindingContext {
  readonly source: string;
  readonly macros: MacroTable;
  /** Cell counts of behaviors declared in this file; null if declared ambiguously. */
  readonly localCells: ReadonlyMap<string, number | null>;
  /** Text that must survive and therefore must not sit inside a binding. */
  readonly preserved: readonly SourceRange[];
}

export interface ParsedBindings {
  readonly list: BindingList;
  readonly problems: readonly ReadOnlyReason[];
  readonly warnings: readonly ReadOnlyReason[];
}

/** One or more sibling syntax nodes that together form a single cell. */
type Cell = readonly [Node, ...Node[]];

interface OpenBinding {
  readonly start: number;
  readonly behavior: string;
  readonly behaviorRange: SourceRange;
  readonly params: BindingParam[];
  readonly alias?: { name: string; definedAs: string };
  end: number;
  cellCount: number;
  opaque: boolean;
}

const isRef = (item: CellItem): boolean => item.kind === 'ref';

/** The grammar inlines parenthesized expressions, so put `(` ... `)` back together. */
function groupCells(nodes: readonly Node[]): Cell[] {
  const cells: Cell[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const first = nodes[i]!;
    const cell: [Node, ...Node[]] = [first];
    if (first.type === '(') {
      let depth = 1;
      while (depth > 0 && i + 1 < nodes.length) {
        const node = nodes[++i]!;
        if (node.type === '(') depth++;
        else if (node.type === ')') depth--;
        cell.push(node);
      }
    }
    cells.push(cell);
  }
  return cells;
}

const rangeOf = (cell: Cell): SourceRange => ({
  start: cell[0].startIndex,
  end: cell.at(-1)!.endIndex,
});

function childrenOf(node: Node): Node[] {
  return node.children.filter((child) => child !== null);
}

function toParam(cell: Cell, context: BindingContext): BindingParam {
  const range = rangeOf(cell);
  const text = context.source.slice(range.start, range.end);
  const [node] = cell;
  if (cell.length === 1 && node.type === 'identifier') {
    const definedAs = context.macros.simpleValue(text, range.start);
    return { kind: 'identifier', text, range, args: [], ...(definedAs !== undefined && { definedAs }) };
  }
  if (cell.length === 1 && node.type === 'integer_literal') {
    return { kind: 'integer', text, range, args: [] };
  }
  if (cell.length === 1 && node.type === 'call_expression') {
    const callee = node.childForFieldName('function')?.text ?? '';
    const list = node.childForFieldName('arguments');
    const args: BindingParam[] = [];
    let current: Node[] = [];
    const flush = (): void => {
      const [first, ...rest] = current;
      if (first) args.push(toParam([first, ...rest], context));
      current = [];
    };
    for (const child of list ? childrenOf(list).slice(1, -1) : []) {
      if (child.type === ',') flush();
      else current.push(child);
    }
    flush();
    return { kind: 'call', text, range, callee, args };
  }
  return { kind: 'expression', text, range, args: [] };
}

function expandCell(cell: Cell, context: BindingContext): Expansion {
  const [node] = cell;
  const position = node.startIndex;
  if (cell.length === 1 && node.type === 'identifier') {
    return context.macros.expandIdentifier(node.text, position);
  }
  if (cell.length === 1 && node.type === 'call_expression') {
    const name = node.childForFieldName('function')?.text ?? '';
    const args = node.childForFieldName('arguments')?.text.slice(1, -1) ?? '';
    return context.macros.expandCall(name, tokenize(args), position);
  }
  return [{ kind: 'param' }];
}

export function parseBindings(property: Node, isSensor: boolean, context: BindingContext): ParsedBindings {
  const range = { start: property.startIndex, end: property.endIndex };
  const problems: ReadOnlyReason[] = [];
  const warnings: ReadOnlyReason[] = [];
  const groups: SourceRange[] = [];
  const items: Binding[] = [];
  let open: OpenBinding | null = null;

  const problem = (code: ReadOnlyReason['code'], message: string, at: SourceRange): void => {
    problems.push({ code, message, range: at });
  };

  const close = (): void => {
    if (!open) return;
    const finished = open;
    open = null;
    const bindingRange = { start: finished.start, end: finished.end };
    checkCells(finished, bindingRange);
    if (context.preserved.some((p) => p.start < bindingRange.end && bindingRange.start < p.end)) {
      problem(
        'preserved-text-in-binding',
        'A preprocessor directive or inactive code sits in the middle of this binding',
        bindingRange,
      );
    }
    items.push({
      text: context.source.slice(bindingRange.start, bindingRange.end),
      range: bindingRange,
      behavior: finished.behavior,
      behaviorRange: finished.behaviorRange,
      params: finished.params,
      ...(finished.alias && { alias: finished.alias }),
    });
  };

  const checkCells = (binding: OpenBinding, at: SourceRange): void => {
    const table = isSensor ? SENSOR_BEHAVIOR_CELLS : BEHAVIOR_CELLS;
    const local = context.localCells.has(binding.behavior);
    const expected = local
      ? (context.localCells.get(binding.behavior) ?? undefined)
      : table.get(binding.behavior);
    const name = `&${binding.behavior}`;
    if (expected === undefined) {
      if (binding.opaque) {
        problem(
          'unknown-macro-call',
          `${name} is followed by a macro that is not defined in this file, so it is unclear where the binding ends`,
          at,
        );
      }
    } else if (binding.cellCount > expected) {
      problem(
        'cell-count-mismatch',
        `${name} takes ${expected} parameter(s) but is followed by ${binding.cellCount}; one of them may be a macro that is really another binding`,
        at,
      );
    } else if (
      binding.cellCount < expected &&
      (local || !MULTI_CELL_PARAM_BEHAVIORS.has(binding.behavior) || binding.cellCount === 0)
    ) {
      warnings.push({
        code: 'missing-parameters',
        message: `${name} takes ${expected} parameter(s) but has ${binding.cellCount}`,
        range: at,
      });
    }
  };

  const addCell = (cell: Cell): void => {
    const cellRange = rangeOf(cell);
    const text = context.source.slice(cellRange.start, cellRange.end);
    if (cell[0].type === 'reference') {
      close();
      const label = cell[0].childForFieldName('label')?.text;
      const behavior =
        label === undefined
          ? cell[0].text.slice(1)
          : context.macros.resolveLabel(label, cellRange.start);
      if (behavior === null) {
        problem('structural-macro', `The label in ${text} is a macro that cannot be resolved`, cellRange);
      }
      open = {
        ...cellRange,
        behavior: behavior ?? label ?? '',
        behaviorRange: cellRange,
        params: [],
        cellCount: 0,
        opaque: false,
      };
      return;
    }

    const expansion = expandCell(cell, context);
    if (typeof expansion === 'string') {
      problem('structural-macro', `Cannot tell what ${text} stands for: ${expansion}`, cellRange);
      return;
    }
    const [first] = expansion;
    if (!first) {
      problem('structural-macro', `${text} is a macro that expands to nothing`, cellRange);
      return;
    }
    if (first.kind === 'ref' && !expansion.slice(1).some(isRef)) {
      close();
      open = {
        ...cellRange,
        behavior: first.behavior,
        behaviorRange: cellRange,
        params: [],
        alias: { name: text, definedAs: context.macros.simpleValue(text, cellRange.start) ?? '' },
        cellCount: expansion.length - 1,
        opaque: expansion.some((item) => item.kind === 'param' && item.opaque),
      };
      return;
    }
    if (expansion.some(isRef)) {
      problem('structural-macro', `${text} is a macro that expands to several bindings`, cellRange);
      return;
    }
    if (!open) {
      problem(
        'stray-cell',
        `${text} does not belong to a binding; it may be a macro that is not defined in this file`,
        cellRange,
      );
      return;
    }
    open.params.push(toParam(cell, context));
    open.end = cellRange.end;
    open.cellCount += expansion.length;
    open.opaque ||= expansion.some((item) => item.kind === 'param' && item.opaque);
  };

  const children = childrenOf(property);
  const equals = children.findIndex((child) => child.type === '=');
  if (property.hasError) {
    problem('syntax-error', 'This list of bindings contains a syntax error', range);
  } else if (equals === -1) {
    problem('unsupported-value', 'Expected a list of bindings in <...>', range);
  } else {
    for (const value of children.slice(equals + 1)) {
      if (value.type === ',' || value.type === ';') continue;
      if (value.type !== 'integer_cells') {
        problem('unsupported-value', `Cannot interpret ${value.text} as bindings`, {
          start: value.startIndex,
          end: value.endIndex,
        });
        continue;
      }
      groups.push({ start: value.startIndex + 1, end: value.endIndex - 1 });
      for (const cell of groupCells(childrenOf(value).slice(1, -1))) addCell(cell);
      close();
    }
  }

  const certain = problems.length === 0;
  return { list: { range, groups, certain, items: certain ? items : [] }, problems, warnings };
}

/** Collect `#binding-cells` of labelled nodes anywhere in the tree. */
export function collectLocalCells(
  root: Node,
  macros: MacroTable,
  isAmbiguous: (range: SourceRange) => boolean,
): { bindings: Map<string, number | null>; sensors: Map<string, number | null> } {
  const bindings = new Map<string, number | null>();
  const sensors = new Map<string, number | null>();
  const visit = (node: Node): void => {
    for (const child of node.namedChildren) {
      if (child?.type === 'node' || child?.type === 'omit_if_no_ref') visit(child);
      else if (child?.type === 'property') {
        const name = child.childForFieldName('name')?.text;
        const table =
          name === '#binding-cells' ? bindings : name === '#sensor-binding-cells' ? sensors : null;
        if (!table) continue;
        const raw = /<\s*(\w+)\s*>/.exec(child.text)?.[1];
        const value =
          raw !== undefined && IDENTIFIER.test(raw) ? macros.simpleValue(raw, child.startIndex) : raw;
        const range = { start: child.startIndex, end: child.endIndex };
        const count = value !== undefined && /^\d+$/.test(value) && !isAmbiguous(range) ? Number(value) : null;
        for (const label of labelsOf(node)) {
          table.set(label, table.has(label) && table.get(label) !== count ? null : count);
        }
      }
    }
  };
  visit(root);
  return { bindings, sensors };
}

export function labelsOf(node: Node): string[] {
  return node.childrenForFieldName('label').flatMap((label) => (label ? [label.text] : []));
}
