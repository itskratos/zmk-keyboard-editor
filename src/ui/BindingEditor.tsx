import { useState } from 'react';
import type { BehaviorInfo, LooseBinding, ParamKind } from '../core';
import { COMMAND_KINDS } from '../core';
import { type LabelContext, paramLabel } from '../editor/labels';
import { Dialog } from './Dialog';
import { KIND_NAMES, ParamEditor } from './ParamEditor';

export interface NewBinding {
  readonly text: string;
  readonly kinds: readonly ParamKind[];
}

/** Keep what still makes sense when switching behavior, e.g. the key from `&kp` to `&mt`. */
function carryOver(from: BehaviorInfo | undefined, values: readonly string[], to: BehaviorInfo): string[] {
  const left = (from?.params ?? []).map((kind, i) => ({ kind, value: values[i] ?? '' }));
  if (to.params.some((kind) => COMMAND_KINDS.has(kind))) return left[0]?.kind === to.params[0] ? [...values] : [];
  // From the end, because the last parameter is the tapped key.
  return to.params.map((_, i) => i).toReversed().reduce<string[]>((result, i) => {
    const match = left.findLastIndex(({ kind }) => kind === to.params[i]);
    result[i] = match === -1 ? '' : left.splice(match, 1)[0]!.value;
    return result;
  }, []);
}

const paramTitle = (info: BehaviorInfo, i: number): string => {
  const kind = KIND_NAMES[info.params[i]!];
  if (info.sensor) return `${i === 0 ? 'Clockwise' : 'Counterclockwise'}`;
  if (info.compatible === 'zmk,behavior-hold-tap') return `${i === 0 ? 'Hold' : 'Tap'} ${kind.toLowerCase()}`;
  return info.params.length > 1 ? `${kind} ${i + 1}` : kind;
};

export function BindingEditor({
  title,
  binding,
  sensor = false,
  isNew = false,
  context,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly binding: LooseBinding;
  /** Choose from the behaviors for encoders instead of those for keys. */
  readonly sensor?: boolean;
  /** The binding is a suggestion, so applying it unchanged matters. */
  readonly isNew?: boolean;
  readonly context: LabelContext;
  /** Returns an error message, or null if the binding was changed. */
  readonly onApply: (binding: NewBinding) => string | null;
  readonly onClose: () => void;
}) {
  const { behaviors } = context;
  const [behavior, setBehavior] = useState(binding.behavior);
  const [values, setValues] = useState<readonly string[]>(binding.params.map((param) => param.text));
  const [raw, setRaw] = useState<string | null>(
    binding.alias || !behaviors.has(binding.behavior) ? binding.text : null,
  );
  const [active, setActive] = useState(Math.max(0, (behaviors.get(binding.behavior)?.params.length ?? 1) - 1));
  const [error, setError] = useState<string | null>(null);
  const info = behaviors.get(behavior);
  // Encoder behaviors take one plain command per direction instead.
  const isCommand = !sensor && (info?.params.some((kind) => COMMAND_KINDS.has(kind)) ?? false);
  const slots = isCommand ? [0] : (info?.params ?? []).map((_, i) => i);
  const shown = Math.min(active, slots.length - 1);

  const cells = isCommand ? values : slots.map((i) => values[i] ?? '');
  const text = raw ?? [`&${behavior}`, ...cells].join(' ');
  const complete = raw !== null ? raw.trim() !== '' : (!isCommand || cells.length > 0) && cells.every((v) => v.trim() !== '');

  const available = [...behaviors.values()].filter((b) => b.sensor === sensor && !b.macroControl);
  const list = (custom: boolean) =>
    available
      .filter((b) => b.custom === custom)
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((b) => (
        <option key={b.label} value={b.label}>
          {b.name} (&{b.label})
        </option>
      ));

  const apply = (): void => {
    const kinds = raw === null ? (info?.params ?? []) : [];
    if (!isNew && text.trim() === binding.text) onClose();
    else setError(onApply({ text: text.trim(), kinds }));
  };

  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (complete) apply();
        }}
      >
        {raw === null ? (
          <>
            <label className="field">
              Behavior
              <select
                value={behavior}
                onChange={(event) => {
                  const next = behaviors.get(event.target.value)!;
                  setValues(carryOver(info, values, next));
                  setBehavior(next.label);
                  setActive(next.params.length - 1);
                  setError(null);
                }}
              >
                {available.some((b) => b.custom) && <optgroup label="Defined in this keymap">{list(true)}</optgroup>}
                <optgroup label="ZMK">{list(false)}</optgroup>
              </select>
            </label>
            {info && slots.length > 1 && (
              <div className="tabs">
                {slots.map((i) => (
                  <button key={i} type="button" aria-pressed={i === shown} onClick={() => setActive(i)}>
                    {paramTitle(info, i)}: <strong>{values[i] ? paramLabel(info.params[i]!, [values[i]], context).text || values[i] : 'not set'}</strong>
                  </button>
                ))}
              </div>
            )}
            {info && shown >= 0 && (
              <div className="param">
                {slots.length === 1 && <h3>{paramTitle(info, 0)}</h3>}
                <ParamEditor
                  key={`${behavior}:${shown}`}
                  kind={info.params[shown]!}
                  position={shown}
                  values={values}
                  context={context}
                  single={sensor}
                  onChange={(next) => {
                    setValues(next);
                    setError(null);
                  }}
                />
              </div>
            )}
          </>
        ) : (
          <label className="field">
            Binding as text
            <input value={raw} spellCheck={false} onChange={(event) => setRaw(event.target.value)} />
          </label>
        )}
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <code>{text}</code>
          <button
            type="button"
            className="link"
            onClick={() => {
              if (raw === null) setRaw(text);
              else {
                setRaw(null);
                if (!info) setBehavior(sensor ? 'inc_dec_kp' : 'kp');
              }
            }}
          >
            {raw === null ? 'Edit as text' : 'Back to the picker'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!complete}>
            Apply
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
