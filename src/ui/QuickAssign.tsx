import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { Binding, Layout, LooseBinding } from '../core';
import { keycodeLabel, type LabelContext } from '../editor/labels';
import { assignKey, findReplaceable, KeyCapture, PALETTES, type Replaceable, takesOnlyKey } from '../editor/quick-assign';
import { Dialog } from './Dialog';
import { Keyboard } from './Keyboard';

export interface KeyChange {
  readonly binding: number;
  readonly text: string;
}

/** Set one key after another by pressing it or choosing it from a palette. */
export function QuickAssign({
  title,
  bindings,
  layout,
  context,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly bindings: readonly Binding[];
  readonly layout: Layout;
  readonly context: LabelContext;
  /** Returns an error message, or null if the keys were changed. */
  readonly onApply: (changes: readonly KeyChange[]) => string | null;
  readonly onClose: () => void;
}) {
  const { behaviors } = context;
  const [draft, setDraft] = useState<ReadonlyMap<number, LooseBinding>>(new Map());
  const [at, setAt] = useState(0);
  const [behavior, setBehavior] = useState('kp');
  const [keepHold, setKeepHold] = useState(true);
  const [paletteName, setPaletteName] = useState<string>(PALETTES[0].name);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const capture = useRef(new KeyCapture());
  const area = useRef<HTMLDivElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const lastPressed = useRef('');

  const palette = PALETTES.find(({ name }) => name === paletteName)!;
  const choices = [...behaviors.values()].filter(takesOnlyKey).toSorted((a, b) => a.name.localeCompare(b.name));
  const changes = [...draft].flatMap(([binding, { text }]) => (text === bindings[binding]!.text ? [] : [{ binding, text }]));
  const done = at >= bindings.length;

  useEffect(() => area.current?.focus(), []);
  const pending = changes.length > 0;
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  const assign = (key: string): void => {
    if (done) return;
    setDraft(new Map(draft).set(at, assignKey(bindings[at]!, key, behavior, behaviors, keepHold)));
    setAt(at + 1);
    setError(null);
  };
  const onKey = (event: KeyboardEvent, down: boolean): void => {
    event.preventDefault();
    if (event.repeat) return;
    // Everything is captured, so there has to be a way out for people who use only the keyboard.
    if (down && event.code === 'Escape' && lastPressed.current === 'Escape') {
      lastPressed.current = '';
      applyButton.current?.focus();
      return;
    }
    if (down) lastPressed.current = event.code;
    const key = down ? capture.current.down(event.code) : capture.current.up(event.code);
    if (key !== null) assign(key);
  };
  const jump = (key: number): void => {
    setAt(key);
    area.current?.focus();
  };

  return (
    <Dialog title={title} onClose={onClose} wide>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError(onApply(changes));
        }}
      >
        <Keyboard
          layout={layout}
          bindings={bindings.map((binding, i) => draft.get(i) ?? binding)}
          context={context}
          editable
          selected={new Set([at])}
          onSelect={(key) => key < bindings.length && jump(key)}
        />
        <div
          ref={area}
          className="capture"
          role="application"
          aria-label="Key capture"
          // It takes key presses, so it must be reachable.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          onFocus={() => setCapturing(true)}
          onBlur={() => {
            setCapturing(false);
            capture.current.reset();
          }}
          onKeyDown={(event) => onKey(event, true)}
          onKeyUp={(event) => onKey(event, false)}
        >
          <strong role="status">
            {done
              ? 'That was the last key.'
              : capturing
                ? `Press the key for position ${at}.`
                : `Click here to press keys, starting at position ${at}.`}
          </strong>
          <span className="muted">
            Hold modifiers to include them. Click a key above to jump to it. Press Esc twice to stop. Your computer may keep some
            shortcuts for itself; use the list below for those.
          </span>
        </div>
        <div className="layout-choice">
          <label>
            Behavior{' '}
            <select value={behavior} onChange={(event) => setBehavior(event.target.value)}>
              {choices.map(({ label, name }) => (
                <option key={label} value={label}>
                  {name} (&{label})
                </option>
              ))}
            </select>
          </label>
          <label>
            Palette{' '}
            <select value={paletteName} onChange={(event) => setPaletteName(event.target.value)}>
              {PALETTES.map(({ name }) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={keepHold} onChange={(event) => setKeepHold(event.target.checked)} /> Keep what keys do
            when held
          </label>
        </div>
        <div className="palette" role="group" aria-label="Palette">
          {palette.rows.map((row) => (
            <div key={row[0]}>
              {row.map((key) => (
                <button key={key} type="button" className="option" title={key} aria-label={key} disabled={done} onClick={() => assign(key)}>
                  {keycodeLabel(key)}
                </button>
              ))}
            </div>
          ))}
        </div>
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <span className="muted">
            {changes.length} {changes.length === 1 ? 'key' : 'keys'} changed
          </span>
          <button type="button" disabled={at === 0} onClick={() => jump(at - 1)}>
            Previous key
          </button>
          <button type="button" disabled={done} onClick={() => jump(at + 1)}>
            Skip key
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button ref={applyButton} type="submit" className="primary" disabled={!pending}>
            Apply
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

const KINDS: readonly (readonly [Replaceable, string])[] = [
  ['trans', 'Transparent keys (&trans)'],
  ['none', 'Keys that do nothing (&none)'],
  ['kp', 'Key presses without a key (&kp)'],
];

/** Turn all keys of one kind on a layer into another kind. */
export function ReplaceKeys({
  title,
  bindings,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly bindings: readonly Binding[];
  readonly onApply: (changes: readonly KeyChange[]) => string | null;
  readonly onClose: () => void;
}) {
  const counts = { trans: 0, none: 0, kp: 0 };
  for (const [kind] of KINDS) counts[kind] = findReplaceable(bindings, kind).length;
  const [from, setFrom] = useState<Replaceable>(() => KINDS.find(([kind]) => counts[kind] > 0)?.[0] ?? 'trans');
  const [wanted, setWanted] = useState<'trans' | 'none'>('none');
  const [error, setError] = useState<string | null>(null);
  const to = from === 'kp' ? wanted : from === 'trans' ? 'none' : 'trans';
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError(onApply(findReplaceable(bindings, from).map((binding) => ({ binding, text: `&${to}` }))));
        }}
      >
        <label className="field">
          Replace
          <select value={from} onChange={(event) => setFrom(event.target.value as Replaceable)}>
            {KINDS.map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}: {counts[kind]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          With
          <select value={to} onChange={(event) => setWanted(event.target.value as 'trans' | 'none')}>
            {from !== 'trans' && <option value="trans">Transparent (&trans)</option>}
            {from !== 'none' && <option value="none">Nothing (&none)</option>}
          </select>
        </label>
        <p className="muted">
          A transparent key does what the layer below does. To give these keys something to do instead, use Quick assign.
        </p>
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={counts[from] === 0}>
            Replace {counts[from]} {counts[from] === 1 ? 'key' : 'keys'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
