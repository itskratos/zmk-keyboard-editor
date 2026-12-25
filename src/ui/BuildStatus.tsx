import { useCallback, useEffect, useState } from 'react';
import { download } from '../editor/files';
import type { Run } from '../github/api';
import { downloadFirmware, findRun, firmwareName, stateOf } from '../github/builds';
import type { GitHubFile } from '../github/open';

/** What to look for: the run of a commit, or one that was started by hand. */
type Target =
  | { readonly type: 'commit'; readonly sha: string; readonly expected: boolean }
  | { readonly type: 'rebuild'; readonly known: ReadonlySet<number> };

const INTERVAL = 5000;
/** A run normally appears within seconds; after a minute there will be none. */
const PATIENCE = 12;
const TEXTS = { waiting: 'queued', running: 'running', passed: 'passed', failed: 'failed', stopped: 'was cancelled or skipped' };
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function whyNoRun({ workflow }: GitHubFile): string {
  if (!workflow) return 'No workflow that builds firmware was found on this branch.';
  if (workflow.onPush === 'no') return `${workflow.path} does not run when something is pushed.`;
  if (workflow.onPush === 'filtered') return `${workflow.path} runs only for certain branches or files.`;
  return 'Check that Actions are enabled for this repository.';
}

export function BuildStatus({
  file,
  commit,
  isNew,
}: {
  readonly file: GitHubFile;
  /** The last commit on the branch that this page knows of. */
  readonly commit: string;
  /** This page just made the commit, so a build should follow. */
  readonly isNew: boolean;
}) {
  const [target, setTarget] = useState<Target>({ type: 'commit', sha: commit, expected: isNew });
  const [run, setRun] = useState<Run | null>(null);
  const [phase, setPhase] = useState<'looking' | 'none' | 'following' | 'done' | 'error'>('looking');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { client, repo, branch, workflow } = file;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    let attempts = 0;
    const check = async (): Promise<void> => {
      try {
        const runs = await client.runs(repo, target.type === 'commit' ? { sha: target.sha } : { dispatchedOn: branch });
        if (!active) return;
        const found = findRun(runs, workflow, target.type === 'rebuild' ? target.known : new Set());
        setRun(found);
        attempts++;
        if (found) {
          const finished = found.status === 'completed';
          setPhase(finished ? 'done' : 'following');
          if (finished) return;
        } else if ((target.type === 'commit' && !target.expected) || attempts >= PATIENCE) {
          setPhase('none');
          return;
        }
        timer = setTimeout(() => void check(), INTERVAL);
      } catch (problem) {
        if (!active) return;
        setError(messageOf(problem));
        setPhase('error');
      }
    };
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, repo, branch, workflow, target]);

  const look = useCallback((next: Target) => {
    setRun(null);
    setError(null);
    setPhase('looking');
    setTarget(next);
  }, []);

  const rebuild = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const known = new Set((await client.runs(repo, { dispatchedOn: branch })).map(({ id }) => id));
      await client.startWorkflow(repo, workflow!.path, branch);
      look({ type: 'rebuild', known });
    } catch (problem) {
      setError(messageOf(problem));
    }
    setBusy(false);
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const { name, zip } = await downloadFirmware(client, repo, run!);
      download(`${name}.zip`, zip);
    } catch (problem) {
      setError(
        `${messageOf(problem)} You can also download it from the build’s page on GitHub and name the folder ${firmwareName(run!)}.`,
      );
    }
    setBusy(false);
  };

  const state = run && stateOf(run);
  const sha = (run?.sha ?? (target.type === 'commit' ? target.sha : commit)).slice(0, 7);
  const active = phase === 'looking' || phase === 'following';
  return (
    <section className="build" aria-label="Firmware build">
      <p role="status">
        {state ? (
          <>
            Firmware build of <code>{sha}</code> <strong className={`build-${state}`}>{TEXTS[state]}</strong>.{' '}
            <a href={run.url} target="_blank" rel="noreferrer">
              View on GitHub
            </a>
          </>
        ) : phase === 'looking' ? (
          target.type === 'commit' && !target.expected ? 'Looking for the last firmware build…' : 'Waiting for the firmware build to start…'
        ) : phase === 'none' ? (
          target.type === 'commit' && !target.expected ? (
            <>
              There is no firmware build of the current commit <code>{sha}</code>.
            </>
          ) : (
            `No firmware build has started. ${whyNoRun(file)}`
          )
        ) : null}
      </p>
      {error !== null && <p role="alert">{error}</p>}
      <div className="entry-actions">
        {state === 'passed' && (
          <button type="button" className="primary" disabled={busy} title={`${firmwareName(run!)}.zip`} onClick={() => void save()}>
            Download firmware
          </button>
        )}
        {(phase === 'none' || phase === 'error') && (
          <button type="button" onClick={() => look({ ...target })}>
            Check again
          </button>
        )}
        <button
          type="button"
          disabled={busy || active || !workflow?.canStart}
          title={
            workflow?.canStart
              ? `Build the last commit on ${branch} again, without a new commit`
              : workflow
                ? `${workflow.path} cannot be started by hand, because it has no workflow_dispatch trigger`
                : 'No workflow that builds firmware was found on this branch'
          }
          onClick={() => void rebuild()}
        >
          Rebuild
        </button>
      </div>
    </section>
  );
}
