import { evaluateCondition } from './condition';
import { type MacroDefinition, MacroTable } from './defines';
import type { DiagnosticCode, SourceRange } from './types';

/**
 * Prepares source for the devicetree grammar without moving a single character.
 *
 * Everything the C preprocessor would consume (comments, directives, inactive
 * branches, statement-level macro calls) is recorded and overwritten with
 * spaces in a copy of the same length. The grammar then sees plain devicetree,
 * and every offset it reports is valid in the original source.
 */
export interface Preprocessed {
  readonly masked: string;
  /** Source with only comments blanked. */
  readonly uncommented: string;
  readonly comments: readonly SourceRange[];
  readonly directives: readonly SourceRange[];
  readonly includes: readonly Include[];
  readonly macros: MacroTable;
  readonly definitions: readonly MacroDefinition[];
  /** Whole `#if...#endif` blocks that this file alone cannot resolve. */
  readonly ambiguousRegions: readonly SourceRange[];
  /** Branches known not to be compiled, or alternatives inside an ambiguous region. */
  readonly inactiveRanges: readonly SourceRange[];
  readonly macroCalls: readonly MacroCall[];
  /** Start offset of each `{` mapped to the offset of its `}`. */
  readonly braces: ReadonlyMap<number, number>;
  readonly issues: readonly PreprocessIssue[];
}

export interface Include extends SourceRange {
  readonly path: string;
  readonly quoted: boolean;
}

export interface MacroCall extends SourceRange {
  readonly name: string;
}

export interface PreprocessIssue {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly range: SourceRange;
  /** Fatal issues make the structure of the whole file untrustworthy. */
  readonly fatal: boolean;
}

interface Frame {
  readonly start: number;
  readonly parentLive: boolean;
  readonly parentCertain: boolean;
  taken: boolean;
  ambiguous: boolean;
  sawElse: boolean;
  branch: 'active' | 'inactive' | 'ambiguous';
  branchStart: number;
}

const DIRECTIVE =
  /^[ \t]*#[ \t]*(include|define|undef|ifdef|ifndef|if|elifdef|elifndef|elif|else|endif|error|warning|pragma|line)(?![\w,.+?#-])/;

function blank(chars: string[], start: number, end: number, keepNewlines = true): void {
  for (let i = start; i < end; i++) {
    if (!keepNewlines || (chars[i] !== '\n' && chars[i] !== '\r')) chars[i] = ' ';
  }
}

/** End of the string or character literal starting at `start`, or `start` if there is none. */
function literalEnd(text: string, start: number): number {
  const pattern = text[start] === '"' ? /"(?:\\[^]|[^"\\\n])*"/y : /'(?:\\.|[^'\\\n])'/y;
  pattern.lastIndex = start;
  return pattern.test(text) ? pattern.lastIndex : start;
}

