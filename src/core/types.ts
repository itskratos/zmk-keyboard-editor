/**
 * All ranges are half-open and expressed in UTF-16 code units, i.e. they can be
 * passed straight to `String.prototype.slice` on the original source.
 */
export interface SourceRange {
  readonly start: number;
  readonly end: number;
}

export interface TextEdit extends SourceRange {
  readonly newText: string;
}

/** 1-based line and column (column counted in UTF-16 code units). */
export interface Position {
  readonly line: number;
  readonly column: number;
}

export type DiagnosticCode =
  // File-level
  | 'syntax-error'
  | 'unterminated-comment'
  | 'unbalanced-conditional'
  | 'unbalanced-braces'
  | 'no-keymap'
  | 'keymap-in-include'
  | 'multiple-keymaps'
  | 'unverified-keymap'
  | 'uninspected-include'
  | 'comment-continuation'
  | 'inactive-code'
  // Usually reasons for a layer being read-only
  | 'document-structure'
  | 'conditional-code'
  | 'macro-invocation'
  | 'uncertain-layer-index'
  | 'structural-macro'
  | 'unknown-macro-call'
  | 'stray-cell'
  | 'cell-count-mismatch'
  | 'missing-parameters'
  | 'unsupported-value'
  | 'unsupported-layer-content'
  | 'disabled-layer'
  | 'preserved-text-in-binding';

export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly range: SourceRange;
  readonly position: Position;
  /** Name of the layer the diagnostic belongs to, if any. */
  readonly layer?: string;
}

export interface ReadOnlyReason {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly range: SourceRange;
}

export interface BindingParam {
  readonly kind: 'identifier' | 'integer' | 'call' | 'expression';
  /** Exact source text, never macro-expanded. */
  readonly text: string;
  readonly range: SourceRange;
  /** For `call`: the function name, e.g. `LC` in `LC(LS(A))`. */
  readonly callee?: string;
  /** For `call`: the parsed arguments. Empty for other kinds. */
  readonly args: readonly BindingParam[];
  /** Value of the `#define` in this file that the token refers to, if unambiguous. */
  readonly definedAs?: string;
}

export interface Binding {
  /** Exact source text from the first to the last token of the binding. */
  readonly text: string;
  readonly range: SourceRange;
  /** Behavior label without `&`, after resolving a simple alias. */
  readonly behavior: string;
  /** Range of the `&label` token, or of the alias token standing in for it. */
  readonly behaviorRange: SourceRange;
  /** Parameters written in the source. Those supplied by an alias are not included. */
  readonly params: readonly BindingParam[];
  /** Set if the binding is written as a simple alias such as `RGBTOG`. */
  readonly alias?: { readonly name: string; readonly definedAs: string };
}

export interface BindingList {
  /** Range of the whole property, from its name to the `;`. */
  readonly range: SourceRange;
  /** Ranges of the contents of each `<...>` group, without the brackets. */
  readonly groups: readonly SourceRange[];
  /**
   * False if a macro, conditional or syntax error makes the number or the
   * position of bindings uncertain. `items` is then empty; show the raw text.
   */
  readonly certain: boolean;
  readonly items: readonly Binding[];
}

export interface Layer {
  /** Devicetree node name. Unique within a keymap. */
  readonly name: string;
  readonly labels: readonly string[];
  readonly displayName: string | null;
  /** ZMK layer number, or null if it cannot be known from this file alone. */
  readonly index: number | null;
  /** Every node body contributing to this layer; later ones override earlier ones. */
  readonly definitions: readonly SourceRange[];
  readonly bindings: BindingList | null;
  readonly sensorBindings: BindingList | null;
  readonly editable: boolean;
  readonly readOnlyReasons: readonly ReadOnlyReason[];
}

/** An object-like `#define` found in active or possibly active code. */
export interface SimpleDefine {
  readonly name: string;
  /** Value with comments removed and whitespace collapsed. */
  readonly value: string;
  readonly range: SourceRange;
  /** True if it sits inside a conditional this file alone cannot resolve. */
  readonly conditional: boolean;
}

export interface DtProperty {
  readonly name: string;
  /** From the name to the `;`. */
  readonly range: SourceRange;
  /** Text after `=` with comments and directives blanked, or null for a boolean property. */
  readonly value: { readonly text: string; readonly start: number } | null;
}

/** A devicetree node in active code. */
export interface DtNode {
  /** Node name, or `&label` when a node is extended by reference. */
  readonly name: string;
  readonly labels: readonly string[];
  readonly range: SourceRange;
  /** Position in `KeymapDocument.nodes`, or null at the top level. */
  readonly parent: number | null;
  readonly properties: readonly DtProperty[];
}

export interface KeymapDocument {
  readonly source: string;
  readonly nodes: readonly DtNode[];
  /** Every preprocessor directive, including function-like `#define`s. */
  readonly directives: readonly SourceRange[];
  readonly layers: readonly Layer[];
  readonly defines: readonly SimpleDefine[];
  readonly diagnostics: readonly Diagnostic[];
  readonly comments: readonly SourceRange[];
  /** Text no edit may touch: read-only layers, macro calls, conditional code. */
  readonly protectedRanges: readonly SourceRange[];
  /** Flat token list, used to prove that an edit changed nothing else. */
  readonly tokens: readonly Token[];
}

export interface Token extends SourceRange {
  readonly type: string;
}
