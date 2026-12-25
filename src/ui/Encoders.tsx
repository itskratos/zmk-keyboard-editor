import type { Layer } from '../core';
import { keyLabel, type LabelContext } from '../editor/labels';

/** The encoder (sensor) bindings of a layer. Their order is that of the keyboard's encoders. */
export function Encoders({
  layer,
  names,
  context,
  onSelect,
  onAdd,
  onRemove,
}: {
  readonly layer: Layer;
  /** Encoders of the keyboard as listed by ZMK, if it is known. */
  readonly names: readonly string[];
  readonly context: LabelContext;
  readonly onSelect: (binding: number) => void;
  readonly onAdd: () => void;
  readonly onRemove: () => void;
}) {
  const list = layer.sensorBindings;
  if (list && !list.certain) {
    return <p className="muted">This layer’s encoder bindings cannot be edited here and are kept as they are.</p>;
  }
  const items = list?.items ?? [];
  const tooMany = names.length > 0 && items.length > names.length;
  return (
    <section className="encoders">
      <h2>Encoders</h2>
      {items.length === 0 && (
        <p className="muted">Nothing is set on this layer, so encoders do what the layers below it say.</p>
      )}
      <div className="encoder-list">
        {items.map((binding, i) => {
          const { main, secondary, behavior, problem } = keyLabel(binding, context);
          const name = names[i]?.replaceAll('_', ' ') ?? `encoder ${i + 1}`;
          return (
            <button
              // An encoder's position is its identity.
              // eslint-disable-next-line react/no-array-index-key
              key={i}
              type="button"
              className="encoder"
              disabled={!layer.editable}
              title={[binding.text, problem].filter(Boolean).join('\n')}
              aria-label={`${name}: ${binding.text}`}
              onClick={() => onSelect(i)}
            >
              <span className="muted">{name}</span>
              <span className={problem ? 'problem' : ''}>
                {secondary ? (
                  <>
                    ↻ {secondary.text}
                    <br />↺ {main.text}
                  </>
                ) : (
                  main.text
                )}
              </span>
              <span className="muted">{behavior}</span>
            </button>
          );
        })}
      </div>
      {tooMany && (
        <p className="problem">
          ZMK lists {names.length} {names.length === 1 ? 'encoder' : 'encoders'} for this keyboard, so the firmware may not
          build with {items.length}.
        </p>
      )}
      {layer.editable && (
        <div className="layer-header">
          <button type="button" disabled={names.length > 0 && items.length >= names.length} onClick={onAdd}>
            Add encoder
          </button>
          {items.length > 0 && (
            <button type="button" onClick={onRemove}>
              Remove {items.length > 1 ? 'last encoder' : 'encoder'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
