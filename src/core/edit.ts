import type { KeymapParser } from './parser';
import { overlaps } from './text';
import type { Binding, BindingParam, KeymapDocument, Layer, SourceRange, TextEdit, Token } from './types';

export type EditErrorCode =
  | 'invalid-range'
  | 'overlapping-edits'
  | 'read-only'
  | 'not-found'
  | 'comment-in-parameter'
  | 'invalid-result';

export interface EditError {
  readonly code: EditErrorCode;
  readonly message: string;
}

export type EditResult =
  | {
      readonly ok: true;
      readonly document: KeymapDocument;
      /** The edits as applied, in source order. */
      readonly edits: readonly TextEdit[];
    }
  /** The document passed in is untouched and remains valid. */
  | { readonly ok: false; readonly error: EditError };

/** Extra check on the re-parsed result. Return a message to reject the edit. */
export type Verify = (before: KeymapDocument, after: KeymapDocument) => string | null;

export interface BindingTarget {
  /** Position in `document.layers` (not the ZMK layer number, which may be unknown). */
  readonly layer: number;
  readonly list?: 'bindings' | 'sensorBindings';
  readonly binding: number;
}

export const failure = (code: EditErrorCode, message: string): EditResult => ({
  ok: false,
  error: { code, message },
});

/**
 * Apply several edits to the original source at once: either all of them or none.
 *
 * The result is re-parsed and rejected if any token outside the edited ranges
 * changed, if new errors appeared, or if an editable layer became read-only.
 */
export function applyEdits(
  parser: KeymapParser,
  document: KeymapDocument,
  edits: readonly TextEdit[],
  verify?: Verify,
): EditResult {
  const { source } = document;
  const sorted = edits.toSorted((a, b) => a.start - b.start || a.end - b.end);

  for (const [i, edit] of sorted.entries()) {
    if (
      !Number.isInteger(edit.start) ||
      !Number.isInteger(edit.end) ||
      edit.start < 0 ||
      edit.end < edit.start ||
      edit.end > source.length ||
      splitsCharacter(source, edit.start) ||
      splitsCharacter(source, edit.end)
    ) {
      return failure('invalid-range', `Invalid edit range ${edit.start}-${edit.end}`);
    }
    const previous = sorted[i - 1];
    if (previous && (edit.start < previous.end || edit.start === previous.start)) {
      return failure('overlapping-edits', `Edits overlap at offset ${edit.start}`);
    }
    if (document.protectedRanges.some((range) => overlaps(range, edit))) {
      return failure('read-only', 'The edit touches a part of the file that is read-only');
    }
  }

  let result = '';
  let position = 0;
  const newRanges: SourceRange[] = [];
  for (const edit of sorted) {
    result += source.slice(position, edit.start);
    newRanges.push({ start: result.length, end: result.length + edit.newText.length });
    result += edit.newText;
    position = edit.end;
  }
  result += source.slice(position);

  const after = parser.parse(result);
  const problem =
    compareUntouchedTokens(document, after, sorted, newRanges) ??
    compareHealth(document, after) ??
    verify?.(document, after);
  return problem
    ? failure('invalid-result', problem)
    : { ok: true, document: after, edits: sorted };
}

/**
 * Replace a whole binding, e.g. `&kp A` by `&lt 1 SPACE`. With `keepColumns`,
 * the spaces after it grow or shrink so that the next binding stays in place.
 */
export function replaceBinding(
  parser: KeymapParser,
  document: KeymapDocument,
  target: BindingTarget,
  newText: string,
  options: { readonly keepColumns?: boolean } = {},
): EditResult {
  return replaceBindings(parser, document, target, [{ binding: target.binding, text: newText }], options);
}

/** Replace several bindings of one layer at once: either all of them or none. */
export function replaceBindings(
  parser: KeymapParser,
  document: KeymapDocument,
  { layer, list = 'bindings' }: Omit<BindingTarget, 'binding'>,
  changes: readonly { readonly binding: number; readonly text: string }[],
  options: { readonly keepColumns?: boolean } = {},
): EditResult {
  const edits: TextEdit[] = [];
  for (const { binding: position, text } of changes) {
    const found = findBinding(document, { layer, list, binding: position });
    if ('ok' in found) return found;
    edits.push(...bindingEdits(document, found.binding, text));
    if (options.keepColumns) edits.push(...columnEdit(document, found.binding, text));
  }
  const expected = new Map(changes.map(({ binding, text }) => [binding, text]));
  return applyEdits(parser, document, edits, onlyBindingsChanged(layer, list, expected));
}

