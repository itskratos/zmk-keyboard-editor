import type { Position, SourceRange } from './types';

export const overlaps = (a: SourceRange, b: SourceRange): boolean =>
  a.start < b.end && b.start < a.end;

export const contains = (outer: SourceRange, inner: SourceRange): boolean =>
  outer.start <= inner.start && inner.end <= outer.end;

export function createPositionLookup(source: string): (offset: number) => Position {
  const lineStarts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) {
    lineStarts.push(i + 1);
  }
  return (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low]! + 1 };
  };
}

/**
 * Decode file bytes without losing information. Unlike `Blob.text()` this keeps
 * a byte order mark, and it throws on invalid UTF-8 rather than replacing bytes.
 */
export function decodeKeymap(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

export function encodeKeymap(source: string): Uint8Array {
  return new TextEncoder().encode(source);
}
