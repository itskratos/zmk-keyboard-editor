import { useState } from 'react';
import type { Preferences } from '../editor/preferences';
import { Dialog } from './Dialog';

const THEMES = [['auto', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']] as const;
const PLATFORMS = [['auto', 'This computer’s'], ['mac', 'macOS'], ['windows', 'Windows'], ['linux', 'Linux']] as const;

/** A button that opens the settings. Changes apply at once. */
export function PreferencesButton({
  value,
  onChange,
}: {
  readonly value: Preferences;
  /** Returns whether the browser kept them. */
  readonly onChange: (value: Preferences) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(true);
  const change = (part: Partial<Preferences>): void => setKept(onChange({ ...value, ...part }));
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Settings
      </button>
      {open && (
        <Dialog title="Settings" onClose={() => setOpen(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setOpen(false);
            }}
          >
            <p className="muted">These only change how the editor looks, not your keymap. They are kept in this browser.</p>
            <label className="field">
              Colors
              <select value={value.theme} onChange={(event) => change({ theme: event.target.value as Preferences['theme'] })}>
                {THEMES.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Names of modifier keys
              <select value={value.platform} onChange={(event) => change({ platform: event.target.value as Preferences['platform'] })}>
                {PLATFORMS.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input type="checkbox" checked={value.symbols} onChange={(event) => change({ symbols: event.target.checked })} /> Use
              symbols such as ⏎ instead of names
            </label>
            <label>
              <input type="checkbox" checked={value.hyper} onChange={(event) => change({ hyper: event.target.checked })} /> Show Ctrl,
              Shift, Alt and GUI together as “Hyper”
            </label>
            {!kept && <p role="alert">The browser could not store the settings, so they last until you close this page.</p>}
            <footer>
              <button type="submit" className="primary">
                Done
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </>
  );
}
