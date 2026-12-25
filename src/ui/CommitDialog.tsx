import { useState } from 'react';
import type { GeneratedFile } from '../editor/generate';
import { combineMessages, type QueueEntry } from '../github/queue';
import { Dialog } from './Dialog';
import { FileViews } from './Review';

/** Asks for the message of a change that is added to the queue, or edits one. */
export function QueueDialog({
  initial,
  onSubmit,
  onClose,
}: {
  /** The message to edit; undefined when queueing a new change. */
  readonly initial?: string | undefined;
  readonly onSubmit: (message: string) => void;
  readonly onClose: () => void;
}) {
  const [message, setMessage] = useState(initial ?? '');
  const isNew = initial === undefined;
  return (
    <Dialog title={isNew ? 'Queue change' : 'Edit message'} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(message.trim());
        }}
      >
        {isNew && <p>Everything you changed since the last queued change is added under this message. Nothing is committed yet.</p>}
        <label className="field">
          What did you change?
          <input value={message} onChange={(event) => setMessage(event.target.value)} />
        </label>
        <footer>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={message.trim() === ''}>
            {isNew ? 'Add to queue' : 'Apply'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/** The last step before a commit: final message, final files, and a way back. */
export function CommitDialog({
  target,
  entries,
  unqueued,
  filesFor,
  onCommit,
  onClose,
}: {
  /** Where the commit goes, for people. */
  readonly target: string;
  readonly entries: readonly QueueEntry[];
  /** There are edits that are not in the queue. */
  readonly unqueued: boolean;
  /** The files that would be committed, with or without the unqueued edits. */
  readonly filesFor: (withUnqueued: boolean) => readonly GeneratedFile[];
  /** Rejects with a readable error if nothing was committed. */
  readonly onCommit: (message: string, files: readonly GeneratedFile[]) => Promise<void>;
  readonly onClose: () => void;
}) {
  const [message, setMessage] = useState(() => combineMessages(entries));
  // With a queue, the user has to say what happens to other edits.
  const [include, setInclude] = useState<boolean | null>(unqueued ? (entries.length === 0 ? true : null) : false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = filesFor(include ?? false);
  const same = files.every((file) => file.text === file.original);
  const problem =
    include === null
      ? 'Choose what to do with the changes that are not queued.'
      : same
        ? 'There is nothing to commit: the result is the same as on GitHub.'
        : message.trim() === ''
          ? 'Enter a commit message.'
          : null;
  const commit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await onCommit(message.trim(), files);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };
  const close = (): void => {
    // Once it is on its way, a commit cannot be cancelled.
    if (!busy) onClose();
  };
  return (
    <Dialog title="Confirm commit" onClose={close} wide>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (problem === null && !busy) void commit();
        }}
      >
        <p>
          This makes one commit to <strong>{target}</strong>, which normally starts a firmware build. Nothing has been
          committed yet.
        </p>
        {unqueued && entries.length > 0 && (
          <fieldset className="choice">
            <legend>You have changes that are not queued</legend>
            <label>
              <input type="radio" name="unqueued" checked={include === true} onChange={() => setInclude(true)} /> Include them
              (you may want to mention them in the message)
            </label>
            <label>
              <input type="radio" name="unqueued" checked={include === false} onChange={() => setInclude(false)} /> Leave them
              out; they stay in the editor
            </label>
          </fieldset>
        )}
        <label className="field">
          Commit message
          <textarea rows={Math.min(12, Math.max(4, message.split('\n').length + 1))} value={message} onChange={(event) => setMessage(event.target.value)} />
        </label>
        <FileViews files={files} />
        {error !== null && <p role="alert">{error} Your changes and the queue are still here.</p>}
        <footer>
          <span className="muted">{problem}</span>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={problem !== null || busy}>
            {busy ? 'Committing…' : 'Commit'}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

export function QueueView({
  entries,
  unqueued,
  kept,
  onEdit,
  onRemove,
}: {
  readonly entries: readonly QueueEntry[];
  readonly unqueued: boolean;
  /** The browser could store the queue. */
  readonly kept: boolean;
  readonly onEdit: (entry: QueueEntry) => void;
  readonly onRemove: (entry: QueueEntry) => void;
}) {
  return (
    <>
      <h1>Queued changes</h1>
      <p className="muted">
        All of these go into a single commit when you choose Commit. {kept ? 'They are kept in this browser until then.' : ''}
      </p>
      {!kept && <p role="alert">The browser could not store the queue, so it will be lost if you close or reload this page.</p>}
      {entries.length === 0 && <p>Nothing is queued. Make a change, then choose Queue change.</p>}
      <ol className="entries">
        {entries.map((entry, i) => (
          <li key={entry.id}>
            <div className="entry-text">
              <strong>{entry.message}</strong>
            </div>
            <div className="entry-actions">
              <button type="button" aria-label={`Edit message ${i + 1}`} onClick={() => onEdit(entry)}>
                Edit message
              </button>
              <button type="button" aria-label={`Remove message ${i + 1}`} onClick={() => onRemove(entry)}>
                {i === entries.length - 1 ? 'Unqueue' : 'Merge into next'}
              </button>
            </div>
          </li>
        ))}
      </ol>
      {unqueued && <p>You also have changes that are not queued yet.</p>}
    </>
  );
}
