export { createKeymapParser, type KeymapParser, type WasmSources } from './parser';
export {
  applyEdits,
  replaceBinding,
  replaceBindingParam,
  type BindingTarget,
  type EditError,
  type EditErrorCode,
  type EditResult,
  type Verify,
} from './edit';
export { summarizeSupport, type Support } from './support';
export { decodeKeymap, encodeKeymap } from './text';
export type * from './types';
export * from './behaviors';
export { findLayerReferences, type LayerReference, type LayerReferences } from './layer-references';
export {
  addLayer,
  type DeletionPlan,
  deleteLayer,
  type LayerUse,
  MAX_LAYERS,
  moveLayer,
  planLayerDeletion,
  renameLayer,
} from './layers';
export { ensureIncludes } from './includes';
export * from './layout';
export {
  addEntry,
  addSensorBinding,
  type Combo,
  type ConditionalLayer,
  deleteEntry,
  type EntryKind,
  type LooseBinding,
  mayHideEntries,
  type NumberCell,
  parseLooseBinding,
  type PropertyChanges,
  readCombos,
  readConditionalLayers,
  removeLastSensorBinding,
  setProperties,
} from './entries';
export { freeName } from './source-format';
