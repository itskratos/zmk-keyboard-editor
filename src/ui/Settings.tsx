import { useState } from 'react';
import {
  type BehaviorChange,
  formatMods,
  type Layer,
  type Layout,
  numberCells,
  parseMods,
  type SettingSpec,
} from '../core';
import { findKeycode } from '../data';
import { keycodeLabel, type LabelContext } from '../editor/labels';
import { PositionPicker } from './EntryParts';

export type SettingValues = Readonly<Record<string, string | boolean | undefined>>;

const inner = (text: string): string => text.replace(/^\s*<\s*|\s*>\s*$/g, '');
const MODS = [
  ['LCTL', 'Left Ctrl'], ['LSFT', 'Left Shift'], ['LALT', 'Left Alt'], ['LGUI', 'Left GUI'],
  ['RCTL', 'Right Ctrl'], ['RSFT', 'Right Shift'], ['RALT', 'Right Alt'], ['RGUI', 'Right GUI'],
] as const;

/** What is wrong with the changed values, or null. */
export function settingsProblem(
  specs: readonly SettingSpec[],
  values: SettingValues,
  before: SettingValues,
  context: LabelContext,
  needRequired: boolean,
): string | null {
  for (const { name, title, kind, required } of specs) {
    const value = values[name];
    if (value === undefined) {
      if (required && needRequired) return `“${title}” is needed.`;
      continue;
    }
    if (typeof value !== 'string' || value === before[name]) continue;
    if (kind === 'number' && !/^<\d+>$/.test(value)) return `“${title}” has to be a whole number.`;
    if (kind === 'keycodes') {
      const unknown = inner(value)
        .split(/\s+/)
        .filter((code) => !findKeycode(code) && !context.document.defines.some((define) => define.name === code));
      if (unknown.length > 0) return `${unknown.join(', ')} is not a known key.`;
    }
  }
  return null;
}

/** Only what differs, so that everything else stays as it is written. */
export const changedSettings = (values: SettingValues, before: SettingValues): BehaviorChange['settings'] =>
  Object.fromEntries(
    [...new Set([...Object.keys(before), ...Object.keys(values)])]
      .filter((name) => values[name] !== before[name])
      .map((name) => [name, values[name] ?? null]),
  );

