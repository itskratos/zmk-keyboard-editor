import { useState } from 'react';
import {
  appendSteps,
  type CustomBehavior,
  formatMacro,
  isControl,
  isMacro,
  type Layer,
  type Layout,
  type Macro,
  MACRO_COMPATIBLES,
  MACRO_SETTINGS,
  mayHideEntries,
  moveStep,
  type ParamKind,
  parseLooseBinding,
  parseMacro,
  PLACEHOLDER,
  type PropertyChanges,
  readCustomBehaviors,
  removeStep,
  replaceStep,
  sourcesOf,
} from '../core';
import { keyLabel, type LabelContext } from '../editor/labels';
import { textToKeys } from '../editor/text-to-keys';
import { type BehaviorActions, type BehaviorEdit, EntryActions, freeLabel, labelProblem, plural } from './Behaviors';
import { BindingEditor } from './BindingEditor';
import { Dialog } from './Dialog';
import { changedSettings, Settings, settingsProblem, type SettingValues } from './Settings';

interface Shared {
  readonly context: LabelContext;
  readonly layout: Layout;
  readonly base: Layer | undefined;
}

const CONTROLS: readonly (readonly [text: string, title: string])[] = [
  ['&macro_press', 'From here on: press and keep holding'],
  ['&macro_release', 'From here on: release'],
  ['&macro_tap', 'From here on: tap'],
  ['&macro_pause_for_release', 'Wait until the macro’s key is released'],
  ['&macro_wait_time', 'Change the wait between steps (ms)'],
  ['&macro_tap_time', 'Change how long taps are held (ms)'],
];

