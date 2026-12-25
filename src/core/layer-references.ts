import { type BehaviorInfo, type CellText, splitCells } from './behaviors';
import { contains, overlaps } from './text';
import type { KeymapDocument, SimpleDefine, SourceRange } from './types';

export interface LayerReference extends SourceRange {
  readonly value: number;
  /** Set if the layer is written as the name of a `#define`. */
  readonly define?: SimpleDefine;
}

export interface LayerReferences {
  readonly references: readonly LayerReference[];
  /** Defines that number a layer: used as one, or unused but named after one. */
  readonly defines: readonly SimpleDefine[];
  /** Reasons why layers cannot be renumbered without risking a wrong reference. */
  readonly blockers: readonly string[];
  /** Places that may refer to a layer but cannot be checked. */
  readonly cautions: readonly string[];
}

const LAYER_PROPERTIES = new Set(['layers', 'if-layers', 'then-layer', 'automouse-layer']);
const normalize = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/layer$/, '');

/** Find every place in the file that refers to a layer by its number. */
export function findLayerReferences(
  document: KeymapDocument,
  behaviors: ReadonlyMap<string, BehaviorInfo>,
): LayerReferences {
  const { source } = document;
  const references: LayerReference[] = [];
  const blockers = new Set<string>();
  const cautions = new Set<string>();
  const lineOf = (offset: number): number => source.slice(0, offset).split('\n').length;

  const addReference = (cell: CellText): void => {
    if (cell.text === 'MACRO_PLACEHOLDER') return;
    const range = { start: cell.start, end: cell.end };
    if (/^\d+$/.test(cell.text)) {
      references.push({ ...range, value: Number(cell.text) });
      return;
    }
    const matching = document.defines.filter((define) => define.name === cell.text);
    const [define] = matching;
    if (define && matching.length === 1 && !define.conditional && /^\(?\d+\)?$/.test(define.value)) {
      references.push({ ...range, value: Number(/\d+/.exec(define.value)![0]), define });
    } else {
      blockers.add(`Line ${lineOf(cell.start)} refers to layer ${cell.text}, whose number is not set in this file`);
    }
  };

  for (const node of document.nodes) {
    for (const { name, value, range } of node.properties) {
      if (!value) continue;
      if (LAYER_PROPERTIES.has(name)) {
        splitCells(value.text, value.start).forEach(addReference);
        continue;
      }
      if (/layer/.test(name) && /</.test(value.text)) {
        cautions.add(`"${name}" on line ${lineOf(range.start)} may refer to a layer`);
      }
      let behavior: BehaviorInfo | null | undefined = null;
      let position = 0;
      // Parameters that `&macro_param_XtoY` overwrites: whatever is written there is a dummy.
      let replaced = new Set<number>();
      let pending = new Set<number>();
      for (const cell of splitCells(value.text, value.start)) {
        if (cell.text.startsWith('&')) {
          behavior = behaviors.get(cell.text.slice(1));
          position = 0;
          const mapping = /^&macro_param_[12]to([12])$/.exec(cell.text);
          if (mapping) pending.add(Number(mapping[1]) - 1);
          else if (!behavior?.macroControl) {
            replaced = pending;
            pending = new Set();
          }
          continue;
        }
        if (behavior?.params[position] === 'layer') {
          if (!replaced.has(position)) addReference(cell);
        }
        else if (behavior === undefined && /^\w+$/.test(cell.text) && /bindings|processors/.test(name)) {
          cautions.add(`Line ${lineOf(cell.start)} uses a behavior that is not defined in this file`);
        }
        position++;
      }
    }
  }

  // Text that is not analysed above but could contain references.
  const mentionsLayer = (text: string): boolean =>
    /\b(?:layers|if-layers|then-layer)\b/.test(text) ||
    [...text.matchAll(/&(\w+)/g)].some(([, label]) => behaviors.get(label!)?.params.includes('layer'));
  const opaque = [
    ...document.protectedRanges.map((range) => ({ range, what: 'code that cannot be edited here' })),
    ...document.directives
      .filter((range) => /^\s*#\s*define\b/.test(source.slice(range.start, range.end)))
      .map((range) => ({ range, what: 'a #define' })),
  ];
  for (const { range, what } of opaque) {
    if (mentionsLayer(source.slice(range.start, range.end))) {
      blockers.add(`Line ${lineOf(range.start)} refers to layers inside ${what}`);
    }
  }
  if (document.diagnostics.some(({ code }) => code === 'uninspected-include')) {
    cautions.add('Included files are not read, so references to layers in them are not updated');
  }

  // A define can only be renumbered if every use of it means a layer.
  const defines: SimpleDefine[] = [];
  const strings = [...source.matchAll(/"(?:\\.|[^"\\\n])*"/g)].map(({ index, 0: text }) => ({
    start: index,
    end: index + text.length,
  }));
  const layerNames = new Set(document.layers.flatMap((l) => [l.name, l.displayName ?? l.name].map(normalize)));
  for (const define of document.defines) {
    if (!/^\(?\d+\)?$/.test(define.value)) continue;
    const uses = references.filter((reference) => reference.define === define);
    const mentions = [...source.matchAll(new RegExp(`\\b${define.name}\\b`, 'g'))]
      .map(({ index }) => ({ start: index, end: index + define.name.length }))
      .filter((range) => !contains(define.range, range))
      .filter((range) => ![...document.comments, ...strings].some((other) => overlaps(other, range)));
    if (uses.length > 0) {
      defines.push(define);
      if (mentions.length !== uses.length) {
        blockers.add(`${define.name} is used for a layer, but also somewhere else`);
      }
    } else if (mentions.length === 0 && layerNames.has(normalize(define.name))) defines.push(define);
  }
  return { references, defines, blockers: [...blockers], cautions: [...cautions] };
}
