import { type BehaviorInfo, findLayerReferences, type KeymapDocument } from '../core';

export interface LayerOption {
  readonly index: number;
  readonly name: string;
  /** What to write into the file: its own name for the layer if it has one, else the number. */
  readonly value: string;
  readonly define?: string;
}

export function layerOptions(
  document: KeymapDocument,
  behaviors: ReadonlyMap<string, BehaviorInfo>,
): readonly LayerOption[] {
  const { defines } = findLayerReferences(document, behaviors);
  return document.layers.flatMap(({ index, displayName, name }) => {
    if (index === null) return [];
    const define = defines.find((d) => !d.conditional && Number(/\d+/.exec(d.value)?.[0]) === index)?.name;
    return [{ index, name: displayName ?? name, value: define ?? String(index), ...(define && { define }) }];
  });
}

/** The number of the layer that `text` refers to, or null if that is unclear. */
export function layerIndex(document: KeymapDocument, text: string): number | null {
  const defines = document.defines.filter(({ name }) => name === text);
  const value = defines.length === 1 && !defines[0]!.conditional ? defines[0]!.value.trim() : text;
  return /^\d+$/.test(value) ? Number(value) : null;
}

/** Select or unselect a layer in a list, leaving the other entries as they are written. */
export function toggleLayer(document: KeymapDocument, list: readonly string[], option: LayerOption): string[] {
  const rest = list.filter((text) => layerIndex(document, text) !== option.index);
  if (rest.length < list.length) return rest;
  const at = rest.findIndex((text) => (layerIndex(document, text) ?? -1) > option.index);
  return at === -1 ? [...rest, option.value] : rest.toSpliced(at, 0, option.value);
}
