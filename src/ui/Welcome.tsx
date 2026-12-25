import { useState } from 'react';
import demo from '../demo/corne.keymap?raw';
import { canSaveDirectly, openFile, type OpenedFile } from '../editor/files';

export type Source = 'demo' | 'clipboard' | 'file';

export function Welcome({ onOpen }: { readonly onOpen: (file: OpenedFile, source: Source) => void }) {
  const [pasting, setPasting] = useState(false);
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
      <p>Edit your keyboard&apos;s ZMK keymap visually. Everything runs in your browser; your keymap is not sent anywhere.</p>
      <div className="sources">
        <button type="button" onClick={() => void open()}>
          <strong>Open a file</strong>
          {canSaveDirectly()
            ? 'Choose a .keymap file. Changes can be saved straight back to it.'
            : 'Choose a .keymap file, then download the edited version. (Chrome and Edge can also save directly.)'}
        </button>
        <button type="button" aria-expanded={pasting} onClick={() => setPasting(true)}>
          <strong>Paste a keymap</strong>
          Paste the contents of a .keymap file, then copy the result back.
        </button>
        <button type="button" onClick={() => onOpen({ name: 'corne.keymap', text: demo }, 'demo')}>
          <strong>Try the demo</strong>
          Look around with a sample 42-key Corne keymap.
        </button>
      </div>
      {error !== null && <p role="alert">{error}</p>}
      {pasting && (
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
        <a href="./THIRD_PARTY_LICENSES.txt">Third-party licenses</a>
      </footer>
    </main>
  );
}
