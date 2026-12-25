import { decodeKeymap, encodeKeymap } from '../core';

/** The parts of the File System Access API used here; only Chromium has it. */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void> }>;
}
interface PickerWindow {
  showOpenFilePicker?(options: object): Promise<FileHandle[]>;
}

export interface OpenedFile {
  readonly name: string;
  readonly text: string;
  readonly handle?: FileHandle;
}

export const canSaveDirectly = (): boolean => 'showOpenFilePicker' in window;

async function readFile(file: File, handle?: FileHandle): Promise<OpenedFile> {
  let text: string;
  try {
    text = decodeKeymap(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error(`${file.name} is not a UTF-8 text file`);
  }
  return { name: file.name, text, ...(handle && { handle }) };
}

/** Let the user pick a file. Resolves to null if they cancel. */
export async function openFile(accept: readonly string[], forWriting: boolean): Promise<OpenedFile | null> {
  const picker = window as PickerWindow;
  if (forWriting && picker.showOpenFilePicker) {
    try {
      const [handle] = await picker.showOpenFilePicker({
        types: [{ description: 'ZMK keymap', accept: { 'text/plain': accept } }],
      });
      return handle ? await readFile(await handle.getFile(), handle) : null;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      throw error;
    }
  }
  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept.join(',');
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
  return file ? readFile(file) : null;
}

/** Overwrite a file, but only if it still has the content it had when last read or written. */
export async function saveToFile(handle: FileHandle, expected: string, text: string): Promise<void> {
  const current = await readFile(await handle.getFile());
  if (current.text !== expected) {
    throw new Error(
      `${handle.name} was changed by another program since you opened it, so it was not overwritten. Download your version, or reopen the file.`,
    );
  }
  const writable = await handle.createWritable();
  await writable.write(new Uint8Array(encodeKeymap(text)));
  await writable.close();
}

export function download(name: string, content: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
