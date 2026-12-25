import { decodeKeymap, parseLayoutFile } from '../core';
import type { LayoutOption } from '../data';
import type { GitHub, Snapshot, TreeFile } from './api';
import { type BuildWorkflow, findBuildWorkflow } from './builds';
import type { QueueEntry } from './queue';
import { loadQueue, type Location, saveQueue, type StoredQueue } from './storage';

/** A keymap opened from a repository. */
export interface GitHubFile extends Location {
  readonly client: GitHub;
  readonly mode: string;
  /** Version of the file that `text` is, and the commit it was read from. */
  readonly sha: string;
  readonly commit: string;
  readonly text: string;
  readonly entries: readonly QueueEntry[];
  readonly layouts: readonly LayoutOption[];
  readonly workflow: BuildWorkflow | null;
}

/** The queue is based on a version of the file that is no longer the current one. */
export interface StaleQueue {
  readonly current: GitHubFile;
  readonly queue: StoredQueue;
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Keymaps in a repository; those in `config` are what ZMK builds, so they come first. */
export const keymapsIn = ({ files }: Snapshot): TreeFile[] =>
  files
    .filter(({ path }) => path.endsWith('.keymap'))
    .toSorted((a, b) => Number(b.path.startsWith('config/')) - Number(a.path.startsWith('config/')) || a.path.localeCompare(b.path));

/** Files that may describe the physical layout of the keyboard, most likely first. */
export function layoutCandidates({ files }: Snapshot, keymap: string): TreeFile[] {
  const id = nameOf(keymap).replace(/\.keymap$/, '').toLowerCase();
  const rank = (path: string): number => {
    const name = nameOf(path).toLowerCase();
    if (name === `${id}.json`) return 0;
    if (/^(?:config\/)?info\.json$/.test(path)) return 1;
    if (/(?:\.dtsi|\.overlay|\.dts)$/.test(name) && name.startsWith(id)) return name.includes('layout') ? 2 : 3;
    return /layouts?\.dtsi$/.test(name) ? 4 : Infinity;
  };
  return files
    .filter(({ path }) => rank(path) < Infinity)
    .toSorted((a, b) => rank(a.path) - rank(b.path))
    .slice(0, 8);
}

async function loadLayouts(client: GitHub, repo: string, snapshot: Snapshot, keymap: string): Promise<LayoutOption[]> {
  const found = await Promise.all(
    layoutCandidates(snapshot, keymap).map(async ({ path, sha }) => {
      try {
        const text = new TextDecoder().decode(await client.blob(repo, sha));
        return parseLayoutFile(text).map((l) => ({ ...l, id: `${path}/${l.id}`, name: `${path}: ${l.name}` }));
      } catch {
        // Most devicetree files have no layout, and a layout is only a convenience.
        return [];
      }
    }),
  );
  return found.flat();
}

/** Open a keymap together with its layouts and any changes queued earlier. */
export async function openKeymap(
  client: GitHub,
  { repo, branch }: Omit<Location, 'path'>,
  snapshot: Snapshot,
  { path, sha, mode }: TreeFile,
): Promise<GitHubFile | StaleQueue> {
  const [bytes, layouts, workflow] = await Promise.all([
    client.blob(repo, sha),
    loadLayouts(client, repo, snapshot, path),
    findBuildWorkflow(client, repo, snapshot),
  ]);
  let text: string;
  try {
    text = decodeKeymap(bytes);
  } catch {
    throw new Error(`${path} is not a UTF-8 text file`);
  }
  const location = { repo, branch, path };
  const file: GitHubFile = { ...location, client, mode, sha, commit: snapshot.commit, text, entries: [], layouts, workflow };
  const queue = loadQueue(location);
  if (!queue) return file;
  if (queue.baseSha === sha) return { ...file, entries: queue.entries };
  if (queue.entries.at(-1)!.text === text) {
    // It was committed, but the page closed before the queue could be cleared.
    saveQueue(location, { ...queue, entries: [] });
    return file;
  }
  return { current: file, queue };
}

/** The version the queue belongs to. Committing it will be refused, but it can be saved elsewhere. */
export const openStale = ({ current, queue }: StaleQueue): GitHubFile => ({
  ...current,
  sha: queue.baseSha,
  text: queue.baseText,
  entries: queue.entries,
});
