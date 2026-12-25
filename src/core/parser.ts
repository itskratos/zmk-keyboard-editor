import { Language, Parser } from 'web-tree-sitter';
import { buildDocument } from './model';
import { preprocess } from './preprocess';
import type { KeymapDocument } from './types';

export interface WasmSources {
  /** URL (browser) or file path (Node) of `web-tree-sitter.wasm`. */
  readonly runtime: string;
  /** URL, file path or bytes of `tree-sitter-devicetree.wasm`. */
  readonly grammar: string | Uint8Array;
}

export interface KeymapParser {
  /** Never throws on malformed input; problems are listed in `diagnostics`. */
  parse(source: string): KeymapDocument;
}

export async function createKeymapParser(wasm: WasmSources): Promise<KeymapParser> {
  await Parser.init({ locateFile: () => wasm.runtime });
  const parser = new Parser();
  parser.setLanguage(await Language.load(wasm.grammar));
  return {
    parse(source) {
      const preprocessed = preprocess(source);
      const tree = parser.parse(preprocessed.masked);
      if (!tree) throw new Error('The parser has no language set');
      try {
        return buildDocument(source, preprocessed, tree);
      } finally {
        tree.delete();
      }
    },
  };
}
