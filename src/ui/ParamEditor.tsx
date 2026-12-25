import { useState } from 'react';
import { COMMAND_KINDS, type ParamKind } from '../core';
import { findKeycode, KEYCODE_GROUPS, KEYCODES } from '../data';
import { COMMAND_ALIASES, COMMANDS } from '../data/commands';
import { cssColor, formatKeycode, type Hsb, keycodeLabel, type LabelContext, parseHsb, parseKeycode } from '../editor/labels';
import { layerIndex, layerOptions } from '../editor/layers';

const MODIFIERS = [
  ['LC', 'Left Ctrl'], ['LS', 'Left Shift'], ['LA', 'Left Alt'], ['LG', 'Left GUI'],
  ['RC', 'Right Ctrl'], ['RS', 'Right Shift'], ['RA', 'Right Alt'], ['RG', 'Right GUI'],
] as const;

export const KIND_NAMES: Record<ParamKind, string> = {
  keycode: 'Key', layer: 'Layer', bluetooth: 'Command', underglow: 'Command', backlight: 'Command',
  output: 'Command', power: 'Command', 'mouse-button': 'Button', 'mouse-move': 'Direction',
  'mouse-scroll': 'Direction', hsb: 'Color', raw: 'Value',
};

interface EditorProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly context: LabelContext;
}

