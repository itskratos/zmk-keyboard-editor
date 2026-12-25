import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createKeymapParser, type KeymapDocument, type KeymapParser } from '../src/core';

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export const parserPromise: Promise<KeymapParser> = createKeymapParser({
  runtime: path('../node_modules/web-tree-sitter/web-tree-sitter.wasm'),
  grammar: readFileSync(path('../vendor/tree-sitter-devicetree/tree-sitter-devicetree.wasm')),
});

/** A keymap with a single layer `base` around the given bindings text. */
export const layerSource = (bindings: string, before = '', after = ''): string =>
  `${before}/ {\n  keymap {\n    compatible = "zmk,keymap";\n    base {\n      bindings = <${bindings}>;\n${after}    };\n  };\n};\n`;

export const texts = (document: KeymapDocument, layer = 0): string[] =>
  (document.layers[layer]?.bindings?.items ?? []).map((binding) => binding.text);

export const codes = (document: KeymapDocument): string[] =>
  document.diagnostics.map((diagnostic) => diagnostic.code);

export const reasons = (document: KeymapDocument, layer = 0): string[] => [
  ...new Set(document.layers[layer]?.readOnlyReasons.map((reason) => reason.code)),
];