export function Settings({
  specs,
  values,
  defaults = {},
  layout,
  base,
  context,
  onChange,
}: {
  readonly specs: readonly SettingSpec[];
  readonly values: SettingValues;
  /** What a built-in behavior has if nothing is set here. */
  readonly defaults?: SettingValues;
  readonly layout: Layout;
  readonly base: Layer | undefined;
  readonly context: LabelContext;
  readonly onChange: (values: SettingValues) => void;
}) {
  const set = (name: string, value: string | boolean | undefined): void => {
    const { [name]: _, ...rest } = values;
    onChange(value === undefined ? rest : { ...rest, [name]: value });
  };
  const numbers = specs.filter(({ kind }) => kind === 'number');
  const flags = specs.filter(({ kind }) => kind === 'flag');
  const text = (name: string): string | undefined => {
    const value = values[name];
    return typeof value === 'string' ? value : undefined;
  };
  const fallbackOf = ({ name, fallback }: SettingSpec): string | undefined => {
    const value = defaults[name];
    return typeof value === 'string' ? inner(value).replaceAll('"', '') : fallback;
  };

  return (
    <>
      {specs.map((spec) => {
        const { name, title, kind, choices = [] } = spec;
        const value = text(name);
        if (kind === 'choice') {
          const current = value?.replaceAll('"', '');
          const fallback = fallbackOf(spec);
          const describe = (id: string): string => choices.find(([choice]) => choice === id)?.[1] ?? id;
          return (
            <label key={name} className="field">
              {title}
              <select value={current ?? ''} onChange={(event) => set(name, event.target.value === '' ? undefined : `"${event.target.value}"`)}>
                <option value="">Not set{fallback && `: ${describe(fallback)}`}</option>
                {current !== undefined && !choices.some(([choice]) => choice === current) && <option value={current}>{current}</option>}
                {choices.map(([choice, label]) => (
                  <option key={choice} value={choice}>
                    {label} ({choice})
                  </option>
                ))}
              </select>
            </label>
          );
        }
        if (kind === 'mods') {
          const mods = parseMods(value ?? '<>');
          const fallback = fallbackOf(spec);
          return (
            <fieldset key={name} className="modifiers">
              <legend>
                {title}
                {fallback && value === undefined && ` (${fallback.replace(/MOD_|[()]/g, '').replaceAll('|', ', ')} if none is chosen)`}
              </legend>
              {mods === null ? (
                <span>
                  <code>{value}</code> <span className="muted">is kept as it is.</span>
                </span>
              ) : (
                MODS.map(([mod, label]) => (
                  <label key={mod}>
                    <input
                      type="checkbox"
                      checked={mods.includes(mod)}
                      onChange={(event) => {
                        const next = event.target.checked ? [...mods, mod] : mods.filter((other) => other !== mod);
                        set(name, next.length === 0 ? undefined : formatMods(next));
                      }}
                    />{' '}
                    {label}
                  </label>
                ))
              )}
            </fieldset>
          );
        }
        if (kind === 'positions') {
          const cells = numberCells(context.document, value ?? '');
          return (
            <details key={name} className="field" open={cells.length > 0}>
              <summary>
                {title}: {cells.length === 0 ? 'any key' : `${cells.length} chosen`}
              </summary>
              <PositionPicker
                layout={layout}
                base={base}
                context={context}
                value={cells}
                onChange={(next) => set(name, next.length === 0 ? undefined : `<${next.map((cell) => cell.text).join(' ')}>`)}
              />
              {cells.length > 0 && (
                <button type="button" onClick={() => set(name, undefined)}>
                  Clear
                </button>
              )}
            </details>
          );
        }
        if (kind === 'keycodes') {
          return <KeyList key={name} title={title} value={value} fallback={fallbackOf(spec)} onChange={(next) => set(name, next)} />;
        }
        return null;
      })}
      {numbers.length > 0 && (
        <div className="times">
          {numbers.map((spec) => {
            const { name, title } = spec;
            return (
              <label key={name} className="field">
                {title}
                <input
                  value={inner(text(name) ?? '')}
                  inputMode="numeric"
                  placeholder={fallbackOf(spec) ?? ''}
                  onChange={(event) => set(name, event.target.value.trim() === '' ? undefined : `<${event.target.value.trim()}>`)}
                />
              </label>
            );
          })}
        </div>
      )}
      {flags.length > 0 && (
        <div className="field">
          {flags.map(({ name, title }) => {
            const isDefault = defaults[name] === true;
            return (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={isDefault ? values[name] !== false : values[name] === true}
                  // Turning off what ZMK sets has to be written down, turning off anything else does not.
                  onChange={({ target: { checked } }) => set(name, checked === isDefault ? undefined : checked)}
                />{' '}
                {title}
              </label>
            );
          })}
        </div>
      )}
    </>
  );
}

function KeyList({
  title,
  value,
  fallback,
  onChange,
}: {
  readonly title: string;
  readonly value: string | undefined;
  readonly fallback: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  // Kept as typed, so that spaces between names are not removed while typing.
  const [typed, setTyped] = useState(inner(value ?? ''));
  const codes = typed.split(/[\s,]+/).filter(Boolean);
  return (
    <label className="field">
      {title}
      <input
        value={typed}
        spellCheck={false}
        placeholder={fallback ?? 'e.g. UNDER BSPC DEL'}
        onChange={(event) => {
          setTyped(event.target.value);
          const next = event.target.value.split(/[\s,]+/).filter(Boolean);
          onChange(next.length === 0 ? undefined : `<${next.join(' ')}>`);
        }}
      />
      <span className="muted">
        {codes.length === 0 ? 'Key names, separated by spaces.' : codes.map((code) => keycodeLabel(code)).join(' · ')}
      </span>
    </label>
  );
}
