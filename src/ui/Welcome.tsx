import { type ReactNode, useState } from 'react';
import demo from '../demo/corne.keymap?raw';
import type { GitHubFile } from '../github/open';
import { canSaveDirectly, openFile, type OpenedFile } from '../editor/files';
import { GitHubOpen } from './GitHubOpen';
import { HelpLink } from './HelpLink';
import { IssueLink, SourceLink } from './ProjectLinks';

export type Source = 'demo' | 'clipboard' | 'file' | 'github';

export function Welcome({
  onOpen,
  onOpenGitHub,
  settings,
}: {
  readonly onOpen: (file: OpenedFile, source: Source) => void;
  readonly onOpenGitHub: (file: GitHubFile) => void;
  readonly settings: ReactNode;
}) {
  const [panel, setPanel] = useState<'paste' | 'github' | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const open = async (): Promise<void> => {
    setError(null);
    try {
      const file = await openFile(['.keymap'], true);
      if (file) onOpen(file, 'file');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };

  return (
    <main className="welcome">
      <h1>ZMK keymap editor</h1>
      <p>Edit your keyboard&apos;s ZMK keymap visually. Everything runs in your browser. Your keymap is sent to GitHub only if you commit it from here.</p>
      <p>
        New here? <HelpLink>Read the short guide</HelpLink> to queued commits, generating files, firmware downloads and more.
      </p>
      <div className="sources">
        <button type="button" onClick={() => void open()}>
          <strong>Open a file</strong>
          {canSaveDirectly()
            ? 'Choose a .keymap file. Changes can be saved straight back to it.'
            : 'Choose a .keymap file, then download the edited version. (Chrome and Edge can also save directly.)'}
        </button>
        <button type="button" aria-expanded={panel === 'github'} onClick={() => setPanel('github')}>
          <strong>Open from GitHub</strong>
          Edit the keymap on any branch of your ZMK config repository, commit it, and get the firmware.
        </button>
        <button type="button" aria-expanded={panel === 'paste'} onClick={() => setPanel('paste')}>
          <strong>Paste a keymap</strong>
          Paste the contents of a .keymap file, then copy the result back.
        </button>
        <button type="button" onClick={() => onOpen({ name: 'corne.keymap', text: demo }, 'demo')}>
          <strong>Try the demo</strong>
          Look around with a sample 42-key Corne keymap.
        </button>
      </div>
      {error !== null && <p role="alert">{error}</p>}
      {panel === 'github' && <GitHubOpen onOpen={onOpenGitHub} />}
      {panel === 'paste' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onOpen({ name: 'pasted.keymap', text }, 'clipboard');
          }}
        >
          <label>
            Keymap source
            <textarea
              // Shown on request, so focus is expected here.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              spellCheck={false}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <button type="submit" className="primary" disabled={text.trim() === ''}>
            Load keymap
          </button>
        </form>
      )}
      <footer>
        {settings}
        <SourceLink />
        <IssueLink />
        <a href="./THIRD_PARTY_LICENSES.txt">Third-party licenses</a>
      </footer>
    </main>
  );
}
