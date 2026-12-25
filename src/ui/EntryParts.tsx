import type { KeymapDocument, Layer, Layout, NumberCell } from '../core';
import type { LabelContext } from '../editor/labels';
import { layerIndex, type LayerOption, toggleLayer } from '../editor/layers';
import { boundsOf, Keyboard, keyStyle } from './Keyboard';

export const positionsOf = (list: readonly NumberCell[]): ReadonlySet<number> =>
  new Set(list.flatMap(({ value }) => value ?? []));

/** A small picture of the keyboard with some keys highlighted. */
export function KeyMap({ layout, selected }: { readonly layout: Layout; readonly selected: ReadonlySet<number> }) {
  const bounds = boundsOf(layout.keys);
  return (
    <div className="key-map" style={{ aspectRatio: `${bounds.width} / ${bounds.height}` }} aria-hidden="true">
      {layout.keys.map((key, i) => (
        // A key's position is its identity.
        // eslint-disable-next-line react/no-array-index-key
        <span key={i} className={selected.has(i) ? 'on' : ''} style={keyStyle(key, bounds)} />
      ))}
    </div>
  );
}

export function LayerChecks({
  title,
  document,
  options,
  value,
  onChange,
}: {
  readonly title: string;
  readonly document: KeymapDocument;
  readonly options: readonly LayerOption[];
  readonly value: readonly string[];
  readonly onChange: (value: string[]) => void;
}) {
  const indexes = value.map((text) => layerIndex(document, text));
  const unknown = value.filter((_, i) => !options.some((o) => o.index === indexes[i]));
  return (
    <fieldset className="modifiers">
      <legend>{title}</legend>
      {options.map((option) => (
        <label key={option.index}>
          <input
            type="checkbox"
            checked={indexes.includes(option.index)}
            onChange={() => onChange(toggleLayer(document, value, option))}
          />{' '}
          {option.index}: {option.name}
        </label>
      ))}
      {unknown.map((text) => (
        <label key={text}>
          <input type="checkbox" checked onChange={() => onChange(value.filter((other) => other !== text))} /> {text}{' '}
          <span className="muted">(not a known layer)</span>
        </label>
      ))}
    </fieldset>
  );
}

export function LayerFilter({
  options,
  value,
  onChange,
}: {
  readonly options: readonly LayerOption[];
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
}) {
  return (
    <label>
      Show{' '}
      <select
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
      >
        <option value="">all layers</option>
        {options.map((o) => (
          <option key={o.index} value={o.index}>
            {o.index}: {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export const describeLayer = (document: KeymapDocument, options: readonly LayerOption[], text: string): string => {
  const index = layerIndex(document, text);
  return options.find((o) => o.index === index)?.name ?? `${text} (not a known layer)`;
};

/** Choose keys by clicking them. Positions that the layout does not have are listed below it. */
export function PositionPicker({
  layout,
  base,
  context,
  value,
  onChange,
}: {
  readonly layout: Layout;
  readonly base: Layer | undefined;
  readonly context: LabelContext;
  readonly value: readonly NumberCell[];
  readonly onChange: (value: readonly NumberCell[]) => void;
}) {
  const outside = value.filter((cell) => cell.value === null || cell.value >= layout.keys.length);
  const toggle = (key: number): void => {
    const rest = value.filter((cell) => cell.value !== key);
    if (rest.length < value.length) return onChange(rest);
    const at = rest.findIndex((cell) => cell.value !== null && cell.value > key);
    onChange(rest.toSpliced(at === -1 ? rest.length : at, 0, { text: String(key), value: key }));
  };
  /** Add the keys, or remove them if all of them are chosen already. */
  const toggleArea = (keys: readonly number[]): void => {
    if (keys.length === 0) return;
    const chosen = positionsOf(value);
    const added = keys.filter((key) => !chosen.has(key));
    if (added.length === 0) return onChange(value.filter((cell) => cell.value === null || !keys.includes(cell.value)));
    // Those without a known number stay at the end.
    const cells = [...value, ...added.map((key) => ({ text: String(key), value: key }))];
    onChange(cells.toSorted((a, b) => (a.value ?? Infinity) - (b.value ?? Infinity) || 0));
  };
  return (
    <>
      <p className="muted">Click keys, or drag the mouse over several.</p>
      <Keyboard
        layout={layout}
        bindings={base?.bindings?.items ?? []}
        context={context}
        editable
        selected={positionsOf(value)}
        onSelect={toggle}
        onSelectArea={toggleArea}
      />
      {outside.length > 0 && (
        <p>
          Not on this keyboard layout:{' '}
          {outside.map((cell) => (
            <button key={cell.text} type="button" onClick={() => onChange(value.filter((other) => other !== cell))}>
              Remove {cell.text}
            </button>
          ))}
        </p>
      )}
    </>
  );
}
