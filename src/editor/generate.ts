import { encodeKeymap } from '../core';

export interface GeneratedFile {
  /** Path within a ZMK config repository. */
  readonly path: string;
  readonly original: string;
  readonly text: string;
  readonly bytes: Uint8Array;
}

/**
 * The files that saving would write. Inspecting, downloading, saving and (later)
 * committing all go through here, so what is inspected is what gets written.
 */
export function generateFiles(keymap: {
  readonly name: string;
  readonly original: string;
  readonly text: string;
}): GeneratedFile[] {
  const { name, original, text } = keymap;
  return [{ path: `config/${name}`, original, text, bytes: encodeKeymap(text) }];
}
