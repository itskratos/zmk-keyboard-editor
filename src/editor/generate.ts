import { encodeKeymap } from '../core';

export interface GeneratedFile {
  /** Path within a ZMK config repository. */
  readonly path: string;
  readonly original: string;
  readonly text: string;
  readonly bytes: Uint8Array;
}

/**
 * The files that saving would write. Inspecting, downloading, saving and
 * committing all go through here, so what is inspected is what gets written.
 */
export function generateFiles(keymap: {
  readonly name: string;
  readonly original: string;
  readonly text: string;
  /** Where the file is in its repository, if it came from one. */
  readonly path?: string | undefined;
}): GeneratedFile[] {
  const { name, original, text, path = `config/${name}` } = keymap;
  return [{ path, original, text, bytes: encodeKeymap(text) }];
}
