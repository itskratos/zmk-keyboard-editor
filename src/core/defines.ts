import type { SourceRange } from './types';
import { VALUE_MACROS } from './zmk';

export interface MacroDefinition {
  readonly name: string;
  /** Parameter names, or null for an object-like macro. */
  readonly params: readonly string[] | null;
  /** Replacement text, without comments. */
  readonly value: string;
  readonly range: SourceRange;
  /** False if inside a conditional that cannot be resolved. */
  readonly certain: boolean;
}

interface MacroEvent {
  readonly position: number;
  readonly certain: boolean;
  /** Undefined for `#undef`. */
  readonly definition: MacroDefinition | undefined;
}

/** What a run of tokens contributes to a `<...>` list. */
export type CellItem =
  | { readonly kind: 'ref'; readonly behavior: string }
  /** `opaque`: a call to a macro we know nothing about, which could be anything. */
  | { readonly kind: 'param'; readonly opaque?: boolean };

/** Either the cells produced, or the reason why that cannot be determined. */
export type Expansion = readonly CellItem[] | string;

const PARAM: CellItem = { kind: 'param' };

export const IDENTIFIER = /^[A-Za-z_]\w*$/;

export function tokenize(text: string): string[] {
  return text.match(/"(?:\\.|[^"\\\n])*"|[A-Za-z_]\w*|\d[\w']*|##|&&|\|\||[=!<>]=|<<|>>|[^\s\\]/g) ?? [];
}

