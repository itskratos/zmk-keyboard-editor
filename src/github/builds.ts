import { createZip, readZip, type ZipEntry } from '../editor/zip';
import type { GitHub, Run, Snapshot } from './api';

/** The workflow that builds the firmware. */
export interface BuildWorkflow {
  readonly path: string;
  /** Whether it seems to start on every push, or only on some or none. */
  readonly onPush: 'yes' | 'filtered' | 'no';
  readonly canStart: boolean;
}

export function readWorkflow(path: string, text: string): BuildWorkflow {
  const code = text.replace(/(^|\s)#.*$/gm, '$1');
  // `on:` either lists the events on its line or is followed by an indented block.
  const triggers = /^(?:on|"on"|'on')\s*:(.*(?:\r?\n(?:[ \t-].*)?)*)/m.exec(code)?.[1] ?? '';
  const push = /\bpush\b/.test(triggers);
  const pushBlock = /^([ \t]+)push\s*:(.*(?:\r?\n(?:\1[ \t]+.*|[ \t]*(?=\r?\n)))*)/m.exec(triggers)?.[2] ?? '';
  const filtered = /\b(?:branches|paths|tags)(?:-ignore)?\s*:/.test(pushBlock);
  return {
    path,
    onPush: push ? (filtered ? 'filtered' : 'yes') : 'no',
    canStart: /\bworkflow_dispatch\b/.test(triggers),
  };
}

/** Find the workflow that calls ZMK's build, or else one named `build`. */
export async function findBuildWorkflow(client: GitHub, repo: string, { files }: Snapshot): Promise<BuildWorkflow | null> {
  const candidates = files.filter(({ path }) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path));
  const read = await Promise.all(
    candidates.slice(0, 20).map(async ({ path, sha }) => ({ path, text: new TextDecoder().decode(await client.blob(repo, sha)) })),
  );
  const found =
    read.find(({ text }) => text.includes('build-user-config.yml')) ??
    read.find(({ path }) => /\/build\.ya?ml$/.test(path)) ??
    read.find(({ text }) => /\bwest build\b/.test(text));
  return found ? readWorkflow(found.path, found.text) : null;
}

/** The newest run of the build workflow, or of any if it is not known. */
export const findRun = (runs: readonly Run[], workflow: BuildWorkflow | null, ignore: ReadonlySet<number>): Run | null =>
  runs.find((run) => !ignore.has(run.id) && (workflow === null || run.workflow === workflow.path)) ?? null;

export type BuildState = 'waiting' | 'running' | 'passed' | 'failed' | 'stopped';

export function stateOf({ status, conclusion }: Run): BuildState {
  if (status !== 'completed') return status === 'in_progress' ? 'running' : 'waiting';
  if (conclusion === 'success') return 'passed';
  return conclusion === 'cancelled' || conclusion === 'skipped' || conclusion === 'stale' ? 'stopped' : 'failed';
}

/** `YYYY-MM-DD-firmware-<sha>`: the local day the build finished and the commit it built. */
export function firmwareName({ updatedAt, sha }: Pick<Run, 'updatedAt' | 'sha'>): string {
  const date = new Date(updatedAt);
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return `${day}-firmware-${sha.slice(0, 7)}`;
}

/** Fetch the firmware of a run and repack it inside a directory with the right name. */
export async function downloadFirmware(client: GitHub, repo: string, run: Run): Promise<{ name: string; zip: Uint8Array }> {
  const all = await client.artifacts(repo, run.id);
  if (all.length === 0) throw new Error('This build has no files to download.');
  const available = all.filter(({ expired }) => !expired);
  if (available.length === 0) throw new Error('GitHub has deleted the files of this build because of their age. Use Rebuild to make them again.');
  // ZMK's workflow merges everything into `firmware`. Customized ones may not.
  const merged = available.filter(({ name }) => name === 'firmware');
  const wanted = merged.length > 0 ? merged.slice(0, 1) : available;
  const name = firmwareName(run);
  const files: ZipEntry[] = [];
  for (const artifact of wanted) {
    const directory = wanted.length > 1 ? `${name}/${artifact.name}` : name;
    for (const { path, bytes } of await readZip(await client.artifactZip(repo, artifact.id))) {
      files.push({ path: `${directory}/${path}`, bytes });
    }
  }
  if (files.length === 0) throw new Error('This build has no files to download.');
  return { name, zip: createZip(files, new Date(run.updatedAt)) };
}
