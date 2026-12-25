/** Settings of this editor itself. They change how things look, never what is written. */
export interface Preferences {
  readonly theme: 'auto' | 'light' | 'dark';
  /** Whose names and symbols modifiers get. */
  readonly platform: 'auto' | 'mac' | 'windows' | 'linux';
  /** Show ⏎ instead of Enter, and so on. */
  readonly symbols: boolean;
  /** Show Ctrl, Shift, Alt and GUI together as "Hyper". */
  readonly hyper: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = { theme: 'auto', platform: 'auto', symbols: true, hyper: true };
const KEY = 'zmk-keymap-editor:preferences';

/** Take over what is valid, so that values of an older or newer version do no harm. */
export function parsePreferences(text: string | null): Preferences {
  let stored: any = null;
  try {
    stored = JSON.parse(text ?? 'null');
  } catch {
    // Unreadable is the same as never saved.
  }
  const { theme, platform, symbols, hyper } = DEFAULT_PREFERENCES;
  return {
    theme: ['auto', 'light', 'dark'].includes(stored?.theme) ? stored.theme : theme,
    platform: ['auto', 'mac', 'windows', 'linux'].includes(stored?.platform) ? stored.platform : platform,
    symbols: typeof stored?.symbols === 'boolean' ? stored.symbols : symbols,
    hyper: typeof stored?.hyper === 'boolean' ? stored.hyper : hyper,
  };
}

export function loadPreferences(): Preferences {
  try {
    return parsePreferences(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}
/** Returns whether the browser kept them. */
export function savePreferences(preferences: Preferences): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

/** All colors are defined with `light-dark()`, which follows this property. */
export function applyTheme({ theme }: Preferences): void {
  document.documentElement.style.colorScheme = theme === 'auto' ? '' : theme;
}
