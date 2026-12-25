import { useState } from 'react';
import {
  type Combo,
  type Layer,
  type Layout,
  type LooseBinding,
  mayHideEntries,
  type NumberCell,
  type ParamKind,
  parseLooseBinding,
  type PropertyChanges,
  readCombos,
} from '../core';
import { keyLabel, type LabelContext } from '../editor/labels';
import { layerIndex, type LayerOption } from '../editor/layers';
import { BindingEditor } from './BindingEditor';
import { Dialog } from './Dialog';
import { describeLayer, KeyMap, LayerChecks, LayerFilter } from './EntryParts';
import { Keyboard } from './Keyboard';

export interface EntryChange {
  readonly name: string;
  readonly properties: PropertyChanges;
  /** Parameter kinds used by a new binding, to include the headers it needs. */
  readonly kinds: readonly ParamKind[];
}

const cells = (list: readonly string[]): string => `<${list.join(' ')}>`;
const positionsOf = (list: readonly NumberCell[]): ReadonlySet<number> =>
  new Set(list.flatMap(({ value }) => value ?? []));

export function Combos({
  context,
  layout,
  options,
  base,
  onAdd,
  onChange,
  onDelete,
}: {
  readonly context: LabelContext;
  readonly layout: Layout;
  readonly options: readonly LayerOption[];
  /** Layer whose keys are shown when choosing positions. */
  readonly base: Layer | undefined;
  /** These return an error message, or null on success. */
  readonly onAdd: (change: EntryChange) => string | null;
  readonly onChange: (combo: Combo, change: EntryChange) => string | null;
  readonly onDelete: (combo: Combo) => void;
}) {
  const { document } = context;
  const [filter, setFilter] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ combo: Combo | null; isNew: boolean } | null>(null);
  const combos = readCombos(document);
  const shown = combos.filter(
    ({ layers }) => filter === null || layers.length === 0 || layers.some((text) => layerIndex(document, text) === filter),
  );
  return (
    <>
      <div className="layer-header">
        <h1>Combos</h1>
        <LayerFilter options={options} value={filter} onChange={setFilter} />
        <button type="button" onClick={() => setEditing({ combo: null, isNew: true })}>
          Add combo
        </button>
      </div>
      <p className="muted">Press several keys at once to trigger something else.</p>
      {mayHideEntries(document, 'combo') && (
        <p className="notice">
          Some combos may be missing here, because the file defines them with macros or conditional code. They are kept as
          they are.
        </p>
      )}
      {shown.length === 0 && <p>{combos.length === 0 ? 'This keymap has no combos.' : 'No combo is active on this layer.'}</p>}
      <ul className="entries">
        {shown.map((combo) => {
          const outside = combo.keyPositions.filter(({ value }) => value === null || value >= layout.keys.length);
          return (
            <li key={combo.node}>
              <KeyMap layout={layout} selected={positionsOf(combo.keyPositions)} />
              <div className="entry-text">
                <h2>{combo.name}</h2>
                <p>
                  <code>{combo.binding.text}</code>
                </p>
                <p className="muted">
                  Keys {combo.keyPositions.map(({ text }) => text).join(', ')} ·{' '}
                  {combo.layers.length === 0
                    ? 'every layer'
                    : combo.layers.map((text) => describeLayer(document, options, text)).join(', ')}
                </p>
                {outside.length > 0 && (
                  <p className="problem">Not on this keyboard layout: {outside.map(({ text }) => text).join(', ')}</p>
                )}
                {combo.readOnly !== null && <p className="muted">Read-only: {combo.readOnly}.</p>}
              </div>
              <div className="entry-actions">
                <button type="button" disabled={combo.readOnly !== null} aria-label={`Edit ${combo.name}`} onClick={() => setEditing({ combo, isNew: false })}>
                  Edit
                </button>
                <button type="button" disabled={combo.readOnly !== null} aria-label={`Duplicate ${combo.name}`} onClick={() => setEditing({ combo, isNew: true })}>
                  Duplicate
                </button>
                <button type="button" disabled={combo.readOnly !== null} aria-label={`Delete ${combo.name}`} onClick={() => onDelete(combo)}>
                  Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {editing && (
        <ComboDialog
          combo={editing.combo}
          isNew={editing.isNew}
          context={context}
          layout={layout}
          options={options}
          base={base}
          onSubmit={(change) => {
            const error = editing.isNew ? onAdd(change) : onChange(editing.combo!, change);
            if (error === null) setEditing(null);
            return error;
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function ComboDialog({
  combo,
  isNew,
  context,
  layout,
  options,
  base,
  onSubmit,
  onClose,
}: {
  readonly combo: Combo | null;
  readonly isNew: boolean;
  readonly context: LabelContext;
  readonly layout: Layout;
  readonly options: readonly LayerOption[];
  readonly base: Layer | undefined;
  readonly onSubmit: (change: EntryChange) => string | null;
  readonly onClose: () => void;
}) {
  const { document } = context;
  const [name, setName] = useState(combo ? (isNew ? `${combo.name}_copy` : combo.name) : '');
  const [positions, setPositions] = useState<readonly NumberCell[]>(combo?.keyPositions ?? []);
  const [binding, setBinding] = useState<LooseBinding>(combo?.binding ?? { text: '&kp ESC', behavior: 'kp', params: [{ text: 'ESC' }] });
  const [kinds, setKinds] = useState<readonly ParamKind[]>(combo ? [] : ['keycode']);
  const [layers, setLayers] = useState<readonly string[]>(combo?.layers ?? []);
  const [timeout, setTimeoutMs] = useState(combo?.timeoutMs ?? '');
  const [idle, setIdle] = useState(combo?.requirePriorIdleMs ?? '');
  const [slow, setSlow] = useState(combo?.slowRelease ?? false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const outside = positions.filter(({ value }) => value === null || value >= layout.keys.length);
  const toggle = (key: number): void =>
    setPositions((old) => {
      const rest = old.filter(({ value }) => value !== key);
      if (rest.length < old.length) return rest;
      const at = rest.findIndex(({ value }) => value !== null && value > key);
      return rest.toSpliced(at === -1 ? rest.length : at, 0, { text: String(key), value: key });
    });
  const validTime = (text: string, before: string | null | undefined): boolean =>
    text.trim() === '' || /^\d+$/.test(text.trim()) || text === before;
  const problem =
    name.trim() === ''
      ? 'Enter a name.'
      : positions.length < 2
        ? 'Choose at least two keys.'
        : validTime(timeout, combo?.timeoutMs) && validTime(idle, combo?.requirePriorIdleMs)
          ? null
          : 'Times are whole numbers of milliseconds.';

  const submit = (): void => {
    const time = (text: string): string | null => (text.trim() === '' ? null : cells([text.trim()]));
    setError(
      onSubmit({
        name: name.trim(),
        kinds,
        properties: {
          'timeout-ms': time(timeout),
          'require-prior-idle-ms': time(idle),
          'key-positions': cells(positions.map(({ text }) => text)),
          layers: layers.length === 0 ? null : cells(layers),
          'slow-release': slow || null,
          bindings: cells([binding.text]),
        },
      }),
    );
  };
  const label = keyLabel(binding, context);

  return (
    <>
      <Dialog title={isNew ? 'Add combo' : `Edit ${combo!.name}`} onClose={onClose} wide>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (problem === null) submit();
          }}
        >
          <label className="field">
            Name
            <input value={name} spellCheck={false} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className="field">
            Keys to press together
            <Keyboard
              layout={layout}
              bindings={base?.bindings?.items ?? []}
              context={context}
              editable
              selected={positionsOf(positions)}
              onSelect={toggle}
            />
            {outside.length > 0 && (
              <p>
                Not on this keyboard layout:{' '}
                {outside.map((cell) => (
                  <button key={cell.text} type="button" onClick={() => setPositions(positions.filter((other) => other !== cell))}>
                    Remove {cell.text}
                  </button>
                ))}
              </p>
            )}
          </div>
          <div className="field">
            Result
            <button type="button" className="binding-button" onClick={() => setChoosing(true)}>
              <code>{binding.text}</code> <span className="muted">Change…</span>
            </button>
            {label.problem && <span className="problem">{label.problem}</span>}
          </div>
          <LayerChecks
            title="Only on these layers (none selected means every layer)"
            document={document}
            options={options}
            value={layers}
            onChange={setLayers}
          />
          <div className="times">
            <label className="field">
              Press within (ms)
              <input value={timeout} inputMode="numeric" placeholder="50" onChange={(event) => setTimeoutMs(event.target.value)} />
            </label>
            <label className="field">
              Only after a pause of (ms)
              <input value={idle} inputMode="numeric" placeholder="No pause needed" onChange={(event) => setIdle(event.target.value)} />
            </label>
            <label>
              <input type="checkbox" checked={slow} onChange={(event) => setSlow(event.target.checked)} /> Hold until all keys
              are released
            </label>
          </div>
          {error !== null && <p role="alert">{error}</p>}
          <footer>
            <span className="muted">{problem}</span>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={problem !== null}>
              {isNew ? 'Add combo' : 'Apply'}
            </button>
          </footer>
        </form>
      </Dialog>
      {choosing && (
        <BindingEditor
          title="Combo result"
          binding={binding}
          context={context}
          onApply={(next) => {
            const parsed = parseLooseBinding(document, next.text);
            if (!parsed) return 'This is not a single binding';
            setBinding(parsed);
            setKinds(next.kinds);
            setChoosing(false);
            return null;
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  );
}