export function preprocess(source: string): Preprocessed {
  const issues: PreprocessIssue[] = [];
  const comments = findComments(source, issues);
  const chars = source.split('');
  if (source.startsWith('\uFEFF')) chars[0] = ' ';
  for (const comment of comments) blank(chars, comment.start, comment.end, false);
  const uncommented = chars.join('');

  const macros = new MacroTable();
  const definitions: MacroDefinition[] = [];
  const directives: SourceRange[] = [];
  const includes: Include[] = [];
  const ambiguousRegions: SourceRange[] = [];
  const inactiveRanges: SourceRange[] = [];
  const frames: Frame[] = [];

  const isLive = (): boolean => {
    const frame = frames.at(-1);
    return !frame || (frame.parentLive && frame.branch !== 'inactive');
  };
  const isCertain = (): boolean => {
    const frame = frames.at(-1);
    return !frame || (frame.parentCertain && frame.branch === 'active');
  };
  const openBranch = (frame: Frame, condition: boolean | null, start: number): void => {
    frame.branchStart = start;
    if (!frame.parentLive || frame.taken || frame.ambiguous || condition === false) {
      frame.branch = 'inactive';
    } else if (condition === null) {
      // Parse the first possible branch so that it can be displayed; it is read-only.
      frame.branch = 'ambiguous';
      frame.ambiguous = true;
    } else {
      frame.branch = 'active';
    }
    if (condition === true) frame.taken = true;
  };
  const closeBranch = (frame: Frame, end: number): void => {
    if (frame.branch !== 'inactive' || !frame.parentLive) return;
    blank(chars, frame.branchStart, end);
    if (uncommented.slice(frame.branchStart, end).trim() !== '') {
      inactiveRanges.push({ start: frame.branchStart, end });
    }
  };

  for (let lineStart = 0; lineStart < uncommented.length; ) {
    const lineEnd = logicalLineEnd(uncommented, lineStart);
    const line = uncommented.slice(lineStart, lineEnd);
    const match = DIRECTIVE.exec(line);
    if (match) {
      const keyword = match[1]!;
      const rest = line
        .slice(match[0].length)
        .replace(/\\[ \t]*\r?\n/g, ' ')
        .trim();
      const range = { start: lineStart + line.search(/#/), end: lineStart + line.trimEnd().length };
      const frame = frames.at(-1);
      const conditionOf = (): boolean | null => {
        const position = lineStart;
        if (keyword.endsWith('def')) {
          const name = /^\w+/.exec(rest)?.[0];
          const defined = name === undefined ? null : macros.isDefined(name, position);
          return defined === null ? null : defined !== keyword.endsWith('ndef');
        }
        return evaluateCondition(rest, macros, position);
      };

      if (isLive() || /^(if|el|endif)/.test(keyword)) directives.push(range);

      if (keyword.startsWith('if')) {
        const next: Frame = {
          start: range.start,
          parentLive: isLive(),
          parentCertain: isCertain(),
          taken: false,
          ambiguous: false,
          sawElse: false,
          branch: 'inactive',
          branchStart: lineEnd,
        };
        openBranch(next, next.parentLive ? conditionOf() : false, lineEnd);
        frames.push(next);
      } else if (keyword.startsWith('el')) {
        if (!frame || frame.sawElse) {
          issues.push(conditionalIssue(`#${keyword} without a matching #if`, range));
        } else {
          closeBranch(frame, range.start);
          frame.sawElse = keyword === 'else';
          openBranch(frame, keyword === 'else' ? true : conditionOf(), lineEnd);
        }
      } else if (keyword === 'endif') {
        if (!frame) {
          issues.push(conditionalIssue('#endif without a matching #if', range));
        } else {
          closeBranch(frame, range.start);
          frames.pop();
          if (frame.ambiguous) ambiguousRegions.push({ start: frame.start, end: range.end });
        }
      } else if (isLive()) {
        const certain = isCertain();
        if (keyword === 'define') {
          const parsed = /^([A-Za-z_]\w*)(?:\(([^)]*)\))?([^]*)$/.exec(rest);
          if (parsed) {
            const definition: MacroDefinition = {
              name: parsed[1]!,
              params: parsed[2] === undefined ? null : parsed[2].split(',').map((p) => p.trim()),
              value: parsed[3]!.trim().replace(/\s+/g, ' '),
              range,
              certain,
            };
            definitions.push(definition);
            macros.add(definition.name, { position: lineStart, certain, definition });
          }
        } else if (keyword === 'undef') {
          const name = /^\w+/.exec(rest)?.[0];
          if (name) macros.add(name, { position: lineStart, certain, definition: undefined });
        } else if (keyword === 'include') {
          includes.push({
            ...range,
            path: rest.replace(/^["<]|[">]$/g, ''),
            quoted: !rest.startsWith('<'),
          });
        }
      }
      blank(chars, lineStart, lineEnd);
    }
    lineStart = lineEnd + 1;
  }
  for (const frame of frames) {
    issues.push(
      conditionalIssue('#if without a matching #endif', { start: frame.start, end: source.length }),
    );
  }

  const { macroCalls, braces } = scanStatements(chars, macros, issues);

  return {
    masked: chars.join(''),
    uncommented,
    comments,
    directives,
    includes,
    macros,
    definitions,
    ambiguousRegions,
    inactiveRanges,
    macroCalls,
    braces,
    issues,
  };
}

const conditionalIssue = (message: string, range: SourceRange): PreprocessIssue => ({
  code: 'unbalanced-conditional',
  message,
  range,
  fatal: true,
});

/** End (excluding the newline) of a line, following backslash continuations. */
function logicalLineEnd(text: string, start: number): number {
  let from = start;
  for (;;) {
    const newline = text.indexOf('\n', from);
    if (newline === -1) return text.length;
    if (!/\\[ \t\r]*$/.test(text.slice(from, newline))) return newline;
    from = newline + 1;
  }
}

function findComments(source: string, issues: PreprocessIssue[]): SourceRange[] {
  const comments: SourceRange[] = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' || char === "'") {
      i = Math.max(i, literalEnd(source, i) - 1);
    } else if (char === '/' && source[i + 1] === '/') {
      let end = logicalLineEnd(source, i);
      if (source[end - 1] === '\r') end--;
      const newline = source.slice(i, end).indexOf('\n');
      if (newline !== -1) {
        issues.push({
          code: 'comment-continuation',
          message: 'This comment ends in a backslash, so the next line is part of the comment',
          range: { start: i, end },
          fatal: false,
        });
      }
      comments.push({ start: i, end });
      i = end - 1;
    } else if (char === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? source.length : close + 2;
      if (close === -1) {
        issues.push({
          code: 'unterminated-comment',
          message: 'Unterminated /* comment',
          range: { start: i, end },
          fatal: true,
        });
      }
      comments.push({ start: i, end });
      i = end - 1;
    }
  }
  return comments;
}

