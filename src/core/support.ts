import type { DiagnosticCode, KeymapDocument } from './types';

export interface Support {
  readonly level: 'full' | 'partial' | 'unsupported';
  readonly editableLayers: number;
  readonly totalLayers: number;
  /** Why some or all of the file cannot be edited. */
  readonly reasons: readonly DiagnosticCode[];
}

/** How much of the keymap (layers and their bindings) can be edited. */
export function summarizeSupport({ layers, diagnostics }: KeymapDocument): Support {
  const editableLayers = layers.filter((layer) => layer.editable).length;
  const codes = new Set(layers.flatMap((layer) => layer.readOnlyReasons.map((reason) => reason.code)));
  // Layers that exist but cannot be seen from this file.
  for (const { code } of diagnostics) {
    if (code === 'keymap-in-include' || code === 'no-keymap') codes.add(code);
  }
  return {
    level: editableLayers === 0 ? 'unsupported' : codes.size === 0 ? 'full' : 'partial',
    editableLayers,
    totalLayers: layers.length,
    reasons: [...codes],
  };
}
