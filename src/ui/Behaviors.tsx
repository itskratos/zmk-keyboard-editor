import { useState } from 'react';
import {
  type BehaviorChange,
  type BehaviorInfo,
  behaviorType,
  type BehaviorType,
  type BuiltinBehavior,
  COMMAND_KINDS,
  CREATABLE_TYPES,
  type CustomBehavior,
  isMacro,
  type Layer,
  type Layout,
  type LooseBinding,
  mayHideEntries,
  type ParamKind,
  parseLooseBinding,
  readCustomBehaviors,
  readReconfigurations,
  type Reconfiguration,
} from '../core';
import type { LabelContext } from '../editor/labels';
import { BindingEditor } from './BindingEditor';
import { Dialog } from './Dialog';
import { changedSettings, Settings, settingsProblem, type SettingValues } from './Settings';

export interface BehaviorEdit {
  readonly label: string;
  readonly settings: BehaviorChange['settings'];
  readonly bindings?: readonly string[] | undefined;
  /** Parameter kinds that are used, to include the headers they need. */
  readonly kinds: readonly ParamKind[];
}

export interface BehaviorActions {
  /** These return an error message, or null on success. */
  readonly onAdd: (compatible: string, change: BehaviorEdit) => string | null;
  readonly onChange: (node: number, change: BehaviorEdit) => string | null;
  readonly onDelete: (node: number) => void;
}

/** Labels are C identifiers; suggest one that is free. */
export function freeLabel(context: LabelContext, wanted: string): string {
  const taken = (label: string): boolean =>
    context.behaviors.has(label) || context.document.nodes.some((node) => node.labels.includes(label));
  let label = wanted;
  for (let i = 2; taken(label); i++) label = `${wanted}_${i}`;
  return label;
}
export const labelProblem = (context: LabelContext, label: string, own: string | null): string | null => {
  if (label === own) return null;
  if (!/^[A-Za-z_]\w*$/.test(label)) return 'Enter a name of letters, digits and _ that does not start with a digit.';
  return freeLabel(context, label) === label ? null : `&${label} is already used.`;
};
export const plural = (count: number, what: string): string => `${count} ${what}${count === 1 ? '' : 's'}`;