/** Find brace pairs, and find and blank macro calls standing where a statement should. */
function scanStatements(
  chars: string[],
  macros: MacroTable,
  issues: PreprocessIssue[],
): { macroCalls: MacroCall[]; braces: Map<number, number> } {
  const text = chars.join('');
  const macroCalls: MacroCall[] = [];
  const braces = new Map<number, number>();
  const open: number[] = [];
  const skipSpace = (from: number): number => {
    let i = from;
    while (i < text.length && /[\s\\]/.test(text[i]!)) i++;
    return i;
  };
  const unbalanced = (position: number, message: string): void => {
    issues.push({
      code: 'unbalanced-braces',
      message,
      range: { start: position, end: position + 1 },
      fatal: true,
    });
  };

  let atStatement = true;
  for (let i = skipSpace(0); i < text.length; i = skipSpace(i)) {
    const char = text[i]!;
    if (char === '"' || char === "'") {
      i = Math.max(i + 1, literalEnd(text, i));
      atStatement = false;
    } else if (char === '{') {
      // `&{/path}` is a path reference, but its braces pair up just the same.
      open.push(i++);
      atStatement = true;
    } else if (char === '}') {
      const start = open.pop();
      if (start === undefined) unbalanced(i, 'Unexpected }');
      else braces.set(start, i);
      i++;
      atStatement = true;
    } else if (char === ';') {
      i++;
      atStatement = true;
    } else {
      const word = /[0-9a-zA-Z,._+?#-]+/y;
      word.lastIndex = i;
      const token = word.exec(text)?.[0];
      const end = i + (token?.length ?? 1);
      const callEnd: number | null =
        atStatement && token !== undefined && /^[A-Za-z_]\w*$/.test(token)
          ? macroCallEnd(text, token, i, skipSpace(end), macros)
          : null;
      if (callEnd !== null) {
        macroCalls.push({ start: i, end: callEnd, name: token! });
        blank(chars, i, callEnd);
      }
      atStatement = callEnd !== null;
      i = callEnd ?? end;
    }
  }
  for (const position of open) unbalanced(position, 'This { is never closed');
  return { macroCalls, braces };
}

function macroCallEnd(
  text: string,
  name: string,
  start: number,
  next: number,
  macros: MacroTable,
): number | null {
  let end: number;
  if (text[next] === '(') {
    let depth = 0;
    end = next;
    do {
      if (text[end] === '"' || text[end] === "'") {
        end = Math.max(end + 1, literalEnd(text, end));
        continue;
      }
      if (text[end] === '(') depth++;
      else if (text[end] === ')') depth--;
      end++;
    } while (depth > 0 && end < text.length);
    if (depth > 0) return null;
  } else {
    // A bare word is a macro call only if this file defines it with a value and
    // it is not being used as a label, a property name or a node name.
    if (/[=:{@]/.test(text[next] ?? '')) return null;
    if (!macros.lookup(name, start).some((c) => c?.params === null && c.value !== '')) return null;
    end = start + name.length;
  }
  const semicolon = /\s*;/y;
  semicolon.lastIndex = end;
  return semicolon.test(text) ? semicolon.lastIndex : end;
}