/** Index of the `)` matching the `(` at `open`, or -1. */
function closingParen(tokens: readonly string[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i] === '(') depth++;
    else if (tokens[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/** `(&kp A)` or `(X, &kp A)`, as opposed to a bitwise `(A & B)`. */
const hasReferenceArgument = (tokens: readonly string[]): boolean =>
  tokens.some((token, i) => token === '&' && (i === 0 || '(,'.includes(tokens[i - 1]!)));

export class MacroTable {
  private readonly events = new Map<string, MacroEvent[]>();

  add(name: string, event: MacroEvent): void {
    const list = this.events.get(name);
    if (list) list.push(event);
    else this.events.set(name, [event]);
  }

  /**
   * Definitions that may be in force at a position. `undefined` in the list means
   * "possibly not defined in this file".
   */
  lookup(name: string, position: number): readonly (MacroDefinition | undefined)[] {
    let candidates: (MacroDefinition | undefined)[] = [undefined];
    for (const event of this.events.get(name) ?? []) {
      if (event.position >= position) break;
      candidates = event.certain ? [event.definition] : [...candidates, event.definition];
    }
    return candidates;
  }

  isLocal(name: string, position: number): boolean {
    return this.lookup(name, position).some((candidate) => candidate !== undefined);
  }

  /** Three-valued `defined(name)`: null if an include or build flag could decide. */
  isDefined(name: string, position: number): boolean | null {
    const candidates = this.lookup(name, position);
    if (candidates.every((candidate) => candidate !== undefined)) return true;
    const undefinedHere = this.events
      .get(name)
      ?.some((event) => event.certain && event.position < position);
    return undefinedHere && candidates.every((candidate) => candidate === undefined) ? false : null;
  }

  /** The value of an object-like macro, if there is exactly one possibility. */
  simpleValue(name: string, position: number): string | undefined {
    const candidates = this.lookup(name, position);
    const [only] = candidates;
    return candidates.length === 1 && only?.params === null ? only.value : undefined;
  }

  /** Resolve the label in `&label`, which the preprocessor expands as well. */
  resolveLabel(label: string, position: number): string | null {
    const seen = new Set<string>();
    let current = label;
    while (!seen.has(current) && this.isLocal(current, position)) {
      seen.add(current);
      if (this.lookup(current, position).every((c) => c === undefined || c.params !== null)) break;
      const value = this.simpleValue(current, position);
      if (value === undefined || !IDENTIFIER.test(value)) return null;
      current = value;
    }
    return current;
  }

  expandIdentifier(name: string, position: number, seen: ReadonlySet<string> = new Set()): Expansion {
    if (seen.has(name)) return [PARAM];
    const inner = new Set([...seen, name]);
    return this.agree(
      name,
      this.lookup(name, position).map((candidate) =>
        candidate === undefined || candidate.params !== null
          ? [PARAM]
          : this.expandTokens(tokenize(candidate.value), position, inner),
      ),
    );
  }

  expandCall(
    name: string,
    args: readonly string[],
    position: number,
    seen: ReadonlySet<string> = new Set(),
  ): Expansion {
    if (hasReferenceArgument(args)) return `${name}(...) is passed a binding`;
    const inner = new Set([...seen, name]);
    return this.agree(
      name,
      this.lookup(name, position).map((candidate): Expansion => {
        if (candidate === undefined || seen.has(name)) {
          const count = VALUE_MACROS.get(name);
          return count === undefined
            ? [{ kind: 'param', opaque: true }]
            : Array.from({ length: count }, () => PARAM);
        }
        if (candidate.params === null) return `${name} is not a function-like macro`;
        const body = this.expandTokens(tokenize(candidate.value), position, inner);
        if (typeof body !== 'string' && body.some((item) => item.kind === 'ref')) {
          return `the function-like macro ${name}(...) produces bindings`;
        }
        return body;
      }),
    );
  }

  private agree(name: string, expansions: readonly Expansion[]): Expansion {
    const first = expansions[0]!;
    const signature = JSON.stringify(first);
    return expansions.every((expansion) => JSON.stringify(expansion) === signature)
      ? first
      : `${name} has different meanings depending on a conditional`;
  }

  private expandTokens(
    tokens: readonly string[],
    position: number,
    seen: ReadonlySet<string>,
  ): Expansion {
    const items: CellItem[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      const next = tokens[i + 1];
      if (token === '&' && next !== undefined && IDENTIFIER.test(next) && tokens[i + 2] !== '##') {
        const behavior = this.resolveLabel(next, position);
        if (behavior === null) return `the behavior &${next} cannot be resolved`;
        items.push({ kind: 'ref', behavior });
        i++;
      } else if (token === '(') {
        const close = closingParen(tokens, i);
        if (close === -1 || hasReferenceArgument(tokens.slice(i + 1, close))) {
          return 'its value cannot be interpreted';
        }
        items.push(PARAM);
        i = close;
      } else if (/^\w/.test(token)) {
        let pasted = false;
        while (tokens[i + 1] === '##' && tokens[i + 2] !== undefined) {
          pasted = true;
          i += 2;
        }
        let expansion: Expansion;
        if (tokens[i + 1] === '(') {
          const close = closingParen(tokens, i + 1);
          if (close === -1) return 'its value cannot be interpreted';
          expansion = pasted
            ? [{ kind: 'param', opaque: true }]
            : this.expandCall(token, tokens.slice(i + 2, close), position, seen);
          i = close;
        } else {
          expansion =
            pasted || !IDENTIFIER.test(token) ? [PARAM] : this.expandIdentifier(token, position, seen);
        }
        if (typeof expansion === 'string') return expansion;
        items.push(...expansion);
      } else {
        return 'its value cannot be interpreted';
      }
    }
    return items;
  }

  /** All identifiers in text, including those in the macros it uses. */
  mentions(text: string, position: number, found: Set<string> = new Set()): ReadonlySet<string> {
    for (const token of tokenize(text)) {
      if (!IDENTIFIER.test(token) || found.has(token)) continue;
      found.add(token);
      for (const candidate of this.lookup(token, position)) {
        if (candidate) this.mentions(candidate.value, position, found);
      }
    }
    return found;
  }

  /**
   * Whether text, once expanded, could add, remove or reorder layers. Errs on the
   * side of "yes". (A name pasted together from fragments of "keymap" is missed.)
   */
  mayAffectLayers(
    text: string,
    position: number,
    keymapLabels: ReadonlySet<string>,
    seen: ReadonlySet<string> = new Set(),
  ): boolean {
    if (/\bkeymap\b|\/delete-node\/|\/include\//.test(text)) return true;
    const tokens = tokenize(text);
    return tokens.some((token, i) => {
      if (!IDENTIFIER.test(token) || seen.has(token)) return false;
      if (keymapLabels.has(token)) return true;
      const isCall = tokens[i + 1] === '(';
      const inner = new Set([...seen, token]);
      return this.lookup(token, position).some((candidate) =>
        candidate === undefined
          ? isCall && !VALUE_MACROS.has(token) && token !== 'defined'
          : this.mayAffectLayers(candidate.value, position, keymapLabels, inner),
      );
    });
  }
}
