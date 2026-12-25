const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

/** Create an uncompressed zip file; keymaps are far too small for compression to matter. */
export function createZip(
  files: readonly { readonly path: string; readonly bytes: Uint8Array }[],
  date = new Date(),
): Uint8Array {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  const record = (size: number, fields: readonly [at: number, bytes: 2 | 4, value: number][]): Uint8Array => {
    const result = new Uint8Array(size);
    const view = new DataView(result.buffer);
    for (const [at, bytes, value] of fields) {
      if (bytes === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
    }
    return result;
  };

  for (const { path, bytes } of files) {
    const name = new TextEncoder().encode(path);
    // Version, flags (UTF-8 names), method, time, date, CRC, sizes, name length: same in both headers.
    const common = (at: number): [number, 2 | 4, number][] => [
      [at, 2, 20],
      [at + 2, 2, 0x08_00],
      [at + 6, 2, time],
      [at + 8, 2, day],
      [at + 10, 4, crc32(bytes)],
      [at + 14, 4, bytes.length],
      [at + 18, 4, bytes.length],
      [at + 22, 2, name.length],
    ];
    parts.push(record(30, [[0, 4, 0x04_03_4b_50], ...common(4)]), name, bytes);
    directory.push(record(46, [[0, 4, 0x02_01_4b_50], [4, 2, 20], ...common(6), [42, 4, offset]]), name);
    offset += 30 + name.length + bytes.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, [
    [0, 4, 0x06_05_4b_50],
    [8, 2, files.length],
    [10, 2, files.length],
    [12, 4, directorySize],
    [16, 4, offset],
  ]);
  const all = [...parts, ...directory, end];
  const result = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let position = 0;
  for (const part of all) {
    result.set(part, position);
    position += part.length;
  }
  return result;
}
