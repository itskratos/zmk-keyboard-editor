import runtimeUrl from 'web-tree-sitter/web-tree-sitter.wasm?url';
import grammarUrl from '../vendor/tree-sitter-devicetree/tree-sitter-devicetree.wasm?url';
import { createKeymapParser, type KeymapParser } from './core';

let promise: Promise<KeymapParser> | undefined;

/** Load the parser once. Both wasm files are part of this app's own build output. */
export function loadParser(): Promise<KeymapParser> {
  promise ??= createKeymapParser({ runtime: runtimeUrl, grammar: grammarUrl });
  return promise;
}
