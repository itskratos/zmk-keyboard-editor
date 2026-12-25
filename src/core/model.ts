import type { Node, Tree } from 'web-tree-sitter';
import { type BindingContext, collectLocalCells, labelsOf, parseBindings } from './bindings';
import type { Preprocessed } from './preprocess';
import { contains, createPositionLookup, overlaps } from './text';
import type {
  BindingList,
  Diagnostic,
  DtNode,
  DtProperty,
  KeymapDocument,
  Layer,
  ReadOnlyReason,
  SourceRange,
  Token,
} from './types';

interface LayerBuild {
  readonly name: string;
  readonly labels: string[];
  readonly definitions: Node[];
}

interface KeymapBuild {
  readonly name: string;
  readonly nodes: Node[];
  readonly labels: Set<string>;
  compatible: boolean;
}

/** From this offset on, layer numbers can no longer be trusted. */
interface Uncertainty extends SourceRange {
  readonly message: string;
}

const rangeOf = (node: Node): SourceRange => ({ start: node.startIndex, end: node.endIndex });
const membersOf = (node: Node): Node[] => node.namedChildren.filter((child) => child !== null);
const nameOf = (node: Node): Node | null => node.childForFieldName('name');

function stringsOf(property: Node): string[] {
  return membersOf(property)
    .filter((child) => child.type === 'string_literal')
    .map((child) => child.text.slice(1, -1).replace(/\\(["\\])/g, '$1'));
}

const isErrorNode = (node: Node): boolean => node.isError || node.isMissing;

export function buildDocument(source: string, pre: Preprocessed, tree: Tree): KeymapDocument {
  const root = tree.rootNode;
  const positionAt = createPositionLookup(source);
  const diagnostics: Diagnostic[] = [];
  const report = (
    severity: Diagnostic['severity'],
    { code, message, range }: ReadOnlyReason,
    layer?: string,
  ): void => {
    diagnostics.push({
      code,
      severity,
      message,
      range,
      position: positionAt(range.start),
      ...(layer !== undefined && { layer }),
    });
  };
  const uncommentedText = (range: SourceRange): string =>
    pre.uncommented.slice(range.start, range.end);

  /** Reasons that make every layer read-only. */
  const documentReasons: ReadOnlyReason[] = [];
  for (const issue of pre.issues) {
    report(issue.fatal ? 'error' : 'warning', issue);
    if (issue.fatal) documentReasons.push({ ...issue, code: 'document-structure' });
  }
  for (const range of pre.inactiveRanges) {
    report('info', {
      code: 'inactive-code',
      message: 'Code in this #if branch is not shown; it is kept as it is',
      range,
    });
  }

  // --- Find the keymap node(s) ------------------------------------------------
  const topLevel = membersOf(root);
  const rootNodes = topLevel.filter((node) => node.type === 'node' && nameOf(node)?.text === '/');
  const candidates = new Map<string, KeymapBuild>();
  for (const node of rootNodes.flatMap(membersOf).filter((child) => child.type === 'node')) {
    const name = nameOf(node)?.text ?? '';
    const build: KeymapBuild = candidates.get(name) ?? {
      name,
      nodes: [],
      labels: new Set(),
      compatible: false,
    };
    candidates.set(name, build);
    build.nodes.push(node);
    for (const label of labelsOf(node)) build.labels.add(label);
    build.compatible ||= membersOf(node).some(
      (child) =>
        child.type === 'property' &&
        nameOf(child)?.text === 'compatible' &&
        stringsOf(child).includes('zmk,keymap'),
    );
  }
  const compatible = [...candidates.values()].filter((build) => build.compatible);
  const keymap = compatible[0] ?? candidates.get('keymap');
  if (keymap && compatible.length === 0) {
    report('warning', {
      code: 'unverified-keymap',
      message: 'The keymap node has no compatible = "zmk,keymap" in this file',
      range: rangeOf(keymap.nodes[0]!),
    });
  }
  if (compatible.length > 1) {
    const reason: ReadOnlyReason = {
      code: 'multiple-keymaps',
      message: 'Several nodes are compatible with "zmk,keymap"; it is unclear which one is used',
      range: rangeOf(compatible[1]!.nodes[0]!),
    };
    report('error', reason);
    documentReasons.push(reason);
  }

  // --- Merge layer definitions in source order --------------------------------
  const layers = new Map<string, LayerBuild>();
  const uncertainties: Uncertainty[] = [];
  const keymapNodes: Node[] = [];

  const findByReference = (reference: Node): LayerBuild | undefined => {
    const text = reference.text.replace(/\s/g, '');
    return [...layers.values()].find(
      (layer) =>
        layer.labels.some((label) => text === `&${label}`) ||
        text === `&{/${keymap?.name}/${layer.name}}`,
    );
  };
  const isAmbiguous = (range: SourceRange): boolean =>
    pre.ambiguousRegions.some((region) => overlaps(region, range));
  const deleteLayer = (node: Node): void => {
    if (isAmbiguous(rangeOf(node))) return; // Handled with the ambiguous regions below.
    const name = nameOf(node);
    const target = name?.type === 'reference' ? findByReference(name) : layers.get(name?.text ?? '');
    if (target) layers.delete(target.name);
  };
  const addKeymapNode = (node: Node): void => {
    keymapNodes.push(node);
    for (const member of membersOf(node)) {
      if (member.type === 'node' && nameOf(member)?.type !== 'reference') {
        const name = nameOf(member)?.text ?? '';
        const layer = layers.get(name) ?? { name, labels: [], definitions: [] };
        layers.set(name, layer);
        layer.definitions.push(member);
        layer.labels.push(...labelsOf(member).filter((label) => !layer.labels.includes(label)));
      } else if (member.type === 'delete_node') {
        deleteLayer(member);
      } else if (!['property', 'delete_property', 'identifier', 'reference', 'ERROR'].includes(member.type)) {
        uncertainties.push({ ...rangeOf(member), message: `Unsupported content in the keymap node` });
      }
    }
  };
  if (keymap) {
    for (const node of topLevel) {
      const name = nameOf(node);
      if (rootNodes.some((rootNode) => rootNode.id === node.id)) {
        for (const member of membersOf(node)) {
          if (member.type === 'node' && nameOf(member)?.text === keymap.name) addKeymapNode(member);
          else if (member.type === 'delete_node' && nameOf(member)?.text === keymap.name) {
            if (!isAmbiguous(rangeOf(member))) layers.clear();
          }
        }
      } else if (node.type === 'node' && name?.type === 'reference') {
        const text = name.text.replace(/\s/g, '');
        if ([...keymap.labels].some((l) => text === `&${l}`) || text === `&{/${keymap.name}}`) {
          addKeymapNode(node);
        } else {
          findByReference(name)?.definitions.push(node);
        }
      } else if (node.type === 'node' && name?.text.startsWith(`/${keymap.name}`)) {
        uncertainties.push({ ...rangeOf(node), message: 'Unsupported way of extending the keymap' });
      } else if (node.type === 'delete_node') {
        deleteLayer(node);
      }
    }
  }

  // --- Things that could add, remove or reorder layers behind our back --------
  const keymapLabels = keymap?.labels ?? new Set<string>();
  const layerRanges = [...layers.values()].flatMap((layer) => layer.definitions.map(rangeOf));
  const insideLayer = (range: SourceRange): boolean =>
    layerRanges.some((layer) => contains(layer, range));
  const insideKeymap = (range: SourceRange): boolean =>
    keymapNodes.some((node) => contains(rangeOf(node), range));
  /** Inside an unrelated node such as `combos`, where layers cannot appear. */
  const insideOtherNode = (range: SourceRange): boolean =>
    !insideKeymap(range) &&
    topLevel.some(
      (node) =>
        node.type === 'node' &&
        contains(rangeOf(node), range) &&
        (nameOf(node)?.text !== '/' ||
          membersOf(node).some((child) => child.type === 'node' && contains(rangeOf(child), range))),
    );

  for (const call of pre.macroCalls) {
    report('warning', {
      code: 'macro-invocation',
      message: `${call.name} is a macro that generates devicetree content; it is kept as it is and cannot be edited here`,
      range: call,
    });
    if (insideLayer(call) || insideOtherNode(call)) continue;
    if (
      insideKeymap(call) ||
      pre.macros.mayAffectLayers(uncommentedText(call), call.start, keymapLabels)
    ) {
      uncertainties.push({ ...call, message: `The macro ${call.name} may add layers` });
    }
  }
  const legacyIncludes = topLevel
    .filter((node) => node.type === 'dtsi_include')
    .map((node) => ({ ...rangeOf(node), path: stringsOf(node)[0] ?? '', quoted: true }));
  for (const include of [...pre.includes, ...legacyIncludes]) {
    if (insideLayer(include)) continue;
    const isKeymap = include.path.endsWith('.keymap');
    if (isKeymap || insideKeymap(include)) {
      report('warning', {
        code: 'keymap-in-include',
        message: `Layers in ${include.path} are not shown`,
        range: include,
      });
      uncertainties.push({ ...include, message: `${include.path} may contain layers` });
    } else if (include.quoted) {
      report('info', {
        code: 'uninspected-include',
        message: `${include.path} is not read; behaviors and macros defined there are unknown`,
        range: include,
      });
    }
  }
  for (const region of pre.ambiguousRegions) {
    report('warning', {
      code: 'conditional-code',
      message:
        'This #if depends on something outside the file, so the code inside is kept as it is and cannot be edited here',
      range: region,
    });
    if (insideLayer(region) || insideOtherNode(region)) continue;
    const text = uncommentedText(region);
    const deleted = [...text.matchAll(/\/delete-node\/\s*&?(\w+)/g)].map((match) => match[1]!);
    if (
      deleted.some(
        (name) =>
          name === keymap?.name ||
          keymapLabels.has(name) ||
          [...layers.values()].some((layer) => layer.name === name || layer.labels.includes(name)),
      )
    ) {
      // Deleting a layer also renumbers the ones that come before the #if.
      uncertainties.push({ start: -1, end: region.end, message: 'Conditional code may delete layers' });
    }
    const structural = insideKeymap(region)
      ? /[{(]|\/delete-node\/|#\s*include/.test(text)
      : pre.macros.mayAffectLayers(
          text.replace(/^[ \t]*#[ \t]*(?:define|undef)\b(?:.*\\\r?\n)*.*$/gm, ''),
          region.start,
          keymapLabels,
        );
    if (structural) uncertainties.push({ ...region, message: 'Conditional code may add or remove layers' });
  }

  // --- Syntax errors and tokens -----------------------------------------------
  const tokens: Token[] = [
    ...pre.comments.map((range) => ({ ...range, type: 'comment' })),
    ...pre.directives.map((range) => ({ ...range, type: 'directive' })),
    ...pre.macroCalls.map(({ start, end }) => ({ start, end, type: 'macro' })),
  ];
  const visit = (node: Node): void => {
    if (isErrorNode(node)) {
      const range = rangeOf(node);
      const snippet = source.slice(range.start, range.end).trim().slice(0, 40);
      report('error', {
        code: 'syntax-error',
        message: node.isMissing ? `Missing ${node.type}` : `Unexpected ${snippet || 'input'}`,
        range,
      });
      if (!insideLayer(range) && !insideOtherNode(range)) {
        documentReasons.push({
          code: 'document-structure',
          message: 'A syntax error outside of the layers makes the structure of the file uncertain',
          range,
        });
      }
    }
    if (node.childCount === 0) {
      if (node.endIndex > node.startIndex) tokens.push({ ...rangeOf(node), type: node.type });
    } else {
      for (const child of node.children) if (child) visit(child);
    }
  };
  visit(root);
  tokens.sort((a, b) => a.start - b.start || a.end - b.end);

  // Cross-check the grammar's idea of where nodes end against plain brace matching.
  for (const node of [...rootNodes, ...keymapNodes, ...[...layers.values()].flatMap((l) => l.definitions)]) {
    const children = node.children.filter((child) => child !== null);
    const open = children.find((child) => child.type === '{');
    const close = children.findLast((child) => child.type === '}');
    if (!open || !close || pre.braces.get(open.startIndex) !== close.startIndex) {
      documentReasons.push({
        code: 'document-structure',
        message: 'The nesting of nodes in this file is uncertain',
        range: rangeOf(node),
      });
    }
  }

  // --- Layers -----------------------------------------------------------------
  const cells = collectLocalCells(root, pre.macros, isAmbiguous);
  const context = { source, macros: pre.macros, preserved: [...pre.directives, ...pre.inactiveRanges] };
  let disabledLayer: string | null = null;

  const builtLayers = [...layers.values()].map((build, order): Layer => {
    const reasons: ReadOnlyReason[] = [...documentReasons];
    const definitions = build.definitions.map(rangeOf);
    const first = definitions[0]!;

    for (const range of definitions) {
      for (const region of pre.ambiguousRegions) {
        if (overlaps(region, range)) {
          reasons.push({
            code: 'conditional-code',
            message: 'The layer contains or is part of an #if block that depends on something outside this file',
            range: region,
          });
        }
      }
      for (const call of pre.macroCalls) {
        if (contains(range, call)) {
          reasons.push({
            code: 'macro-invocation',
            message: `Part of the layer is generated by the macro ${call.name}`,
            range: call,
          });
        }
      }
      for (const include of pre.includes) {
        if (contains(range, include)) {
          reasons.push({
            code: 'unsupported-layer-content',
            message: `Part of the layer comes from ${include.path}`,
            range: include,
          });
        }
      }
    }
    // The same layer may be extended in a conditional branch that is not parsed.
    const extension = new RegExp(
      `(?:${[build.name, ...build.labels.map((label) => `&${label}`)]
        .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|')})\\s*\\{`,
    );
    for (const region of pre.ambiguousRegions) {
      if (!definitions.some((range) => overlaps(region, range)) && extension.test(uncommentedText(region))) {
        reasons.push({
          code: 'conditional-code',
          message: 'Conditional code elsewhere in the file may override this layer',
          range: region,
        });
      }
    }

    for (const call of pre.macroCalls) {
      if (call.start < first.start || definitions.some((range) => contains(range, call))) continue;
      const text = uncommentedText(call);
      const mentioned = pre.macros.mentions(text, call.start);
      if (
        build.labels.some((label) => mentioned.has(label)) ||
        (mentioned.has(build.name) && pre.macros.mayAffectLayers(text, call.start, keymapLabels))
      ) {
        reasons.push({
          code: 'macro-invocation',
          message: `The macro ${call.name} may override this layer`,
          range: call,
        });
      }
    }

    const { properties, contentProblems } = mergeProperties(build.definitions);
    reasons.push(...contentProblems);

    const parseList = (name: string, isSensor: boolean): BindingList | null => {
      const property = properties.get(name);
      if (!property) return null;
      const bindingContext: BindingContext = {
        ...context,
        localCells: isSensor ? cells.sensors : cells.bindings,
      };
      const parsed = parseBindings(property, isSensor, bindingContext);
      reasons.push(...parsed.problems);
      for (const warning of parsed.warnings) report('warning', warning, build.name);
      return parsed.list;
    };
    const bindings = parseList('bindings', false);
    const sensorBindings = parseList('sensor-bindings', true);

    let uncertainty = uncertainties.find((u) => u.start < first.start)?.message;
    const status = properties.get('status');
    if (status && !stringsOf(status).some((value) => value === 'okay' || value === 'ok')) {
      disabledLayer ??= build.name;
      reasons.push({
        code: 'disabled-layer',
        message: 'The layer is disabled or reserved, so whether it counts depends on the build',
        range: rangeOf(status),
      });
    } else if (disabledLayer !== null) {
      uncertainty ??= `The layer ${disabledLayer} before it is disabled or reserved`;
    }
    if (uncertainty !== undefined) {
      reasons.push({
        code: 'uncertain-layer-index',
        message: `The number of this layer is uncertain: ${uncertainty}`,
        range: first,
      });
    }

    for (const reason of reasons) report('warning', reason, build.name);
    const displayNameProperty = properties.get('display-name') ?? properties.get('label');
    const known = uncertainty === undefined && documentReasons.length === 0;
    return {
      name: build.name,
      labels: build.labels,
      displayName: (displayNameProperty && stringsOf(displayNameProperty)[0]) ?? null,
      index: known && disabledLayer === null ? order : null,
      definitions,
      bindings,
      sensorBindings,
      editable: reasons.length === 0,
      readOnlyReasons: reasons,
    };
  });

  if (builtLayers.length === 0) {
    report('error', {
      code: 'no-keymap',
      message: keymap ? 'The keymap contains no layers' : 'No keymap node was found in this file',
      range: keymap ? rangeOf(keymap.nodes[0]!) : { start: 0, end: 0 },
    });
  }

  diagnostics.sort((a, b) => a.range.start - b.range.start);
  return {
    source,
    nodes: collectNodes(root, pre.masked),
    directives: pre.directives,
    layers: builtLayers,
    defines: pre.definitions
      .filter((definition) => definition.params === null)
      .map(({ name, value, range, certain }) => ({ name, value, range, conditional: !certain })),
    diagnostics,
    comments: pre.comments,
    protectedRanges: [
      ...pre.macroCalls.map(({ start, end }) => ({ start, end })),
      ...pre.ambiguousRegions,
      ...pre.inactiveRanges,
      ...builtLayers.filter((layer) => !layer.editable).flatMap((layer) => layer.definitions),
    ],
    tokens,
  };
}

function collectNodes(root: Node, masked: string): DtNode[] {
  const nodes: DtNode[] = [];
  const visit = (parent: Node, parentPosition: number | null): void => {
    for (const child of membersOf(parent)) {
      if (child.type === 'omit_if_no_ref') visit(child, parentPosition);
      if (child.type !== 'node') continue;
      const properties: DtProperty[] = membersOf(child)
        .filter((member) => member.type === 'property')
        .map((member) => {
          const range = rangeOf(member);
          const equals = member.children.find((part) => part?.type === '=');
          return {
            name: nameOf(member)?.text ?? '',
            range,
            value: equals
              ? { text: masked.slice(equals.endIndex, range.end).replace(/;$/, ''), start: equals.endIndex }
              : null,
          };
        });
      nodes.push({
        name: (nameOf(child)?.text ?? '').replace(/\s/g, ''),
        labels: labelsOf(child),
        range: rangeOf(child),
        parent: parentPosition,
        properties,
      });
      visit(child, nodes.length - 1);
    }
  };
  visit(root, null);
  return nodes;
}

/** Apply devicetree's "last definition wins" rule across all bodies of a layer. */
function mergeProperties(definitions: readonly Node[]): {
  properties: Map<string, Node>;
  contentProblems: ReadOnlyReason[];
} {
  const properties = new Map<string, Node>();
  const contentProblems: ReadOnlyReason[] = [];
  for (const definition of definitions) {
    if (definition.hasError) {
      contentProblems.push({
        code: 'syntax-error',
        message: 'The layer contains a syntax error',
        range: rangeOf(definition),
      });
    }
    const body = definition.children.findIndex((child) => child?.type === '{');
    for (const member of definition.children.slice(body + 1)) {
      if (!member?.isNamed || isErrorNode(member)) continue;
      const name = nameOf(member)?.text ?? '';
      if (member.type === 'property') properties.set(name, member);
      else if (member.type === 'delete_property') properties.delete(name);
      else {
        contentProblems.push({
          code: 'unsupported-layer-content',
          message: 'The layer contains something other than properties',
          range: rangeOf(member),
        });
      }
    }
  }
  return { properties, contentProblems };
}
