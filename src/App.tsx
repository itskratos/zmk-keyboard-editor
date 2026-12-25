import { useEffect, useState } from 'react';
import type { KeymapParser } from './core';
import type { OpenedFile } from './editor/files';
import type { GitHubFile } from './github/open';
import { setLabelPreferences } from './editor/labels';
import { applyTheme, loadPreferences, type Preferences, savePreferences } from './editor/preferences';
import { loadParser } from './load-parser';
import { Editor } from './ui/Editor';
import { PreferencesButton } from './ui/PreferencesDialog';
import { type Source, Welcome } from './ui/Welcome';

/** Both have to be in place before anything is drawn. */
function showPreferences(preferences: Preferences): void {
  setLabelPreferences(preferences);
  applyTheme(preferences);
}
const initial = loadPreferences();
showPreferences(initial);

export function App() {
  const [preferences, setPreferences] = useState(initial);
  const [parser, setParser] = useState<KeymapParser>();
  const [loadError, setLoadError] = useState<string>();
  const [opened, setOpened] = useState<{ file: OpenedFile; source: Source; github?: GitHubFile } | null>(null);

  useEffect(() => {
    loadParser().then(
      (loaded) => setParser(loaded),
      (error: unknown) => setLoadError(String(error)),
    );
  }, []);

  const settings = (
    <PreferencesButton
      value={preferences}
      onChange={(next) => {
        showPreferences(next);
        setPreferences(next);
        return savePreferences(next);
      }}
    />
  );
  if (loadError !== undefined) {
    return (
      <main className="welcome">
        <p role="alert">The editor could not be loaded: {loadError}</p>
      </main>
    );
  }
  if (!opened) return (
    <Welcome
      settings={settings}
      onOpen={(file, source) => setOpened({ file, source })}
      onOpenGitHub={(github) =>
        setOpened({ file: { name: github.path.split('/').at(-1)!, text: github.text }, source: 'github', github })
      }
    />
  );
  if (!parser) return <main className="welcome">Loading…</main>;
  return <Editor settings={settings} parser={parser} {...opened} onClose={() => setOpened(null)} />;
}
