import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  addBehavior,
  addEntry,
  addLayer,
  addReconfiguration,
  addSensorBinding,
  changeBehavior,
  deleteEntry,
  deleteLayer,
  type EditResult,
  type EntryKind,
  ensureIncludes,
  freeName,
  findLayerReferences,
  type KeymapDocument,
  type KeymapParser,
  type Layout,
  layoutFromText,
  moveLayer,
  parseLayoutFile,
  planLayerDeletion,
  removeLastSensorBinding,
  renameLayer,
  replaceBinding,
  replaceBindings,
  resolveBehaviors,
  setProperties,
} from '../core';
import { BUILTIN_BEHAVIORS, encodersFor, isKnownKeyboard, type LayoutOption, layoutsFor } from '../data';
import { openFile, type OpenedFile, saveToFile } from '../editor/files';
import { type GeneratedFile, generateFiles } from '../editor/generate';
import { removeEntry, type QueueEntry } from '../github/queue';
import type { GitHubFile } from '../github/open';
import { saveQueue } from '../github/storage';
import { labelContext } from '../editor/labels';
import { layerOptions } from '../editor/layers';
import { type BehaviorEdit, Behaviors } from './Behaviors';
import { BindingEditor, type NewBinding } from './BindingEditor';
import { BuildStatus } from './BuildStatus';
import { CommitDialog, QueueDialog, QueueView } from './CommitDialog';
import { Combos, type EntryChange } from './Combos';
import { ConditionalLayers } from './ConditionalLayers';
import { Encoders } from './Encoders';
import { HelpLink } from './HelpLink';
import { Keyboard } from './Keyboard';
import { DeleteLayerDialog, LayerNameDialog } from './LayerDialogs';
import { Macros } from './Macros';
import { IssueLink } from './ProjectLinks';
import { type KeyChange, QuickAssign, ReplaceKeys } from './QuickAssign';
import { Review, type ReviewMode } from './Review';
import type { Source } from './Welcome';

type OpenDialog =
  | { type: 'key'; binding: number }
  /** Without a number, for adding one. */
  | { type: 'encoder'; binding?: number }
  | { type: 'add' | 'duplicate' | 'rename' | 'delete' | 'quick-assign' | 'replace-keys' }
  | { type: 'review'; mode: ReviewMode }
  /** With an entry, to edit its message. */
  | { type: 'queue'; entry?: QueueEntry }
  | { type: 'commit' };

interface History {
  readonly documents: readonly KeymapDocument[];
  readonly position: number;
}

type View = 'layers' | 'combos' | 'conditional-layers' | 'macros' | 'behaviors' | 'queue';
const VIEWS: readonly (readonly [View, string])[] = [
  ['layers', 'Layers'],
  ['combos', 'Combos'],
  ['conditional-layers', 'Conditional layers'],
  ['macros', 'Macros'],
  ['behaviors', 'Behaviors'],
];
const BUILTIN_LABELS: ReadonlySet<string> = new Set(BUILTIN_BEHAVIORS.map(({ label }) => label));
const NEW_ENCODER = { text: '&inc_dec_kp C_VOL_UP C_VOL_DN', behavior: 'inc_dec_kp', params: [{ text: 'C_VOL_UP' }, { text: 'C_VOL_DN' }] };

const FROM_TEXT = 'from-text';

/** Arrange keys like the text of the first layer that can be read. */
function textLayout(document: KeymapDocument): Layout {
  const items = document.layers.find((layer) => layer.bindings?.certain)?.bindings?.items ?? [];
  return layoutFromText(
    items.map(({ range }) => {
      const before = document.source.slice(0, range.start).split('\n');
      return { line: before.length, column: before.at(-1)!.replace(/^.*</, '').length };
    }),
  );
}

