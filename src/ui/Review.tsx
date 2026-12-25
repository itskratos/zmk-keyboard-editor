import { useMemo, useState } from 'react';
import { diffLines } from '../editor/diff';
import { download } from '../editor/files';
import type { GeneratedFile } from '../editor/generate';
import { createZip } from '../editor/zip';
import { Dialog } from './Dialog';

function Diff({ file }: { readonly file: GeneratedFile }) {
  const hunks = useMemo(() => diffLines(file.original, file.text), [file]);
  if (hunks.length === 0) return <p className="muted">No changes.</p>;
  return (
    <div className="code diff" role="region" aria-label={`Changes in ${file.path}`} tabIndex={0}>
      {hunks.map((hunk) => (
        <div key={`${hunk[0]!.oldLine}:${hunk[0]!.newLine}`} className="hunk">
          {hunk.map((line) => (
            <div key={`${line.oldLine}:${line.newLine}`} className={line.type}>
              <span className="number">{line.newLine ?? line.oldLine}</span>
              <span className="sign">{{ same: ' ', added: '+', removed: '−' }[line.type]}</span>
              {line.text.replace(/\r$/, '')}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The files with their changes or full text, and ways to take a copy. */
export function FileViews({
  files,
  onExported,
}: {
  readonly files: readonly GeneratedFile[];
  readonly onExported?: () => void;
}) {
  const [view, setView] = useState<'diff' | 'full'>('diff');
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null);
  const done = (text: string): void => {
    setStatus({ error: false, text });
    onExported?.();
  };
  const copy = async (file: GeneratedFile): Promise<void> => {
    try {
      await navigator.clipboard.writeText(file.text);
      done(`Copied ${file.path}.`);
    } catch {
      setStatus({ error: true, text: 'The browser did not allow copying. Use download instead.' });
    }
  };
  return (
    <div>
      <div className="tabs">
        <button type="button" aria-pressed={view === 'diff'} onClick={() => setView('diff')}>
          Changes
        </button>
        <button type="button" aria-pressed={view === 'full'} onClick={() => setView('full')}>
          Full file
        </button>
      </div>
      {files.map((file) => (
        <section key={file.path}>
          <header className="file">
            <h3>{file.path}</h3>
            <button type="button" onClick={() => void copy(file)}>
              Copy
            </button>
            <button
              type="button"
              onClick={() => {
                download(fileName(file.path), file.bytes);
                done(`Downloaded ${fileName(file.path)}.`);
              }}
            >
              Download
            </button>
          </header>
          {view === 'diff' ? (
            <Diff file={file} />
          ) : (
            // Scrollable, so it must be reachable by keyboard.
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            <pre className="code" tabIndex={0}>
              {file.text}
            </pre>
          )}
        </section>
      ))}
      <p role={status?.error ? 'alert' : 'status'}>{status?.text}</p>
    </div>
  );
}

export type ReviewMode = 'save' | 'generate';

/**
 * Shows the files exactly as they will be written. In `generate` mode nothing
 * is written unless the user downloads or copies something.
 */
export function Review({
  mode,
  files,
  note,
  onSave,
  onExported,
  onClose,
}: {
  readonly mode: ReviewMode;
  readonly files: readonly GeneratedFile[];
  readonly note?: string | undefined;
  /** Write to the opened file; missing if there is none. Rejects with a readable error. */
  readonly onSave?: (() => Promise<void>) | undefined;
  /** The user took the result elsewhere, which counts as saving in `save` mode. */
  readonly onExported: () => void;
  readonly onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = mode === 'save';
  const exported = (): void => {
    if (saving) onExported();
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await onSave!();
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      setBusy(false);
    }
  };

  return (
    <Dialog title={saving ? 'Review changes' : 'Generated files'} onClose={onClose} wide>
      {!saving && <p>These are exactly the files that saving would write. Nothing has been saved or sent.</p>}
      {note !== undefined && <p className="notice">{note}</p>}
      <FileViews files={files} onExported={exported} />
      {error !== null && <p role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={onClose}>
          Close
        </button>
        {!saving && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              download('keymap-files.zip', createZip(files));
            }}
          >
            Download all as zip
          </button>
        )}
        {saving && onSave && (
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            Save to file
          </button>
        )}
      </footer>
    </Dialog>
  );
}
