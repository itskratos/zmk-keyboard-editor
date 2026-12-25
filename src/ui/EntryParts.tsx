import type { KeymapDocument, Layout } from '../core';
import { layerIndex, type LayerOption, toggleLayer } from '../editor/layers';
import { boundsOf, keyStyle } from './Keyboard';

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
