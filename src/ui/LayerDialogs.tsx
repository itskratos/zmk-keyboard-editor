import { useState } from 'react';
import type { DeletionPlan, KeymapDocument, Layer } from '../core';
import { Dialog } from './Dialog';

export function LayerNameDialog({
  title,
  action,
  initial,
  onSubmit,
  onClose,
}: {
  readonly title: string;
  readonly action: string;
  readonly initial: string;
  /** Returns an error message, or null on success. */
  readonly onSubmit: (name: string) => string | null;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError(onSubmit(name));
        }}
      >
        <label className="field">
          Layer name
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        {error !== null && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={name.trim() === ''}>
            {action}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

const nameOf = (layer: Layer): string => layer.displayName ?? layer.name;

export function DeleteLayerDialog({
  document,
  position,
  plan,
  onConfirm,
  onClose,
}: {
  readonly document: KeymapDocument;
  readonly position: number;
  readonly plan: DeletionPlan;
  readonly onConfirm: () => string | null;
  readonly onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const layer = document.layers[position]!;
  return (
    <Dialog title={`Delete layer ${nameOf(layer)}?`} onClose={onClose}>
      {plan.blocked === null ? (
        <>
          {plan.uses.length > 0 && (
            <>
              <p>These keys lead to this layer and will change:</p>
              <ul>
                {plan.uses.map(({ layer: other, binding, replacement }) => (
                  <li key={`${other}:${binding}`}>
                    {nameOf(document.layers[other]!)}, key {binding}:{' '}
                    <code>{document.layers[other]!.bindings!.items[binding]!.text}</code> becomes <code>{replacement}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p>References to later layers are renumbered. You can undo this.</p>
          {plan.cautions.length > 0 && (
            <>
              <p>Please check these yourself:</p>
              <ul>
                {plan.cautions.map((caution) => (
                  <li key={caution}>{caution}</li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <p role="alert">This layer cannot be deleted: {plan.blocked}.</p>
      )}
      {error !== null && <p role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        {plan.blocked === null && (
          <button type="button" className="danger" onClick={() => setError(onConfirm())}>
            Delete layer
          </button>
        )}
      </footer>
    </Dialog>
  );
}
