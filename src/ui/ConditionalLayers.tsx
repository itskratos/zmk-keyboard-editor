import { useState } from 'react';
import { type ConditionalLayer, mayHideEntries, readConditionalLayers } from '../core';
import type { LabelContext } from '../editor/labels';
import { layerIndex, type LayerOption } from '../editor/layers';
import type { EntryChange } from './Combos';
import { Dialog } from './Dialog';
import { describeLayer, LayerChecks, LayerFilter } from './EntryParts';

export function ConditionalLayers({
  context,
  options,
  onAdd,
  onChange,
  onDelete,
}: {
  readonly context: LabelContext;
  readonly options: readonly LayerOption[];
  /** These return an error message, or null on success. */
  readonly onAdd: (change: EntryChange) => string | null;
  readonly onChange: (entry: ConditionalLayer, change: EntryChange) => string | null;
  readonly onDelete: (entry: ConditionalLayer) => void;
}) {
  const { document } = context;
  const [filter, setFilter] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ entry: ConditionalLayer | null; isNew: boolean } | null>(null);
  const entries = readConditionalLayers(document);
  const shown = entries.filter(
    ({ ifLayers, thenLayer }) =>
      filter === null || [...ifLayers, thenLayer].some((text) => layerIndex(document, text) === filter),
  );
  const nameOf = (text: string): string => describeLayer(document, options, text);
  return (
    <>
      <div className="layer-header">
        <h1>Conditional layers</h1>
        <LayerFilter options={options} value={filter} onChange={setFilter} />
        <button type="button" onClick={() => setEditing({ entry: null, isNew: true })}>
          Add conditional layer
        </button>
      </div>
      <p className="muted">Turn on a layer automatically while several others are active.</p>
      {mayHideEntries(document, 'conditional-layer') && (
        <p className="notice">
          Some conditional layers may be missing here, because the file defines them with macros or conditional code. They
          are kept as they are.
        </p>
      )}
      {shown.length === 0 && (
        <p>{entries.length === 0 ? 'This keymap has no conditional layers.' : 'None involve this layer.'}</p>
      )}
      <ul className="entries">
        {shown.map((entry) => (
          <li key={entry.node}>
            <div className="entry-text">
              <h2>{entry.name}</h2>
              <p>
                {entry.ifLayers.map(nameOf).join(' + ')} → <strong>{nameOf(entry.thenLayer)}</strong>
              </p>
              {entry.readOnly !== null && <p className="muted">Read-only: {entry.readOnly}.</p>}
            </div>
            <div className="entry-actions">
              <button type="button" disabled={entry.readOnly !== null} aria-label={`Edit ${entry.name}`} onClick={() => setEditing({ entry, isNew: false })}>
                Edit
              </button>
              <button type="button" disabled={entry.readOnly !== null} aria-label={`Duplicate ${entry.name}`} onClick={() => setEditing({ entry, isNew: true })}>
                Duplicate
              </button>
              <button type="button" disabled={entry.readOnly !== null} aria-label={`Delete ${entry.name}`} onClick={() => onDelete(entry)}>
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <ConditionalLayerDialog
          entry={editing.entry}
          isNew={editing.isNew}
          context={context}
          options={options}
          onSubmit={(change) => {
            const error = editing.isNew ? onAdd(change) : onChange(editing.entry!, change);
            if (error === null) setEditing(null);
            return error;
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function ConditionalLayerDialog({
  entry,
  isNew,
  context,
  options,
  onSubmit,
  onClose,
}: {
  readonly entry: ConditionalLayer | null;
  readonly isNew: boolean;
  readonly context: LabelContext;
  readonly options: readonly LayerOption[];
  readonly onSubmit: (change: EntryChange) => string | null;
  readonly onClose: () => void;
}) {
  const { document } = context;
  const [name, setName] = useState(entry ? (isNew ? `${entry.name}_copy` : entry.name) : '');
  const [ifLayers, setIfLayers] = useState<readonly string[]>(entry?.ifLayers ?? []);
  const [thenLayer, setThenLayer] = useState(entry?.thenLayer ?? '');
  const [error, setError] = useState<string | null>(null);
  const target = layerIndex(document, thenLayer);
  const known = options.find((o) => o.index === target);
  const problem =
    name.trim() === ''
      ? 'Enter a name.'
      : ifLayers.length === 0
        ? 'Choose the layers that must be active.'
        : thenLayer === ''
          ? 'Choose the layer to turn on.'
          : ifLayers.some((text) => text === thenLayer || (target !== null && layerIndex(document, text) === target))
            ? 'A layer cannot turn itself on.'
            : null;
  return (
    <Dialog title={isNew ? 'Add conditional layer' : `Edit ${entry!.name}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (problem !== null) return;
          setError(
            onSubmit({
              name: name.trim(),
              kinds: [],
              properties: { 'if-layers': `<${ifLayers.join(' ')}>`, 'then-layer': `<${thenLayer}>` },
            }),
          );
        }}
      >
        <label className="field">
          Name
          <input value={name} spellCheck={false} onChange={(event) => setName(event.target.value)} />
        </label>
        <LayerChecks title="While all of these are active" document={document} options={options} value={ifLayers} onChange={setIfLayers} />
        <label className="field">
          Also turn on
          <select value={known?.value ?? thenLayer} onChange={(event) => setThenLayer(event.target.value)}>
            {!known && <option value={thenLayer}>{thenLayer || 'Choose a layer'}</option>}
            {options.map((o) => (
              <option key={o.index} value={o.value}>
                {o.index}: {o.name}
              </option>
            ))}
          </select>
        </label>
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <span className="muted">{problem}</span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={problem !== null}>
            {isNew ? 'Add conditional layer' : 'Apply'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
