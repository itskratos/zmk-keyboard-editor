import { useEffect, useState } from 'react';
import type { KeymapParser } from './core';
import type { OpenedFile } from './editor/files';
import type { GitHubFile } from './github/open';
import { loadParser } from './load-parser';
import { Editor } from './ui/Editor';
import { type Source, Welcome } from './ui/Welcome';

export function App() {
  const [parser, setParser] = useState<KeymapParser>();
  const [loadError, setLoadError] = useState<string>();
  const [opened, setOpened] = useState<{ file: OpenedFile; source: Source; github?: GitHubFile } | null>(null);

  useEffect(() => {
    loadParser().then(
      (loaded) => setParser(loaded),
      (error: unknown) => setLoadError(String(error)),
    );
  }, []);

  if (loadError !== undefined) {
    return (
      <main className="welcome">
        <p role="alert">The editor could not be loaded: {loadError}</p>
      </main>
    );
  }
  if (!opened) return (
    <Welcome
      onOpen={(file, source) => setOpened({ file, source })}
      onOpenGitHub={(github) =>
        setOpened({ file: { name: github.path.split('/').at(-1)!, text: github.text }, source: 'github', github })
      }
    />
  );
  if (!parser) return <main className="welcome">Loading…</main>;
  return <Editor parser={parser} {...opened} onClose={() => setOpened(null)} />;
}
