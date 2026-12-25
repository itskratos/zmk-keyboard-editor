export interface DiffLine {
  readonly type: 'same' | 'added' | 'removed';
  readonly text: string;
  readonly oldLine?: number;
  readonly newLine?: number;
}

/** Changed lines with some context, as separate hunks. Line endings count as changes. */
export function diffLines(before: string, after: string, context = 3): DiffLine[][] {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);

  // Longest common subsequence of the part that differs.
  const width = y.length + 1;
  const lengths = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        x[i] === y[j]
          ? lengths[(i + 1) * width + j + 1]! + 1
          : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
  }
  const lines: DiffLine[] = a.slice(0, head).map((text, i) => ({ type: 'same', text, oldLine: i + 1, newLine: i + 1 }));
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      lines.push({ type: 'same', text: x[i]!, oldLine: head + ++i, newLine: head + ++j });
    } else if (i < x.length && (j === y.length || lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!)) {
      lines.push({ type: 'removed', text: x[i]!, oldLine: head + ++i });
    } else {
      lines.push({ type: 'added', text: y[j]!, newLine: head + ++j });
    }
  }
  for (let k = 0; k < tail; k++) {
    const oldLine = a.length - tail + k + 1;
    lines.push({ type: 'same', text: a[oldLine - 1]!, oldLine, newLine: b.length - tail + k + 1 });
  }

  const hunks: DiffLine[][] = [];
  let lastKept = -1;
  const changed = lines.flatMap((line, index) => (line.type === 'same' ? [] : [index]));
  for (const index of changed) {
    const from = Math.max(index - context, lastKept + 1);
    if (from !== lastKept + 1 || hunks.length === 0) hunks.push([]);
    const to = Math.min(index + context, lines.length - 1);
    for (let k = from; k <= to; k++) hunks.at(-1)!.push(lines[k]!);
    lastKept = Math.max(lastKept, to);
  }
  return hunks;
}