function KeycodeEditor({ value, onChange, context }: EditorProps) {
  const [query, setQuery] = useState('');
  const { modifiers, code } = parseKeycode(value);
  const current = findKeycode(code);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = KEYCODES.map((keycode) => {
    if (words.length === 0) return { keycode, rank: 0 };
    const names = [...keycode.names, ...keycode.deprecated, keycodeLabel(keycode.name)].map((n) => n.toLowerCase());
    const text = [...names, keycode.description.toLowerCase()].join(' ');
    if (!words.every((word) => text.includes(word))) return { keycode, rank: -1 };
    const whole = words.join(' ');
    return { keycode, rank: names.includes(whole) ? 3 : names.some((n) => n.startsWith(whole)) ? 2 : 1 };
  }).filter(({ rank }) => rank >= 0);
  const custom = context.document.defines.filter(
    (define) => findKeycode(parseKeycode(define.value).code) && words.every((w) => define.name.toLowerCase().includes(w)),
  );
  const groups: [string, { name: string; label: string; title: string }[]][] =
    words.length > 0
      ? [['Results', matches.toSorted((a, b) => b.rank - a.rank).slice(0, 80).map(({ keycode }) => option(keycode))]]
      : KEYCODE_GROUPS.map((group) => [group, matches.filter((m) => m.keycode.group === group).map((m) => option(m.keycode))]);
  if (custom.length > 0) {
    groups.push(['Defined in this file', custom.map(({ name, value: v }) => ({ name, label: name, title: v }))]);
  }
  const pick = (name: string): void => onChange(formatKeycode({ modifiers, code: name }));

  return (
    <div className="keycodes">
      <input
        type="search"
        placeholder="Search keys, e.g. volume or ("
        aria-label="Search keys"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          const [first] = groups[0]![1];
          if (event.key !== 'Enter' || words.length === 0) return;
          event.preventDefault();
          if (first) pick(first.name);
        }}
      />
      <fieldset className="modifiers">
        <legend>With modifiers</legend>
        {MODIFIERS.map(([name, title]) => (
          <label key={name}>
            <input
              type="checkbox"
              checked={modifiers.includes(name)}
              disabled={code === ''}
              onChange={(event) =>
                onChange(
                  formatKeycode({
                    modifiers: event.target.checked ? [...modifiers, name] : modifiers.filter((m) => m !== name),
                    code,
                  }),
                )
              }
            />
            {title}
          </label>
        ))}
      </fieldset>
      <div className="results">
        {groups.map(([group, options]) => (
          <section key={group} aria-label={group}>
            <h4>{group}</h4>
            {options.length === 0 && <p className="muted">Nothing found.</p>}
            {options.map(({ name, label, title }) => (
              <button
                key={name}
                type="button"
                className="option"
                aria-pressed={current ? current.name === name : code === name}
                aria-label={`${name}: ${title}`}
                title={`${name}: ${title}`}
                onClick={() => pick(name)}
              >
                {label}
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

const option = ({ name, description }: { name: string; description: string }) => ({
  name,
  label: keycodeLabel(name),
  title: description,
});

function LayerEditor({ value, onChange, context }: EditorProps) {
  const options = layerOptions(context.document, context.behaviors);
  const index = layerIndex(context.document, value);
  const selected = options.find((o) => o.index === index);
  return (
    <select aria-label="Layer" value={selected?.value ?? value} onChange={(event) => onChange(event.target.value)}>
      {!selected && <option value={value}>{value === '' ? 'Choose a layer' : value}</option>}
      {options.map((o) => (
        <option key={o.index} value={o.value}>
          {o.index}: {o.name}
          {o.define && ` (${o.define})`}
        </option>
      ))}
    </select>
  );
}

function ColorEditor({ value, onChange }: { readonly value: Hsb; readonly onChange: (value: Hsb) => void }) {
  const parts = [
    ['Hue', 360],
    ['Saturation', 100],
    ['Brightness', 100],
  ] as const;
  return (
    <div className="color">
      <span className="swatch" style={{ background: cssColor(value) }} />
      {parts.map(([name, max], i) => (
        <label key={name}>
          {name}
          <input
            type="range"
            min={0}
            max={max}
            value={value[i]}
            onChange={(event) => {
              const next: [number, number, number] = [...value];
              next[i] = event.target.valueAsNumber;
              onChange(next);
            }}
          />
          <output>{value[i]}</output>
        </label>
      ))}
    </div>
  );
}

const DEFAULT_COLOR: Hsb = [0, 100, 100];

/** Commands may take a second value, so this edits all cells of the binding. */
function CommandEditor({
  kind,
  values,
  single = false,
  onChange,
}: {
  readonly kind: ParamKind;
  readonly values: readonly string[];
  /** Offer only commands that fit in one cell. */
  readonly single?: boolean;
  readonly onChange: (values: string[]) => void;
}) {
  const commands = (COMMANDS[kind] ?? []).filter(({ value }) => !single || value === undefined || value === 'hsb');
  const [text = '', extra] = values;
  const name = text.replace(/\s*\([^]*$/, '');
  const selected = commands.find((c) => c.code === (COMMAND_ALIASES[name] ?? name));
  const value = selected?.value;
  const select = (code: string): void => {
    const next = commands.find((c) => c.code === code)?.value;
    if (next === 'hsb') onChange([`${code}(${DEFAULT_COLOR.join(',')})`]);
    else onChange(next ? [code, String(next.min)] : [code]);
  };
  return (
    <>
      <select aria-label={KIND_NAMES[kind]} value={selected?.code ?? text} onChange={(event) => select(event.target.value)}>
        {!selected && <option value={text}>{text || 'Choose'}</option>}
        {commands.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name} ({c.code})
          </option>
        ))}
      </select>
      {value === 'hsb' && (
        <ColorEditor
          value={parseHsb(text) ?? DEFAULT_COLOR}
          onChange={(color) => onChange([`${selected!.code}(${color.join(',')})`])}
        />
      )}
      {value && value !== 'hsb' && (
        <label>
          {value.label}{' '}
          <input
            // A name defined in the file is as good as a number.
            type={extra && !/^\d+$/.test(extra) ? 'text' : 'number'}
            min={value.min}
            max={value.max}
            value={extra ?? ''}
            onChange={(event) => onChange([text, event.target.value])}
          />
        </label>
      )}
    </>
  );
}

/** Edits the parameter at `position`, or all of them for behaviors that take a command. */
export function ParamEditor({
  kind,
  position,
  values,
  onChange,
  context,
  single = false,
}: {
  readonly kind: ParamKind;
  readonly position: number;
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  readonly context: LabelContext;
  /** Commands are single parameters, as for encoders, and not the whole binding. */
  readonly single?: boolean;
}) {
  const value = values[position] ?? '';
  const change = (next: string): void => {
    const result = [...values];
    while (result.length < position) result.push('');
    result[position] = next;
    onChange(result);
  };
  if (COMMAND_KINDS.has(kind) && single) {
    return <CommandEditor kind={kind} values={[value]} single onChange={([next = '']) => change(next)} />;
  }
  if (COMMAND_KINDS.has(kind)) return <CommandEditor kind={kind} values={values} onChange={onChange} />;
  switch (kind) {
    case 'keycode':
      return <KeycodeEditor value={value} onChange={change} context={context} />;
    case 'layer':
      return <LayerEditor value={value} onChange={change} context={context} />;
    case 'mouse-button':
    case 'mouse-move':
    case 'mouse-scroll':
      return <CommandEditor kind={kind} values={[value]} onChange={([next = '']) => change(next)} />;
    case 'hsb':
      return (
        <ColorEditor
          value={parseHsb(value) ?? DEFAULT_COLOR}
          onChange={(color) => change(`RGB_COLOR_HSB_VAL(${color.join(',')})`)}
        />
      );
    default:
      return <input aria-label="Value" value={value} spellCheck={false} onChange={(event) => change(event.target.value)} />;
  }
}
