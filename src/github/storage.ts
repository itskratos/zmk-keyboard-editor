import type { QueueEntry } from './queue';

const PREFIX = 'zmk-keymap-editor:';
const TOKEN = `${PREFIX}github-token`;
const LAST = `${PREFIX}last-opened`;

/** Storage can be full or forbidden; the editor must work without it. */
function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch {
    return fallback;
  }
}

export const loadToken = (): string | null =>
  attempt(() => sessionStorage.getItem(TOKEN) ?? localStorage.getItem(TOKEN), null);

/** Keep the token until the tab is closed, or until it is removed if `remember` is set. */
export function saveToken(token: string, remember: boolean): void {
  clearToken();
  attempt(() => (remember ? localStorage : sessionStorage).setItem(TOKEN, token), undefined);
}
export function clearToken(): void {
  attempt(() => sessionStorage.removeItem(TOKEN), undefined);
  attempt(() => localStorage.removeItem(TOKEN), undefined);
}

export interface Location {
  readonly repo: string;
  readonly branch: string;
  readonly path: string;
}
const isLocation = (value: any): value is Location =>
  [value?.repo, value?.branch, value?.path].every((part) => typeof part === 'string');
export const loadLast = (): Location | null =>
  attempt(() => {
    const value: unknown = JSON.parse(localStorage.getItem(LAST) ?? 'null');
    return isLocation(value) ? value : null;
  }, null);
export const saveLast = ({ repo, branch, path }: Location): void =>
  attempt(() => localStorage.setItem(LAST, JSON.stringify({ repo, branch, path })), undefined);

export interface StoredQueue {
  readonly entries: readonly QueueEntry[];
  /** The version of the file that the queue is based on. */
  readonly baseSha: string;
  readonly baseText: string;
}
const queueKey = ({ repo, branch, path }: Location): string => `${PREFIX}queue:${JSON.stringify([repo, branch, path])}`;

export const loadQueue = (location: Location): StoredQueue | null =>
  attempt(() => {
    const value = JSON.parse(localStorage.getItem(queueKey(location)) ?? 'null');
    const valid =
      typeof value?.baseSha === 'string' &&
      typeof value.baseText === 'string' &&
      Array.isArray(value.entries) &&
      value.entries.length > 0 &&
      value.entries.every((e: any) => [e?.id, e?.message, e?.text].every((part) => typeof part === 'string'));
    return valid ? (value as StoredQueue) : null;
  }, null);

/** Returns whether the queue will survive a reload. */
export const saveQueue = (location: Location, queue: StoredQueue): boolean =>
  attempt(() => {
    if (queue.entries.length === 0) localStorage.removeItem(queueKey(location));
    else localStorage.setItem(queueKey(location), JSON.stringify(queue));
    return true;
  }, false);