const summarize = (settings: Readonly<Record<string, string | boolean>>): string =>
  Object.entries(settings)
    .filter(([name]) => !/^(compatible|label|display-name|#.*)$/.test(name))
    .map(([name, value]) => (value === true ? name : value === false ? `${name} off` : `${name} ${value.replace(/[<>"]/g, '')}`))
    .join(' · ');

export function EntryActions({
  name,
  entry,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  readonly name: string;
  readonly entry: { readonly readOnly: string | null; readonly uses?: number };
  readonly onEdit: () => void;
  readonly onDuplicate?: () => void;
  readonly onDelete: () => void;
}) {
  const used = (entry.uses ?? 0) > 0;
  const disabled = entry.readOnly !== null;
  return (
    <div className="entry-actions">
      <button type="button" disabled={disabled} aria-label={`Edit ${name}`} onClick={onEdit}>
        Edit
      </button>
      {onDuplicate && (
        <button type="button" disabled={disabled} aria-label={`Duplicate ${name}`} onClick={onDuplicate}>
          Duplicate
        </button>
      )}
      <button
        type="button"
        disabled={disabled || used}
        title={used ? 'Remove it from the keymap first' : undefined}
        aria-label={`Delete ${name}`}
        onClick={onDelete}
      >
        Delete
      </button>
    </div>
  );
}

interface Shared {
  readonly context: LabelContext;
  readonly layout: Layout;
  readonly base: Layer | undefined;
}

export function Behaviors({
  builtins,
  onConfigure,
  onAdd,
  onChange,
  onDelete,
  ...shared
}: Shared &
  BehaviorActions & {
    readonly builtins: readonly BuiltinBehavior[];
    readonly onConfigure: (change: BehaviorEdit) => string | null;
  }) {
  const { document } = shared.context;
  const [editing, setEditing] = useState<{ behavior: CustomBehavior | null; isNew: boolean } | null>(null);
  const [configuring, setConfiguring] = useState<Reconfiguration | 'new' | null>(null);
  const custom = readCustomBehaviors(document).filter(({ compatible }) => !isMacro(compatible));
  const configurable = builtins.filter(({ compatible }) => behaviorType(compatible));
  const changed = readReconfigurations(document, new Set(configurable.map(({ label }) => label)));
  const nameOf = (label: string): string => shared.context.behaviors.get(label)?.name ?? label;
  return (
    <>
      <div className="layer-header">
        <h1>Behaviors</h1>
        <button type="button" onClick={() => setEditing({ behavior: null, isNew: true })}>
          Add behavior
        </button>
      </div>
      <p className="muted">Your own key actions, such as home row mods or tap dances. Choose them for a key like any other.</p>
      {mayHideEntries(document, 'behavior') && (
        <p className="notice">
          Some behaviors may be missing here, because the file defines them with macros or conditional code. They are kept as
          they are.
        </p>
      )}
      {custom.length === 0 && <p>This keymap has no behaviors of its own.</p>}
      <ul className="entries">
        {custom.map((behavior) => (
          <li key={behavior.node}>
            <div className="entry-text">
              <h2>
                &{behavior.label || behavior.name}{' '}
                <span className="muted">{behaviorType(behavior.compatible)?.title ?? behavior.compatible}</span>
              </h2>
              {behavior.bindings.length > 0 && (
                <p>
                  <code>{behavior.bindings.map(({ text }) => text).join(', ')}</code>
                </p>
              )}
              <p className="muted">{[summarize(behavior.settings), `used ${plural(behavior.uses, 'time')}`].filter(Boolean).join(' · ')}</p>
              {behavior.readOnly !== null && <p className="muted">Read-only: {behavior.readOnly}.</p>}
            </div>
            <EntryActions
              name={behavior.label}
              entry={behavior}
              onEdit={() => setEditing({ behavior, isNew: false })}
              onDuplicate={() => setEditing({ behavior, isNew: true })}
              onDelete={() => onDelete(behavior.node)}
            />
          </li>
        ))}
      </ul>

      <div className="layer-header">
        <h2>Changes to ZMK’s behaviors</h2>
        <button type="button" onClick={() => setConfiguring('new')}>
          Change a ZMK behavior
        </button>
      </div>
      <p className="muted">These settings apply everywhere the behavior is used.</p>
      <ul className="entries">
        {changed.map((entry) => (
          <li key={entry.node}>
            <div className="entry-text">
              <h2>
                &{entry.label} <span className="muted">{nameOf(entry.label)}</span>
              </h2>
              <p className="muted">{summarize(entry.settings) || 'Nothing is changed.'}</p>
              {entry.readOnly !== null && <p className="muted">Read-only: {entry.readOnly}.</p>}
            </div>
            <EntryActions
              name={`changes to ${entry.label}`}
              entry={entry}
              onEdit={() => setConfiguring(entry)}
              onDelete={() => onDelete(entry.node)}
            />
          </li>
        ))}
      </ul>

      {editing && (
        <BehaviorDialog
          {...shared}
          {...editing}
          onSubmit={(compatible, change) => {
            const error = editing.isNew ? onAdd(compatible, change) : onChange(editing.behavior!.node, change);
            if (error === null) setEditing(null);
            return error;
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {configuring && (
        <ConfigureDialog
          {...shared}
          entry={configuring === 'new' ? null : configuring}
          choices={configurable.filter(({ label }) => !document.nodes.some((node) => node.name === `&${label}` || node.labels.includes(label)))}
          builtins={builtins}
          nameOf={nameOf}
          onSubmit={(change) => {
            const error = configuring === 'new' ? onConfigure(change) : onChange(configuring.node, change);
            if (error === null) setConfiguring(null);
            return error;
          }}
          onClose={() => setConfiguring(null)}
        />
      )}
    </>
  );
}

const quote = (text: string): string => `"${text}"`;
const unquote = (value: unknown): string => (typeof value === 'string' ? value.replace(/^"|"$/g, '') : '');

function BehaviorDialog({
  behavior,
  isNew,
  context,
  layout,
  base,
  onSubmit,
  onClose,
}: Shared & {
  readonly behavior: CustomBehavior | null;
  readonly isNew: boolean;
  readonly onSubmit: (compatible: string, change: BehaviorEdit) => string | null;
  readonly onClose: () => void;
}) {
  const { behaviors } = context;
  const [type, setType] = useState<BehaviorType>(() => behaviorType(behavior?.compatible ?? '') ?? CREATABLE_TYPES[0]!);
  const [label, setLabel] = useState(() => (behavior ? (isNew ? freeLabel(context, `${behavior.label}_copy`) : behavior.label) : ''));
  const [before] = useState<SettingValues>(behavior?.settings ?? {});
  const initial = (of: BehaviorType): SettingValues => ({
    ...(of.settings.some(({ name }) => name === 'tapping-term-ms') && { 'tapping-term-ms': '<200>' }),
    ...(of.settings.some(({ name }) => name === 'release-after-ms') && { 'release-after-ms': '<1000>' }),
    ...(of.compatible === 'zmk,behavior-mod-morph' && { mods: '<(MOD_LSFT|MOD_RSFT)>' }),
    ...(of.compatible === 'zmk,behavior-caps-word' && { 'continue-list': '<UNDER BSPC DEL>' }),
  });
  const [values, setValues] = useState<SettingValues>(behavior ? before : initial(type));
  const [bindings, setBindings] = useState<readonly string[]>(
    behavior ? behavior.bindings.map(({ text }) => text) : (type.bindings?.initial ?? []),
  );
  const [kinds, setKinds] = useState<readonly ParamKind[]>([]);
  const [error, setError] = useState<string | null>(null);

  const known = new Set(['compatible', 'label', 'display-name', '#binding-cells', '#sensor-binding-cells', ...type.settings.map((s) => s.name)]);
  const others = Object.keys(before).filter((name) => !known.has(name));
  const problem =
    labelProblem(context, label, isNew ? null : (behavior?.label ?? null)) ??
    (/["\\]/.test(unquote(values['display-name'])) ? 'The title cannot contain " or \\.' : null) ??
    settingsProblem(type.settings, values, before, context, true);

  const submit = (): void => {
    // `label` has to be unique in older ZMK versions, and the rest is written by `addBehavior`.
    const { compatible: _, label: __, '#binding-cells': ___, '#sensor-binding-cells': ____, ...copied } = values;
    setError(
      onSubmit(type.compatible, {
        label,
        settings: isNew ? changedSettings(copied, {}) : changedSettings(values, before),
        ...(type.bindings && { bindings }),
        // Names of modifiers come with those of keys.
        kinds: [...kinds, ...(type.settings.some(({ kind }) => kind === 'mods' || kind === 'keycodes') ? (['keycode'] as const) : [])],
      }),
    );
  };

  return (
    <Dialog title={isNew ? 'Add behavior' : `Edit &${behavior!.label}`} onClose={onClose} wide>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (problem === null) submit();
        }}
      >
        {!behavior && (
          <label className="field">
            Type
            <select
              value={type.compatible}
              onChange={(event) => {
                const next = behaviorType(event.target.value)!;
                setType(next);
                setValues(initial(next));
                setBindings(next.bindings?.initial ?? []);
              }}
            >
              {CREATABLE_TYPES.map(({ compatible, title }) => (
                <option key={compatible} value={compatible}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted">{type.description}</p>
        <div className="times">
          <label className="field">
            Name in the keymap file
            <input value={label} spellCheck={false} placeholder="e.g. hm" onChange={(event) => setLabel(event.target.value.replace(/^&/, ''))} />
          </label>
          <label className="field">
            Title (optional)
            <input
              value={unquote(values['display-name'])}
              onChange={(event) => setValues({ ...values, 'display-name': event.target.value === '' ? undefined : quote(event.target.value) })}
            />
          </label>
        </div>
        {type.bindings && (
          <BindingSlots
            spec={type.bindings}
            sensor={type.sensor ?? false}
            own={behavior && !isNew ? behavior.label : null}
            value={bindings}
            behaviors={behaviors}
            context={context}
            onChange={(next, used = []) => {
              setBindings(next);
              setKinds([...kinds, ...used]);
            }}
          />
        )}
        <Settings
          key={type.compatible}
          specs={type.settings}
          values={values}
          layout={layout}
          base={base}
          context={context}
          onChange={setValues}
        />
        {others.length > 0 && <p className="muted">Kept as they are: {others.join(', ')}.</p>}
        {!isNew && behavior!.uses > 0 && (
          <p className="muted">
            Used {plural(behavior!.uses, 'time')} in this keymap. A new name is changed there too.
          </p>
        )}
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <span className="muted">{problem}</span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={problem !== null}>
            {isNew ? 'Add behavior' : 'Apply'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/** The actions a behavior chooses between. */
function BindingSlots({
  spec,
  sensor,
  own,
  value,
  behaviors,
  context,
  onChange,
}: {
  readonly spec: NonNullable<BehaviorType['bindings']>;
  readonly sensor: boolean;
  /** The behavior itself, which cannot be used inside itself. */
  readonly own: string | null;
  readonly value: readonly string[];
  readonly behaviors: ReadonlyMap<string, BehaviorInfo>;
  readonly context: LabelContext;
  readonly onChange: (value: readonly string[], kinds?: readonly ParamKind[]) => void;
}) {
  const [choosing, setChoosing] = useState<number | null>(null);
  const titleOf = (i: number): string => spec.titles[i] ?? `${i + 1} taps`;
  // Only one value is passed on, so commands with their own value do not fit, except for encoders.
  const usable = [...behaviors.values()]
    .filter((b) => !b.macroControl && !b.sensor && b.label !== own && b.params.length <= 1)
    .filter((b) => sensor || !b.params.some((kind) => COMMAND_KINDS.has(kind)))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const chosen: LooseBinding | null = choosing === null ? null : parseLooseBinding(context.document, value[choosing] ?? '&kp A');
  return (
    <>
      <div className={spec.kind === 'names' ? 'times' : 'field'}>
        {value.map((text, i) =>
          spec.kind === 'names' ? (
            // A slot's position is its identity.
            // eslint-disable-next-line react/no-array-index-key
            <label key={i} className="field">
              {titleOf(i)}
              <select value={text} onChange={(event) => onChange(value.with(i, event.target.value))}>
                {!usable.some((b) => `&${b.label}` === text) && <option value={text}>{text}</option>}
                {usable.map((b) => (
                  <option key={b.label} value={`&${b.label}`}>
                    {b.name} (&{b.label})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            // eslint-disable-next-line react/no-array-index-key
            <div key={i} className="slot">
              <span>{titleOf(i)}</span>
              <button type="button" className="binding-button" aria-label={`${titleOf(i)}: ${text}`} onClick={() => setChoosing(i)}>
                <code>{text}</code> <span className="muted">Change…</span>
              </button>
              {spec.open && value.length > 1 && (
                <button type="button" aria-label={`Remove ${titleOf(i)}`} onClick={() => onChange(value.toSpliced(i, 1))}>
                  Remove
                </button>
              )}
            </div>
          ),
        )}
        {spec.open && (
          <button type="button" className="binding-button" onClick={() => setChoosing(value.length)}>
            Add action for {titleOf(value.length)}
          </button>
        )}
      </div>
      {choosing !== null && chosen && (
        <BindingEditor
          title={titleOf(choosing)}
          binding={chosen}
          isNew={choosing === value.length}
          context={context}
          onApply={({ text, kinds }) => {
            const parsed = parseLooseBinding(context.document, text);
            if (!parsed) return 'This is not a single binding';
            if (parsed.behavior === own) return 'A behavior cannot use itself';
            onChange(value.toSpliced(choosing, 1, parsed.text), kinds);
            setChoosing(null);
            return null;
          }}
          onClose={() => setChoosing(null)}
        />
      )}
    </>
  );
}

function ConfigureDialog({
  entry,
  choices,
  builtins,
  nameOf,
  context,
  layout,
  base,
  onSubmit,
  onClose,
}: Shared & {
  readonly entry: Reconfiguration | null;
  readonly choices: readonly BuiltinBehavior[];
  readonly builtins: readonly BuiltinBehavior[];
  readonly nameOf: (label: string) => string;
  readonly onSubmit: (change: BehaviorEdit) => string | null;
  readonly onClose: () => void;
}) {
  const [label, setLabel] = useState(entry?.label ?? choices.find((b) => b.label === 'mt')?.label ?? choices[0]?.label ?? '');
  const before: SettingValues = entry?.settings ?? {};
  const [values, setValues] = useState<SettingValues>(before);
  const [error, setError] = useState<string | null>(null);
  const builtin = builtins.find((b) => b.label === label);
  const specs = behaviorType(builtin?.compatible ?? '')?.settings ?? [];
  const settings = changedSettings(values, before);
  const others = [
    ...Object.keys(before).filter((name) => !specs.some((spec) => spec.name === name)),
    ...(entry && entry.bindings.length > 0 ? ['bindings'] : []),
  ];
  const problem =
    settingsProblem(specs, values, before, context, false) ??
    (Object.keys(settings).length === 0 && !entry ? 'Change at least one setting.' : null);
  return (
    <Dialog title={entry ? `Change &${entry.label}` : 'Change a ZMK behavior'} onClose={onClose} wide>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (problem === null) setError(onSubmit({ label, settings, kinds: 'mods' in settings || 'continue-list' in settings ? ['keycode'] : [] }));
        }}
      >
        {!entry && (
          <label className="field">
            Behavior
            <select
              value={label}
              onChange={(event) => {
                setLabel(event.target.value);
                setValues({});
              }}
            >
              {choices.map((choice) => (
                <option key={choice.label} value={choice.label}>
                  {nameOf(choice.label)} (&{choice.label})
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted">Empty settings keep ZMK’s value.</p>
        <Settings
          key={label}
          specs={specs}
          values={values}
          defaults={builtin?.settings ?? {}}
          layout={layout}
          base={base}
          context={context}
          onChange={setValues}
        />
        {others.length > 0 && <p className="muted">Kept as they are: {others.join(', ')}.</p>}
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <span className="muted">{problem}</span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={problem !== null}>
            Apply
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
