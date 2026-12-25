import type { ParamKind } from './behaviors';
import { applyEdits, type EditResult } from './edit';
import type { KeymapParser } from './parser';
import { overlaps } from './text';
import type { KeymapDocument } from './types';

const HEADERS: Partial<Record<ParamKind, string>> = {
  keycode: 'keys.h',
  bluetooth: 'bt.h',
  underglow: 'rgb.h',
  hsb: 'rgb.h',
  backlight: 'backlight.h',
  output: 'outputs.h',
  power: 'ext_power.h',
  'mouse-button': 'pointing.h',
  'mouse-move': 'pointing.h',
  'mouse-scroll': 'pointing.h',
};

/** Add the ZMK headers that define the names used by these kinds of parameters. */
export function ensureIncludes(
  parser: KeymapParser,
  document: KeymapDocument,
  kinds: readonly ParamKind[],
): EditResult {
  const { source } = document;
  const usable = document.directives.filter(
    (range) =>
      /^\s*#\s*include\b/.test(source.slice(range.start, range.end)) &&
      !document.protectedRanges.some((other) => overlaps(other, range)),
  );
  const included = usable.map((range) => source.slice(range.start, range.end));
  const missing = [...new Set(kinds.flatMap((kind) => HEADERS[kind] ?? []))].filter(
    (header) =>
      !included.some(
        (line) =>
          line.includes(`dt-bindings/zmk/${header}`) ||
          // The former name, which now includes the new header.
          (header === 'pointing.h' && line.includes('dt-bindings/zmk/mouse.h')),
      ),
  );
  if (missing.length === 0) return { ok: true, document, edits: [] };
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = missing.map((header) => `#include <dt-bindings/zmk/${header}>${eol}`).join('');
  const last = usable.at(-1);
  let position = source.startsWith('\uFEFF') ? 1 : 0;
  if (last) {
    const newline = source.indexOf('\n', last.end - 1);
    position = newline === -1 ? source.length : newline + 1;
  }
  return applyEdits(parser, document, [{ start: position, end: position, newText: lines }]);
}
