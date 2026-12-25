import type { KeymapDocument, SourceRange } from './types';

export const newlineOf = (source: string): string => (source.includes('\r\n') ? '\r\n' : '\n');
export const lineStart = (source: string, offset: number): number => source.lastIndexOf('\n', offset - 1) + 1;
export const indentAt = (source: string, offset: number): string =>
  /^[ \t]*/.exec(source.slice(lineStart(source, offset), offset))![0];
export const isBlankBefore = (source: string, offset: number): boolean =>
  /^[ \t]*$/.test(source.slice(lineStart(source, offset), offset));

/** Turn a name into a devicetree node name that is not used yet. */
export function freeName(document: KeymapDocument, name: string, fallback: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(?=\d)/, `${fallback}_`)
      .slice(0, 26) || fallback;
  const taken = new Set(document.nodes.flatMap((node) => [node.name, ...node.labels]));
  let candidate = base;
  for (let i = 2; taken.has(candidate); i++) candidate = `${base}_${i}`;
  return candidate;
}

/** A node plus comments that belong to it: directly above, or behind it on the same line. */
export function blockOf(document: KeymapDocument, node: SourceRange): SourceRange {
  const { source } = document;
  let { start, end } = node;
  for (const comment of document.comments.toReversed()) {
    if (comment.end > start) continue;
    const between = source.slice(comment.end, start);
    if (!isBlankBefore(source, comment.start) || !/^[ \t]*(?:\r?\n)?[ \t]*$/.test(between)) break;
    start = comment.start;
  }
  const trailing = document.comments.find((comment) => comment.start >= end);
  if (trailing && /^[ \t]*$/.test(source.slice(end, trailing.start))) end = trailing.end;
  return { start, end };
}
