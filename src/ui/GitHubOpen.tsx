import { useEffect, useEffectEvent, useState } from 'react';
import { DEFAULT_API, GitHub, type Repository, type Snapshot } from '../github/api';
import { type GitHubFile, keymapsIn, openKeymap, openStale, type StaleQueue } from '../github/open';
import { HelpLink } from './HelpLink';
import { clearToken, loadLast, loadToken, saveLast, saveQueue, saveToken } from '../github/storage';

const API: string = import.meta.env.VITE_GITHUB_API ?? DEFAULT_API;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Connect to GitHub and choose a keymap from a repository. */
export function GitHubOpen({ onOpen }: { readonly onOpen: (file: GitHubFile) => void }) {
  const [client, setClient] = useState<GitHub | null>(() => {
    const token = loadToken();
    return token === null ? null : new GitHub(token, { api: API });
  });
  const [notice, setNotice] = useState<string | null>(null);
  if (!client) {
    return (
      <TokenForm
        notice={notice}
        onConnect={(token, remember) => {
          saveToken(token, remember);
          setNotice(null);
          setClient(new GitHub(token, { api: API }));
        }}
      />
    );
  }
  return (
    <RepositoryPicker
      client={client}
      onOpen={onOpen}
      onDisconnect={(reason) => {
        clearToken();
        setNotice(reason);
        setClient(null);
      }}
    />
  );
}