export function Macros({ onAdd, onChange, onDelete, ...shared }: Shared & BehaviorActions) {
  const { document } = shared.context;
  const [editing, setEditing] = useState<{ macro: CustomBehavior | null; isNew: boolean } | null>(null);
  const macros = readCustomBehaviors(document).filter(({ compatible }) => isMacro(compatible));
  return (
    <>
      <div className="layer-header">
        <h1>Macros</h1>
        <button type="button" onClick={() => setEditing({ macro: null, isNew: true })}>
          Add macro
        </button>
      </div>
      <p className="muted">Several actions in a row with a single key. Choose a macro for a key like any other behavior.</p>
      {mayHideEntries(document, 'macro') && (
        <p className="notice">
          Some macros may be missing here, because the file defines them with ZMK_MACRO or conditional code. They are kept as
          they are.
        </p>
      )}
      {macros.length === 0 && <p>This keymap has no macros.</p>}
      <ul className="entries">
        {macros.map((macro) => {
          const count = (MACRO_COMPATIBLES as readonly string[]).indexOf(macro.compatible);
          return (
            <li key={macro.node}>
              <div className="entry-text">
                <h2>&{macro.label || macro.name}</h2>
                <p>
                  <code>{macro.bindings.map(({ text }) => text).join(' ')}</code>
                </p>
                <p className="muted">
                  {count > 0 && `${plural(count, 'parameter')} · `}used {plural(macro.uses, 'time')}
                </p>
                {macro.readOnly !== null && <p className="muted">Read-only: {macro.readOnly}.</p>}
              </div>
              <EntryActions
                name={macro.label}
                entry={macro}
                onEdit={() => setEditing({ macro, isNew: false })}
                onDuplicate={() => setEditing({ macro, isNew: true })}
                onDelete={() => onDelete(macro.node)}
              />
            </li>
          );
        })}
      </ul>
      {editing && (
        <MacroDialog
          {...shared}
          {...editing}
          onSubmit={(compatible, change) => {
            const error = editing.isNew ? onAdd(compatible, change) : onChange(editing.macro!.node, change);
            if (error === null) setEditing(null);
            return error;
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

const cellsOf = (text: string): string[] => text.split(' ').slice(1);

function MacroDialog({
  macro,
  isNew,
  context,
  layout,
  base,
  onSubmit,
  onClose,
}: Shared & {
  readonly macro: CustomBehavior | null;
  readonly isNew: boolean;
  readonly onSubmit: (compatible: string, change: BehaviorEdit) => string | null;
  readonly onClose: () => void;
}) {
  const { document } = context;
  const own = macro && !isNew ? macro.label : null;
  const [label, setLabel] = useState(() => (macro ? (isNew ? freeLabel(context, `${macro.label}_copy`) : macro.label) : ''));
  const before: SettingValues = macro?.settings ?? {};
  const [values, setValues] = useState<SettingValues>(before);
  const [content, setContent] = useState<Macro>(() => parseMacro(macro?.bindings.map(({ text }) => text) ?? []));
  const [count, setCount] = useState(() => Math.max(0, (MACRO_COMPATIBLES as readonly string[]).indexOf(macro?.compatible ?? '')));
  const [kinds, setKinds] = useState<readonly ParamKind[]>([]);
  const [choosing, setChoosing] = useState<number | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { steps } = content;
  // Changing the number of parameters would break every place that uses the macro.
  const fixed = own !== null && macro!.uses > 0;

  const stepProblem = (i: number): string | null => {
    const { text } = steps[i]!;
    if (isControl(text)) {
      return /^&macro_(?:wait|tap)_time/.test(text) && !/^&\w+ \w+$/.test(text) ? 'needs a time' : null;
    }
    const sources = sourcesOf(content, i);
    if (sources.some((source) => source !== null && source > count)) return 'uses a parameter that the macro does not have';
    return cellsOf(text).some((cell, at) => cell === PLACEHOLDER && sources[at] == null) ? 'needs a value' : null;
  };
  const broken = steps.findIndex((_, i) => stepProblem(i) !== null);
  const problem =
    labelProblem(context, label, own) ??
    (steps.length === 0 ? 'Add at least one step.' : null) ??
    (broken === -1 ? null : `Step ${broken + 1} ${stepProblem(broken)}.`) ??
    settingsProblem(MACRO_SETTINGS, values, before, context, false);

  const submit = (): void => {
    const compatible = MACRO_COMPATIBLES[count]!;
    const { compatible: _, label: __, '#binding-cells': ___, ...copied } = values;
    const typeChange: PropertyChanges =
      !isNew && compatible !== macro!.compatible ? { compatible: `"${compatible}"`, '#binding-cells': `<${count}>` } : {};
    setError(
      onSubmit(compatible, {
        label,
        settings: isNew ? changedSettings(copied, {}) : { ...changedSettings(values, before), ...typeChange },
        bindings: formatMacro(content),
        kinds,
      }),
    );
  };

  const setSource = (i: number, target: number, source: number | null): void => {
    const [name, ...cells] = steps[i]!.text.split(' ');
    const sources = sourcesOf(content, i).with(target, source);
    setContent(replaceStep(content, i, [name, ...(source === null ? cells : cells.with(target, PLACEHOLDER))].join(' '), sources));
  };
  const typed = typing === null ? null : textToKeys(typing);
  const chosen = choosing === null ? null : parseLooseBinding(document, steps[choosing]?.text ?? '&kp A');

  return (
    <>
      <Dialog title={isNew ? 'Add macro' : `Edit &${macro!.label}`} onClose={onClose} wide>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (problem === null) submit();
          }}
        >
          <div className="times">
            <label className="field">
              Name in the keymap file
              <input value={label} spellCheck={false} placeholder="e.g. my_email" onChange={(event) => setLabel(event.target.value.replace(/^&/, ''))} />
            </label>
            <label className="field">
              Parameters given by the key
              <select value={count} disabled={fixed} onChange={(event) => setCount(Number(event.target.value))}>
                <option value={0}>None</option>
                <option value={1}>1</option>
                <option value={2}>2</option>
              </select>
            </label>
          </div>
          {fixed && (
            <p className="muted">
              Used {plural(macro!.uses, 'time')} in this keymap, so the number of parameters cannot change. A new name is
              changed there too.
            </p>
          )}
          <div className="field">
            Steps
            <ol className="steps">
              {steps.map(({ text }, i) => {
                const control = CONTROLS.find(([name]) => text.split(' ')[0] === name);
                const sources = sourcesOf(content, i);
                const binding = control ? null : parseLooseBinding(document, text);
                const face = binding && keyLabel(binding, context);
                const cells = binding?.alias ? [] : cellsOf(text);
                return (
                  // Steps have no identity besides their position.
                  // eslint-disable-next-line react/no-array-index-key
                  <li key={i} className={control ? 'control' : ''}>
                    {control ? (
                      <label>
                        {control[1]}{' '}
                        {control[0].endsWith('_time') && (
                          <input
                            className="short"
                            inputMode="numeric"
                            value={text.split(' ')[1] ?? ''}
                            onChange={(event) =>
                              setContent(replaceStep(content, i, `${control[0]} ${event.target.value.replace(/\D/g, '')}`.trim()))
                            }
                          />
                        )}
                      </label>
                    ) : (
                      <button type="button" className="binding-button" title={face?.problem} aria-label={`Step ${i + 1}: ${text}`} onClick={() => setChoosing(i)}>
                        <code className={face?.problem ? 'problem' : ''}>{text.replaceAll(PLACEHOLDER, '…')}</code>
                      </button>
                    )}
                    {!control && (count > 0 || sources.some((source) => source !== null)) &&
                      cells.slice(0, 2).map((_, target) => (
                        // eslint-disable-next-line react/no-array-index-key
                        <label key={target} className="source">
                          {cells.length > 1 ? `Value ${target + 1}:` : 'Value:'}{' '}
                          <select
                            value={sources[target] ?? ''}
                            onChange={(event) => setSource(i, target, event.target.value === '' ? null : Number(event.target.value))}
                          >
                            <option value="">fixed</option>
                            {[1, 2]
                              .filter((source) => source <= count || source === sources[target])
                              .map((source) => (
                                <option key={source} value={source}>
                                  parameter {source}
                                </option>
                              ))}
                          </select>
                        </label>
                      ))}
                    <span className="entry-actions">
                      <button type="button" disabled={i === 0} aria-label={`Move step ${i + 1} up`} onClick={() => setContent(moveStep(content, i, -1))}>
                        ↑
                      </button>
                      <button type="button" disabled={i === steps.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => setContent(moveStep(content, i, 1))}>
                        ↓
                      </button>
                      <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => setContent(removeStep(content, i))}>
                        Remove
                      </button>
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="layer-header">
              <button type="button" onClick={() => setChoosing(steps.length)}>
                Add action
              </button>
              <button type="button" onClick={() => setTyping(typing === null ? '' : null)} aria-expanded={typing !== null}>
                Add text
              </button>
              <select
                value=""
                aria-label="Add control"
                onChange={(event) => setContent(appendSteps(content, [event.target.value]))}
              >
                <option value="">Add control…</option>
                {CONTROLS.map(([name, title]) => (
                  // ZMK only looks at the first pause.
                  <option key={name} value={name} disabled={name === '&macro_pause_for_release' && steps.some(({ text }) => text === name)}>
                    {title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {typing !== null && typed && (
            <div className="choice">
              <label className="field">
                Text to type
                <textarea rows={2} value={typing} onChange={(event) => setTyping(event.target.value)} />
              </label>
              <p className="muted">
                {typed.unknown.length > 0
                  ? `These characters have no key: ${typed.unknown.join(' ')}`
                  : 'Symbols assume that the computer uses a US keyboard layout. Do not store passwords: anyone who can read the keymap can see them.'}
              </p>
              <button
                type="button"
                className="binding-button"
                disabled={typed.bindings.length === 0 || typed.unknown.length > 0}
                onClick={() => {
                  setContent(appendSteps(content, typed.bindings));
                  setKinds([...kinds, 'keycode']);
                  setTyping(null);
                }}
              >
                Add {plural(typed.bindings.length, 'key')}
              </button>
            </div>
          )}
          <Settings specs={MACRO_SETTINGS} values={values} layout={layout} base={base} context={context} onChange={setValues} />
          {error !== null && <p role="alert">{error}</p>}
          <footer>
            <span className="muted">{problem}</span>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={problem !== null}>
              {isNew ? 'Add macro' : 'Apply'}
            </button>
          </footer>
        </form>
      </Dialog>
      {choosing !== null && chosen && (
        <BindingEditor
          title={`Step ${choosing + 1}`}
          binding={chosen}
          isNew={choosing === steps.length}
          context={context}
          onApply={({ text, kinds: used }) => {
            const parsed = parseLooseBinding(document, text);
            if (!parsed) return 'This is not a single binding';
            if (own !== null && parsed.behavior === own) return 'A macro cannot use itself';
            if (choosing === steps.length) setContent(appendSteps(content, [parsed.text]));
            else {
              // A value chosen here takes the place of the macro's parameter.
              const old = cellsOf(steps[choosing]!.text);
              const next = parsed.alias ? [] : cellsOf(parsed.text);
              const sources = sourcesOf(content, choosing).map((source, i) =>
                next[i] === undefined || (next[i] !== PLACEHOLDER && next[i] !== old[i]) ? null : source,
              );
              setContent(replaceStep(content, choosing, parsed.text, sources));
            }
            setKinds([...kinds, ...used]);
            setChoosing(null);
            return null;
          }}
          onClose={() => setChoosing(null)}
        />
      )}
    </>
  );
}