export function Editor({
  parser,
  file,
  source,
  github,
  settings,
  onClose,
}: {
  readonly parser: KeymapParser;
  readonly file: OpenedFile;
  readonly source: Source;
  /** Where the file came from, if it was opened from a repository. */
  readonly github?: GitHubFile;
  readonly settings: ReactNode;
  readonly onClose: () => void;
}) {
  const [history, setHistory] = useState<History>(() => {
    // Queued changes are applied again, each as one step that can be undone.
    const texts = [file.text, ...(github?.entries ?? []).map(({ text }) => text)];
    return { documents: texts.map((text) => parser.parse(text)), position: texts.length - 1 };
  });
  /** What the file on disk or on GitHub contains, as far as we know. */
  const [saved, setSaved] = useState(file.text);
  /** Last version the user downloaded or copied. The diff still starts from the original. */
  const [exported, setExported] = useState<string | null>(null);
  const [queue, setQueue] = useState<readonly QueueEntry[]>(github?.entries ?? []);
  const [queueKept, setQueueKept] = useState(true);
  /** Version of the file on GitHub that `saved` is, and the commit whose build is shown. */
  const [remote, setRemote] = useState({ sha: github?.sha ?? '', commit: github?.commit ?? '', isNew: false });
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>('layers');
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [loadedLayouts, setLoadedLayouts] = useState<readonly LayoutOption[]>(github?.layouts ?? []);
  const [layoutId, setLayoutId] = useState<string | null>(null);

  const document = history.documents[history.position]!;
  const behaviors = useMemo(() => resolveBehaviors(document, BUILTIN_BEHAVIORS), [document]);
  const context = useMemo(() => labelContext(document, behaviors), [document, behaviors]);
  const files = useMemo(
    () => generateFiles({ name: file.name, original: saved, text: document.source, path: github?.path }),
    [file.name, saved, document, github],
  );
  const changed = document.source !== saved;
  const queuedText = queue.at(-1)?.text ?? saved;
  const unqueued = document.source !== queuedText;
  // Queued changes are stored in the browser, so only the others can get lost.
  const dirty = (github && queueKept ? unqueued : changed) && document.source !== exported;
  const position = Math.min(selected, document.layers.length - 1);
  const layer = document.layers[position];
  const certainLayer = document.layers.find((l) => l.bindings?.certain);
  const keyCount = certainLayer?.bindings?.items.length ?? 0;

  const layouts = useMemo(() => {
    const known = layoutsFor(file.name, keyCount);
    const text: LayoutOption = { id: FROM_TEXT, ...textLayout(document) };
    // Only trust ZMK's layouts by default if the file is named after that keyboard.
    const fits = loadedLayouts.filter((l) => l.keys.length === keyCount);
    const others = loadedLayouts.filter((l) => l.keys.length !== keyCount);
    return [...fits, ...(isKnownKeyboard(file.name) ? [...known, text] : [text, ...known]), ...others];
  }, [file.name, keyCount, document, loadedLayouts]);
  const layout = layouts.find(({ id }) => id === layoutId) ?? layouts[0]!;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const step = useCallback((by: number) => {
    setMessage(null);
    setHistory((h) => (h.documents[h.position + by] ? { ...h, position: h.position + by } : h));
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const typing = event.target instanceof HTMLElement && event.target.matches('input, textarea, select');
      if (dialog || typing || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      step(key === 'y' || event.shiftKey ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, step]);

  /** Record a successful edit as one undo step. Returns an error message otherwise. */
  const commit = (result: EditResult, select = position): string | null => {
    if (!result.ok) return result.error.message;
    setHistory(({ documents, position: at }) => ({
      documents: [...documents.slice(0, at + 1), result.document],
      position: at + 1,
    }));
    setSelected(select);
    setDialog(null);
    setMessage(null);
    return null;
  };

  /** Edit after adding the headers that the new content needs, as one undo step. */
  const withIncludes = (kinds: NewBinding['kinds'], edit: (from: KeymapDocument) => EditResult): string | null => {
    const prepared = ensureIncludes(parser, document, kinds);
    return commit(prepared.ok ? edit(prepared.document) : prepared);
  };
  const applyBinding = (binding: number, { text, kinds }: NewBinding): string | null =>
    withIncludes(kinds, (from) =>
      replaceBinding(parser, from, { layer: position, binding }, text, { keepColumns: true }),
    );
  const applyKeys = (changes: readonly KeyChange[]): string | null =>
    withIncludes(changes.some(({ text }) => /\s/.test(text)) ? ['keycode'] : [], (from) => replaceBindings(parser, from, { layer: position }, changes, { keepColumns: true }));
  const applyEncoder = (binding: number | undefined, { text, kinds }: NewBinding): string | null =>
    withIncludes(kinds, (from) =>
      binding === undefined
        ? addSensorBinding(parser, from, position, text)
        : replaceBinding(parser, from, { layer: position, binding, list: 'sensorBindings' }, text),
    );

  const addEntryOf = (kind: EntryKind, { name, properties, kinds }: EntryChange): string | null => {
    const given = Object.entries(properties).flatMap(([key, value]) => (value === null ? [] : [[key, value] as const]));
    return withIncludes(kinds, (from) => addEntry(parser, from, kind, name, Object.fromEntries(given)));
  };
  const changeEntry = (entry: { node: number; name: string }, { name, properties, kinds }: EntryChange): string | null =>
    withIncludes(kinds, (from) =>
      setProperties(parser, from, entry.node, properties, name === entry.name ? undefined : freeName(from, name, 'entry')),
    );
  const behaviorActions = {
    onAdd: (compatible: string, { kinds, ...change }: BehaviorEdit) =>
      withIncludes(kinds, (from) => addBehavior(parser, from, compatible, change, BUILTIN_LABELS)),
    onChange: (node: number, { kinds, ...change }: BehaviorEdit) =>
      withIncludes(kinds, (from) => changeBehavior(parser, from, node, change, BUILTIN_LABELS)),
    onDelete: (node: number) => attempt(deleteEntry(parser, document, node)),
  };
  /** For actions without a dialog that could show the error. */
  const attempt = (result: EditResult): void => {
    const error = commit(result);
    if (error !== null) setMessage({ error: true, text: error });
  };

  const changeQueue = (entries: readonly QueueEntry[], base = { sha: remote.sha, text: saved }): void => {
    setQueue(entries);
    if (github) setQueueKept(saveQueue(github, { entries, baseSha: base.sha, baseText: base.text }));
  };
  const queueChange = (text: string, entry?: QueueEntry): void => {
    changeQueue(
      entry
        ? queue.map((other) => (other.id === entry.id ? { ...other, message: text } : other))
        : [...queue, { id: `${Date.now()}-${queue.length}`, message: text, text: document.source }],
    );
    setMessage(entry ? null : { error: false, text: 'Added to the queue. Nothing is committed until you choose Commit.' });
    setDialog(null);
  };
  const commitFiles = async (to: GitHubFile, text: string, chosen: readonly GeneratedFile[]): Promise<void> => {
    const result = await to.client.commit(
      to.repo,
      to.branch,
      text,
      chosen.map(({ path, bytes }) => ({ path, bytes, mode: to.mode, baseSha: remote.sha })),
    );
    const base = { sha: result.blobs.get(to.path)!, text: chosen[0]!.text };
    setSaved(base.text);
    setRemote({ sha: base.sha, commit: result.commit, isNew: true });
    changeQueue([], base);
    setDialog(null);
    setMessage({ error: false, text: `Committed to ${to.repo}, branch ${to.branch}.` });
  };

  const move = (by: number): void => {
    const error = commit(moveLayer(parser, document, behaviors, position, position + by), position + by);
    const { cautions } = findLayerReferences(document, behaviors);
    if (error !== null) setMessage({ error: true, text: error });
    else if (cautions.length > 0) setMessage({ error: false, text: `Layer moved. Please check: ${cautions.join('. ')}.` });
  };

  const loadLayout = async (): Promise<void> => {
    try {
      const opened = await openFile(['.json', '.dtsi', '.overlay', '.dts'], false);
      if (!opened) return;
      const found = parseLayoutFile(opened.text).map((l) => ({
        ...l,
        id: `${opened.name}/${l.id}`,
        name: `${opened.name}: ${l.name}`,
      }));
      const best = found.find((l) => l.keys.length === keyCount) ?? found[0]!;
      setLoadedLayouts(found);
      setLayoutId(best.id);
      setMessage(null);
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : String(error) });
    }
  };

  const close = (): void => {
    // eslint-disable-next-line no-alert
    if (!dirty || window.confirm('Discard your unsaved changes?')) onClose();
  };
  const closeDialog = (): void => setDialog(null);
  const layerName = layer ? (layer.displayName ?? layer.name) : '';
  const problems = document.diagnostics.filter(({ severity }) => severity !== 'info');
  const notes = document.diagnostics.filter(({ code }) => code === 'uninspected-include');
  const bindings = layer?.bindings;
  const options = useMemo(() => layerOptions(document, behaviors), [document, behaviors]);
  const encoder = dialog?.type === 'encoder' && dialog.binding !== undefined ? layer?.sensorBindings?.items[dialog.binding] : undefined;
  const selectedBinding = dialog?.type === 'key' ? bindings?.items[dialog.binding] : undefined;

  return (
    <>
      <header className="toolbar">
        <button type="button" onClick={close}>
          Close
        </button>
        <strong className="name">
          {file.name}
          {github && (
            <span className="muted">
              {' '}
              {github.repo}, {github.branch}
            </span>
          )}
          {dirty && <span className="muted"> ({github ? 'changes not queued' : 'unsaved changes'})</span>}
        </strong>
        <HelpLink>Help</HelpLink>
        <IssueLink />
        {settings}
        <button type="button" disabled={history.position === 0} onClick={() => step(-1)}>
          Undo
        </button>
        <button type="button" disabled={history.position === history.documents.length - 1} onClick={() => step(1)}>
          Redo
        </button>
        <button type="button" onClick={() => setDialog({ type: 'review', mode: 'generate' })}>
          Generate files
        </button>
        {github ? (
          <>
            <button type="button" disabled={!unqueued} onClick={() => setDialog({ type: 'queue' })}>
              Queue change…
            </button>
            <button type="button" className="primary" disabled={!changed && queue.length === 0} onClick={() => setDialog({ type: 'commit' })}>
              Commit…{queue.length > 0 && ` (${queue.length} queued)`}
            </button>
          </>
        ) : (
          <button type="button" className="primary" disabled={!changed} onClick={() => setDialog({ type: 'review', mode: 'save' })}>
            Save…
          </button>
        )}
      </header>

      {github && <BuildStatus key={remote.commit} file={github} commit={remote.commit} isNew={remote.isNew} />}

      <div className="views" role="group" aria-label="View">
        {(github ? [...VIEWS, ['queue', `Queue (${queue.length})`] as const] : VIEWS).map(([id, name]) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            onClick={() => {
              setView(id);
              setMessage(null);
            }}
          >
            {name}
          </button>
        ))}
      </div>

      <main className={view === 'layers' ? 'editor' : 'editor single'}>
        {view === 'layers' && (
        <nav aria-label="Layers">
          <ol>
            {document.layers.map(({ name, displayName, index, editable }, i) => (
              <li key={name}>
                <button type="button" aria-current={i === position} onClick={() => setSelected(i)}>
                  <span className="number">{index ?? '?'}</span> {displayName ?? name}
                  {!editable && <span className="muted"> (read-only)</span>}
                </button>
              </li>
            ))}
          </ol>
          {layer && (
            <button type="button" onClick={() => setDialog({ type: 'add' })}>
              Add layer
            </button>
          )}
        </nav>
        )}

        <div className="content">
          {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
          {view === 'queue' && (
            <QueueView
              entries={queue}
              unqueued={unqueued}
              kept={queueKept}
              onEdit={(entry) => setDialog({ type: 'queue', entry })}
              onRemove={({ id }) => changeQueue(removeEntry(queue, id))}
            />
          )}
          {view === 'combos' && (
            <Combos
              context={context}
              layout={layout}
              options={options}
              base={certainLayer}
              onAdd={(change) => addEntryOf('combo', change)}
              onChange={changeEntry}
              onDelete={({ node }) => attempt(deleteEntry(parser, document, node))}
            />
          )}
          {view === 'conditional-layers' && (
            <ConditionalLayers
              context={context}
              options={options}
              onAdd={(change) => addEntryOf('conditional-layer', change)}
              onChange={changeEntry}
              onDelete={({ node }) => attempt(deleteEntry(parser, document, node))}
            />
          )}
          {view === 'macros' && <Macros context={context} layout={layout} base={certainLayer} {...behaviorActions} />}
          {view === 'behaviors' && (
            <Behaviors
              context={context}
              layout={layout}
              base={certainLayer}
              builtins={BUILTIN_BEHAVIORS}
              onConfigure={({ kinds, ...change }) =>
                withIncludes(kinds, (from) => addReconfiguration(parser, from, change))
              }
              {...behaviorActions}
            />
          )}
          {view === 'layers' && layer && (
            <>
              <div className="layer-header">
                <h1>{layerName}</h1>
                <button type="button" disabled={!layer.editable} onClick={() => setDialog({ type: 'rename' })}>
                  Rename
                </button>
                <button type="button" onClick={() => setDialog({ type: 'duplicate' })}>
                  Duplicate
                </button>
                <button type="button" disabled={position === 0} onClick={() => move(-1)}>
                  Move up
                </button>
                <button type="button" disabled={position === document.layers.length - 1} onClick={() => move(1)}>
                  Move down
                </button>
                <button type="button" onClick={() => setDialog({ type: 'delete' })}>
                  Delete
                </button>
                <button type="button" disabled={!layer.editable || !bindings?.items.length} onClick={() => setDialog({ type: 'quick-assign' })}>
                  Quick assign…
                </button>
                <button type="button" disabled={!layer.editable || !bindings?.items.length} onClick={() => setDialog({ type: 'replace-keys' })}>
                  Replace keys…
                </button>
              </div>
              {!layer.editable && (
                <div className="notice">
                  This layer is read-only and will be kept exactly as it is:
                  <ul>
                    {[...new Set(layer.readOnlyReasons.map((reason) => reason.message))].map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              {bindings?.certain ? (
                <>
                  <Keyboard
                    layout={layout}
                    bindings={bindings.items}
                    context={context}
                    editable={layer.editable}
                    onSelect={(binding) => setDialog({ type: 'key', binding })}
                  />
                  {bindings.items.length !== layout.keys.length && (
                    <p className="notice">
                      This layer has {bindings.items.length} bindings, but the layout has {layout.keys.length} keys. Choose
                      another layout if keys appear in the wrong place.
                    </p>
                  )}
                </>
              ) : (
                <pre className="code">
                  {bindings ? document.source.slice(bindings.range.start, bindings.range.end) : 'This layer has no bindings.'}
                </pre>
              )}
              <div className="layout-choice">
                <label>
                  Keyboard layout{' '}
                  <select value={layout.id} onChange={(event) => setLayoutId(event.target.value)}>
                    {layouts.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={() => void loadLayout()}>
                  Load layout file…
                </button>
              </div>
              <Encoders
                layer={layer}
                names={encodersFor(file.name)}
                context={context}
                onSelect={(binding) => setDialog({ type: 'encoder', binding })}
                onAdd={() => setDialog({ type: 'encoder' })}
                onRemove={() => attempt(removeLastSensorBinding(parser, document, position))}
              />
            </>
          )}
          {(problems.length > 0 || notes.length > 0) && (
            <details open={!layer}>
              <summary>
                {problems.length + notes.length} {problems.length + notes.length === 1 ? 'note' : 'notes'} about this file
              </summary>
              <ul>
                {notes.map(({ message: text, range }) => (
                  <li key={range.start}>
                    {text}. If it defines layers, the layer numbers shown here are wrong.
                  </li>
                ))}
                {problems.map(({ code, message: text, position: at, range, layer: name }) => (
                  <li key={`${code}:${range.start}:${range.end}:${name}:${text}`}>
                    Line {at.line}: {text}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </main>

      {dialog?.type === 'key' && selectedBinding && (
        <BindingEditor
          title={`Key ${dialog.binding}`}
          binding={selectedBinding}
          context={context}
          onApply={(binding) => applyBinding(dialog.binding, binding)}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'quick-assign' && bindings && (
        <QuickAssign
          title={`Quick assign: ${layerName}`}
          bindings={bindings.items}
          layout={layout}
          context={context}
          onApply={applyKeys}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'replace-keys' && bindings && (
        <ReplaceKeys title={`Replace keys: ${layerName}`} bindings={bindings.items} onApply={applyKeys} onClose={closeDialog} />
      )}
      {dialog?.type === 'encoder' && (
        <BindingEditor
          title={dialog.binding === undefined ? 'Add encoder' : `Encoder ${dialog.binding + 1}`}
          binding={encoder ?? NEW_ENCODER}
          sensor
          isNew={!encoder}
          context={context}
          onApply={(binding) => applyEncoder(dialog.binding, binding)}
          onClose={closeDialog}
        />
      )}
      {(dialog?.type === 'add' || dialog?.type === 'duplicate') && (
        <LayerNameDialog
          title={dialog.type === 'add' ? 'Add layer' : `Duplicate ${layerName}`}
          action="Add layer"
          initial={dialog.type === 'add' ? '' : `${layerName} copy`}
          onSubmit={(name) =>
            commit(
              addLayer(parser, document, name, dialog.type === 'add' ? undefined : position),
              document.layers.length,
            )
          }
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'rename' && (
        <LayerNameDialog
          title={`Rename ${layerName}`}
          action="Rename"
          initial={layerName}
          onSubmit={(name) => commit(renameLayer(parser, document, position, name))}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'delete' && layer && (
        <DeleteLayerDialog
          document={document}
          position={position}
          plan={planLayerDeletion(document, behaviors, position)}
          onConfirm={() => commit(deleteLayer(parser, document, behaviors, position), Math.max(0, position - 1))}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'queue' && (
        <QueueDialog
          initial={dialog.entry?.message}
          onSubmit={(text) => queueChange(text, dialog.entry)}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'commit' && github && (
        <CommitDialog
          target={`${github.repo}, branch ${github.branch}`}
          entries={queue}
          unqueued={unqueued}
          filesFor={(all) =>
            all ? files : generateFiles({ name: file.name, original: saved, text: queuedText, path: github.path })
          }
          onCommit={(text, chosen) => commitFiles(github, text, chosen)}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'review' && (
        <Review
          mode={dialog.mode}
          files={files}
          note={github && unqueued ? 'This includes changes that you have not queued yet.' : undefined}
          onSave={
            source === 'file' && file.handle
              ? async () => {
                  await saveToFile(file.handle!, saved, files[0]!.text);
                  setSaved(files[0]!.text);
                  setMessage({ error: false, text: `Saved ${file.name}.` });
                }
              : undefined
          }
          onExported={() => {
            // With a file on disk, only writing to it counts as saved.
            if (!file.handle && !github) setExported(document.source);
          }}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