function TokenForm({
  notice,
  onConnect,
}: {
  readonly notice: string | null;
  readonly onConnect: (token: string, remember: boolean) => void;
}) {
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
  return (
    <form
      className="github-open"
      onSubmit={(event) => {
        event.preventDefault();
        onConnect(token.trim(), remember);
      }}
    >
      <h2>Connect to GitHub</h2>
      {notice !== null && <p role="alert">{notice}</p>}
      <p>
        <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">
          Create a fine-grained token
        </a>{' '}
        for your ZMK config repository only, with these repository permissions:
      </p>
      <ul>
        <li>
          <strong>Contents: read and write</strong>, to open and commit your keymap
        </li>
        <li>
          <strong>Actions: read-only</strong>, to follow builds and download firmware, or <strong>read and write</strong> to
          also use Rebuild
        </li>
      </ul>
      <label className="field">
        Token
        <input type="password" autoComplete="off" spellCheck={false} value={token} onChange={(event) => setToken(event.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Remember it in this
        browser. Otherwise it is forgotten when you close the tab.
      </label>
      {remember && (
        <p className="notice">
          Do not do this on a shared computer. Other pages under <strong>{window.location.host}</strong> could also read a
          remembered token. “Forget token”, on the next page, removes it.
        </p>
      )}
      <div>
        <button type="submit" className="primary" disabled={token.trim() === ''}>
          Connect
        </button>
      </div>
      <section className="choice" aria-label="Your token and privacy">
        <h3>Your token and privacy</h3>
        <ul>
          <li>
            <strong>This site has no server.</strong> Your token stays in your browser and is sent only to GitHub. The people
            who run this site never receive it.
          </li>
          <li>
            <strong>It opens only what you allow.</strong> Limit the token to your config repository and give it an expiry
            date. You can revoke it on GitHub at any time.
          </li>
          <li>
            <strong>Everyone works separately.</strong> Other people using this site cannot see your token or uncommitted
            changes. Commits are visible to anyone who can see your repository.
          </li>
        </ul>
        <details>
          <summary>Working on the same keymap, and what stays in this browser</summary>
          <ul>
            <li>
              If someone else changes the same keymap on GitHub while you edit it, your commit is refused instead of
              overwriting theirs. You keep your changes, but have to redo them on the latest version.
            </li>
            <li>Open a keymap in one tab only. Two tabs share one saved queue, and the last one to change it wins.</li>
            <li>
              Queued changes and the name of the last repository you opened stay in this browser, even after the token is
              forgotten.
            </li>
            <li>As with any site, you trust the code it runs. You can also run this editor on your own computer.</li>
          </ul>
        </details>
        <HelpLink section="queue">How queueing, committing and firmware downloads work</HelpLink>
      </section>
    </form>
  );
}

function RepositoryPicker({
  client,
  onOpen,
  onDisconnect,
}: {
  readonly client: GitHub;
  readonly onOpen: (file: GitHubFile) => void;
  readonly onDisconnect: (reason: string | null) => void;
}) {
  const [last] = useState(loadLast);
  const [repositories, setRepositories] = useState<readonly Repository[] | null>(null);
  const [repo, setRepo] = useState('');
  const [branches, setBranches] = useState<readonly string[] | null>(null);
  const [branch, setBranch] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [path, setPath] = useState('');
  const [stale, setStale] = useState<StaleQueue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rejectToken = useEffectEvent((reason: string) => onDisconnect(reason));

  // Each step loads what the next one needs; `active` drops answers that come too late.
  useEffect(() => {
    let active = true;
    client.repositories().then(
      (found) => {
        if (!active) return;
        setRepositories(found);
        setRepo((found.find(({ name }) => name === last?.repo) ?? found.find(({ name }) => /zmk/i.test(name)) ?? found[0])?.name ?? '');
      },
      (problem: unknown) => {
        if (!active) return;
        // A token that does not work should not be kept.
        if ((problem as { status?: number }).status === 401) rejectToken(messageOf(problem));
        else setError(messageOf(problem));
      },
    );
    return () => {
      active = false;
    };
  }, [client, last]);

  useEffect(() => {
    const repository = repositories?.find(({ name }) => name === repo);
    if (!repository) return;
    let active = true;
    client.branches(repo).then(
      (found) => {
        if (!active) return;
        setBranches(found);
        const wanted = last?.repo === repo && found.includes(last.branch) ? last.branch : repository.defaultBranch;
        setBranch(found.includes(wanted) ? wanted : (found[0] ?? ''));
      },
      (problem: unknown) => active && setError(messageOf(problem)),
    );
    return () => {
      active = false;
    };
  }, [client, repositories, repo, last]);

  useEffect(() => {
    if (branch === '') return;
    let active = true;
    client.snapshot(repo, branch).then(
      (found) => {
        if (!active) return;
        setSnapshot(found);
        const keymaps = keymapsIn(found);
        setPath((keymaps.find((file) => last?.repo === repo && file.path === last.path) ?? keymaps[0])?.path ?? '');
      },
      (problem: unknown) => active && setError(messageOf(problem)),
    );
    return () => {
      active = false;
    };
  }, [client, repo, branch, last]);

  const keymaps = snapshot ? keymapsIn(snapshot) : [];
  const open = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      // Look again, as the page may have been open for a while.
      const latest = await client.snapshot(repo, branch);
      const file = latest.files.find((candidate) => candidate.path === path);
      if (!file) throw new Error(`${path} no longer exists on ${branch}`);
      const opened = await openKeymap(client, { repo, branch }, latest, file);
      saveLast({ repo, branch, path });
      if ('queue' in opened) setStale(opened);
      else onOpen(opened);
    } catch (problem) {
      setError(messageOf(problem));
    }
    setBusy(false);
  };
  const reset = (): void => {
    setSnapshot(null);
    setPath('');
    setError(null);
    setStale(null);
  };

  return (
    <form
      className="github-open"
      onSubmit={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      <h2>Open from GitHub</h2>
      {error !== null && <p role="alert">{error}</p>}
      {repositories?.length === 0 ? (
        <p role="alert">This token gives access to no repository that you can change.</p>
      ) : (
        <>
          <label className="field">
            Repository
            <select
              value={repo}
              disabled={!repositories}
              onChange={(event) => {
                reset();
                setBranches(null);
                setBranch('');
                setRepo(event.target.value);
              }}
            >
              {!repositories && <option value="">{error === null ? 'Loading…' : ''}</option>}
              {repositories?.map(({ name }) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Branch
            <select
              value={branch}
              disabled={!branches}
              onChange={(event) => {
                reset();
                setBranch(event.target.value);
              }}
            >
              {branches?.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Keymap
            <select value={path} disabled={keymaps.length === 0} onChange={(event) => { setPath(event.target.value); setStale(null); }}>
              {keymaps.map((file) => (
                <option key={file.path}>{file.path}</option>
              ))}
            </select>
          </label>
          {snapshot && keymaps.length === 0 && <p>There is no .keymap file on this branch.</p>}
          {snapshot?.truncated && <p className="muted">This repository is very large, so some files may be missing here.</p>}
        </>
      )}
      {stale && (
        <div className="notice">
          <p>
            You have {stale.queue.entries.length} queued {stale.queue.entries.length === 1 ? 'change' : 'changes'} for this
            keymap, but it has since been changed on GitHub. They cannot be committed without undoing that change.
          </p>
          <ul>
            {stale.queue.entries.map(({ id, message }) => (
              <li key={id}>{message}</li>
            ))}
          </ul>
          <div className="layer-header">
            <button type="button" onClick={() => onOpen(openStale(stale))}>
              Open my queued version to copy or download it
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                saveQueue(stale.current, { ...stale.queue, entries: [] });
                onOpen(stale.current);
              }}
            >
              Delete the queue and open the current version
            </button>
          </div>
        </div>
      )}
      <div className="layer-header">
        <button type="submit" className="primary" disabled={path === '' || busy || stale !== null}>
          {busy ? 'Opening…' : 'Open keymap'}
        </button>
        <button type="button" onClick={() => onDisconnect(null)}>
          Forget token
        </button>
      </div>
    </form>
  );
}