/**
 * Replace one parameter. `path` is the parameter index, or a list of indices
 * leading into nested calls: in `&kp LC(LS(A))`, `[0, 0, 0]` is `A`.
 */
export function replaceBindingParam(
  parser: KeymapParser,
  document: KeymapDocument,
  target: BindingTarget,
  path: number | readonly number[],
  newText: string,
): EditResult {
  const found = findBinding(document, target);
  if ('ok' in found) return found;
  const { binding } = found;
  const indices = typeof path === 'number' ? [path] : path;
  const param = findParam(binding, indices);
  if (!param) return failure('not-found', 'The binding has no such parameter');
  if (newText !== param.text && document.comments.some((comment) => overlaps(comment, param.range))) {
    return failure('comment-in-parameter', 'Replacing this parameter would delete a comment inside it');
  }

  const offset = binding.range.start;
  const expected =
    binding.text.slice(0, param.range.start - offset) +
    newText +
    binding.text.slice(param.range.end - offset);
  const bindingCheck = onlyBindingsChanged(target.layer, target.list ?? 'bindings', new Map([[target.binding, expected]]));
  return applyEdits(parser, document, [{ ...param.range, newText }], (before, after) => {
    const problem = bindingCheck(before, after);
    if (problem) return problem;
    const updated = after.layers[target.layer]?.[target.list ?? 'bindings']?.items[target.binding];
    // Every level on the way to the parameter must keep its shape.
    let oldLevel: Binding | BindingParam = binding;
    let newLevel: Binding | BindingParam | undefined = updated;
    for (const index of indices) {
      const oldParams: readonly BindingParam[] = childParams(oldLevel);
      const newParams: readonly BindingParam[] = newLevel ? childParams(newLevel) : [];
      const same = oldParams.every((p, i) => i === index || p.text === newParams[i]?.text);
      if (!same || oldParams.length !== newParams.length) {
        return `"${newText}" is not a single parameter`;
      }
      oldLevel = oldParams[index]!;
      newLevel = newParams[index];
    }
    return newLevel?.text === newText ? null : `"${newText}" is not a single parameter`;
  });
}

const childParams = (level: Binding | BindingParam): readonly BindingParam[] =>
  'params' in level ? level.params : level.args;

function findParam(binding: Binding, path: readonly number[]): BindingParam | undefined {
  let level: Binding | BindingParam | undefined = binding;
  for (const index of path) level = level && childParams(level)[index];
  return level && 'kind' in level ? level : undefined;
}

function findBinding(document: KeymapDocument, target: BindingTarget): EditResult | { binding: Binding } {
  const layer = document.layers[target.layer];
  if (!layer) return failure('not-found', `There is no layer ${target.layer}`);
  if (!layer.editable) {
    return failure(
      'read-only',
      `Layer ${layer.name} is read-only: ${layer.readOnlyReasons.map((r) => r.message).join('; ')}`,
    );
  }
  const binding = layer[target.list ?? 'bindings']?.items[target.binding];
  return binding
    ? { binding }
    : failure('not-found', `Layer ${layer.name} has no binding ${target.binding}`);
}

/** Usually one edit; more if comments between the tokens have to be stepped around. */
function bindingEdits(document: KeymapDocument, binding: Binding, newText: string): TextEdit[] {
  const { start, end } = binding.range;
  const comments = document.comments.filter((comment) => overlaps(comment, binding.range));
  if (comments.length === 0 || newText.includes('/*') || newText.includes('//')) {
    return [{ start, end, newText }];
  }
  const edits: TextEdit[] = [];
  let position = start;
  for (const comment of [...comments, { start: end, end }]) {
    const segment = document.source.slice(position, comment.start);
    const text = segment.trim();
    if (text !== '') {
      const from = position + segment.indexOf(text);
      edits.push({ start: from, end: from + text.length, newText: edits.length === 0 ? newText : '' });
    }
    position = comment.end;
  }
  return edits;
}

function columnEdit(document: KeymapDocument, binding: Binding, newText: string): TextEdit[] {
  const { end } = binding.range;
  const spaces = /^ +(?=[^\s/>])/.exec(document.source.slice(end, end + 200))?.[0].length;
  if (spaces === undefined || newText.includes('\n') || binding.text.includes('\n')) return [];
  const wanted = Math.max(1, spaces + binding.text.length - newText.length);
  return wanted === spaces ? [] : [{ start: end, end: end + spaces, newText: ' '.repeat(wanted) }];
}

/** The parts of a binding that matter for comparison, i.e. everything but offsets. */
const describe = ({ text, behavior, params, alias }: Binding): string =>
  JSON.stringify([text, behavior, params.map((p) => [p.kind, p.text, p.definedAs]), alias]);

const describeLayer = ({ name, labels, displayName, index, editable }: Layer): string =>
  JSON.stringify([name, labels, displayName, index, editable]);

function onlyBindingsChanged(layer: number, list: 'bindings' | 'sensorBindings', expected: ReadonlyMap<number, string>): Verify {
  const [first = ''] = expected.values();
  return (before, after) => {
    if (before.layers.length !== after.layers.length) return 'The edit changes the number of layers';
    for (const [layerPosition, oldLayer] of before.layers.entries()) {
      const newLayer = after.layers[layerPosition]!;
      if (describeLayer(oldLayer) !== describeLayer(newLayer)) return `The edit changes layer ${oldLayer.name}`;
      for (const key of ['bindings', 'sensorBindings'] as const) {
        const oldItems = oldLayer[key]?.items ?? [];
        const newItems = newLayer[key]?.items ?? [];
        if (oldItems.length !== newItems.length) {
          return expected.size === 1 ? `"${first}" is not exactly one binding` : 'One of the new bindings is not exactly one binding';
        }
        for (const [i, oldItem] of oldItems.entries()) {
          const newItem = newItems[i]!;
          const text = layerPosition === layer && key === list ? expected.get(i) : undefined;
          if (text !== undefined ? newItem.text !== text : describe(newItem) !== describe(oldItem)) {
            return text !== undefined
              ? `"${text}" is not exactly one binding`
              : `The edit changes binding ${i} of layer ${oldLayer.name}`;
          }
        }
      }
    }
    return null;
  };
}

const outside = (token: Token, ranges: readonly SourceRange[]): boolean =>
  ranges.every((range) => token.end <= range.start || token.start >= range.end);

function compareUntouchedTokens(
  before: KeymapDocument,
  after: KeymapDocument,
  edits: readonly TextEdit[],
  newRanges: readonly SourceRange[],
): string | null {
  const shift = (offset: number): number =>
    edits.reduce(
      (sum, edit) => (edit.end <= offset ? sum + edit.newText.length - (edit.end - edit.start) : sum),
      0,
    );
  const oldTokens = before.tokens.filter((token) => outside(token, edits));
  const newTokens = after.tokens.filter((token) => outside(token, newRanges));
  const same =
    oldTokens.length === newTokens.length &&
    oldTokens.every((token, i) => {
      const other = newTokens[i]!;
      // A token's start tells whether it lies before or after each edit.
      const delta = shift(token.start);
      return (
        token.type === other.type && token.start + delta === other.start && token.end + delta === other.end
      );
    });
  return same ? null : 'The edit changes how the text around it is read';
}

function countErrors({ diagnostics }: KeymapDocument): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { severity, code } of diagnostics) {
    if (severity === 'error') counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
}

function compareHealth(before: KeymapDocument, after: KeymapDocument): string | null {
  const errorsBefore = countErrors(before);
  for (const [code, errors] of countErrors(after)) {
    if (errors > (errorsBefore.get(code) ?? 0)) {
      const message = after.diagnostics.find((d) => d.code === code && d.severity === 'error')?.message;
      return `The edit introduces an error: ${message}`;
    }
  }
  for (const layer of after.layers) {
    const old = before.layers.find(({ name }) => name === layer.name);
    if (old?.editable && !layer.editable) {
      return `The edit would make layer ${layer.name} read-only: ${layer.readOnlyReasons[0]?.message}`;
    }
  }
  return null;
}

/** True if an offset falls inside a surrogate pair. */
function splitsCharacter(source: string, offset: number): boolean {
  return /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(source.slice(offset - 1, offset + 1)) && offset > 0;
}
