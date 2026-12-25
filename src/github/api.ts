/** The parts of GitHub's REST API used by the editor, called directly from the browser. */

export const DEFAULT_API = 'https://api.github.com';

export class GitHubError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}
/** The branch has changes that would be overwritten. Nothing was committed. */
export class ConflictError extends GitHubError {}

export interface Repository {
  /** `owner/name` */
  readonly name: string;
  readonly defaultBranch: string;
  readonly canPush: boolean;
}

export interface TreeFile {
  readonly path: string;
  readonly sha: string;
  /** Git file mode, e.g. `100644`. */
  readonly mode: string;
}

export interface Snapshot {
  readonly commit: string;
  readonly tree: string;
  readonly files: readonly TreeFile[];
  /** The repository is so large that GitHub left files out. */
  readonly truncated: boolean;
}

export interface FileChange {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly mode: string;
  /** Blob this change was based on. */
  readonly baseSha: string;
}

export interface CommitResult {
  readonly commit: string;
  readonly blobs: ReadonlyMap<string, string>;
}

export interface Run {
  readonly id: number;
  /** `queued`, `in_progress`, `completed` and some rarer ones that mean waiting. */
  readonly status: string;
  readonly conclusion: string | null;
  readonly url: string;
  /** Commit that is being built. */
  readonly sha: string;
  readonly updatedAt: string;
  /** Path of the workflow file. */
  readonly workflow: string;
}

export interface Artifact {
  readonly id: number;
  readonly name: string;
  readonly expired: boolean;
}

interface RequestOptions {
  readonly method?: string;
  readonly body?: unknown;
  /** Token permission that the request needs, to explain a refusal. */
  readonly needs: string;
}

const segments = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary);
}
export const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text.replace(/\s/g, '')), (char) => char.codePointAt(0)!);

export class GitHub {
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #api: string;

  constructor(token: string, options: { readonly fetch?: typeof fetch; readonly api?: string } = {}) {
    this.#token = token;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#api = options.api ?? DEFAULT_API;
  }

  async #send(path: string, { method = 'GET', body, needs }: RequestOptions, headers: Record<string, string>) {
    let response: Response;
    try {
      response = await this.#fetch(this.#api + path, {
        method,
        // GitHub lets browsers reuse answers for a minute, which would hide new commits and builds.
        cache: 'no-store',
        headers: { Authorization: `Bearer ${this.#token}`, ...headers },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new GitHubError('GitHub could not be reached. Check your connection and try again.');
    }
    if (!response.ok) throw await describeFailure(response, needs);
    return response;
  }

  async #json(path: string, options: RequestOptions): Promise<any> {
    const response = await this.#send(path, options, {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
    });
    const text = await response.text();
    return text === '' ? null : JSON.parse(text);
  }

  /** Follow pages until one is not full. */
  async #pages(path: string, pick: (page: any) => any[], needs: string, limit = 10): Promise<any[]> {
    const all: any[] = [];
    for (let page = 1; page <= limit; page++) {
      const items = pick(await this.#json(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, { needs }));
      all.push(...items);
      if (items.length < 100) break;
    }
    return all;
  }

  /** Repositories the user can push to, last changed first. */
  async repositories(): Promise<Repository[]> {
    const items = await this.#pages('/user/repos?sort=pushed', (page) => page, 'Metadata: read');
    return items.map(toRepository).filter(({ canPush }) => canPush);
  }

  async repository(repo: string): Promise<Repository> {
    return toRepository(await this.#json(`/repos/${segments(repo)}`, { needs: 'Metadata: read' }));
  }

  async branches(repo: string): Promise<string[]> {
    const items = await this.#pages(`/repos/${segments(repo)}/branches`, (page) => page, 'Contents: read');
    return items.map(({ name }) => name as string);
  }

  /** The files at the tip of a branch. */
  async snapshot(repo: string, branch: string): Promise<Snapshot> {
    const base = `/repos/${segments(repo)}/git`;
    const needs = 'Contents: read';
    const ref = await this.#json(`${base}/ref/heads/${segments(branch)}`, { needs });
    const commit = ref.object.sha as string;
    const { tree } = await this.#json(`${base}/commits/${commit}`, { needs });
    const listing = await this.#json(`${base}/trees/${tree.sha}?recursive=1`, { needs });
    return {
      commit,
      tree: tree.sha,
      truncated: listing.truncated === true,
      files: listing.tree
        .filter((entry: any) => entry.type === 'blob')
        .map(({ path, sha, mode }: any) => ({ path, sha, mode })),
    };
  }

  async blob(repo: string, sha: string): Promise<Uint8Array> {
    const { content } = await this.#json(`/repos/${segments(repo)}/git/blobs/${sha}`, { needs: 'Contents: read' });
    return fromBase64(content);
  }

  /**
   * Make one commit with these files on top of the branch as it is now. Changes
   * to other files in the meantime are kept; changes to these files are a conflict.
   */
  async commit(repo: string, branch: string, message: string, changes: readonly FileChange[]): Promise<CommitResult> {
    const base = `/repos/${segments(repo)}/git`;
    const needs = 'Contents: read and write';
    const now = await this.snapshot(repo, branch);
    const blobs = new Map<string, string>();
    for (const { path, bytes } of changes) {
      const body = { content: toBase64(bytes), encoding: 'base64' };
      blobs.set(path, (await this.#json(`${base}/blobs`, { method: 'POST', body, needs })).sha);
    }
    const current = new Map(now.files.map(({ path, sha }) => [path, sha]));
    // An earlier attempt may have succeeded although its answer got lost.
    if (changes.every(({ path }) => current.get(path) === blobs.get(path))) return { commit: now.commit, blobs };
    const changed = changes.filter(({ path, baseSha }) => current.get(path) !== baseSha);
    if (changed.length > 0) {
      throw new ConflictError(
        `${changed.map(({ path }) => path).join(', ')} was changed on ${branch} since you opened it, so nothing was committed.`,
      );
    }
    const tree = await this.#json(`${base}/trees`, {
      method: 'POST',
      needs,
      body: {
        base_tree: now.tree,
        tree: changes.map(({ path, mode }) => ({ path, mode, type: 'blob', sha: blobs.get(path) })),
      },
    });
    const commit = await this.#json(`${base}/commits`, {
      method: 'POST',
      needs,
      body: { message, tree: tree.sha, parents: [now.commit] },
    });
    try {
      await this.#json(`${base}/refs/heads/${segments(branch)}`, {
        method: 'PATCH',
        needs,
        // Never overwrite commits that arrived since the check above.
        body: { sha: commit.sha, force: false },
      });
    } catch (error) {
      if (error instanceof GitHubError && error.status === 422 && /fast.?forward/i.test(error.message)) {
        throw new ConflictError(`${branch} changed at the same moment, so nothing was committed. Please try again.`);
      }
      throw error;
    }
    return { commit: commit.sha, blobs };
  }

  // --- Builds ---------------------------------------------------------------------

  /** Workflow runs, newest first. */
  async runs(repo: string, filter: { readonly sha: string } | { readonly dispatchedOn: string }): Promise<Run[]> {
    const query =
      'sha' in filter
        ? `head_sha=${filter.sha}`
        : `event=workflow_dispatch&branch=${encodeURIComponent(filter.dispatchedOn)}`;
    const page = await this.#json(`/repos/${segments(repo)}/actions/runs?per_page=50&${query}`, { needs: 'Actions: read' });
    return page.workflow_runs.map((run: any) => ({
      id: run.id,
      status: run.status,
      conclusion: run.conclusion,
      url: run.html_url,
      sha: run.head_sha,
      updatedAt: run.updated_at,
      workflow: String(run.path).replace(/@.*$/, ''),
    }));
  }

  async startWorkflow(repo: string, workflow: string, branch: string): Promise<void> {
    const file = workflow.slice(workflow.lastIndexOf('/') + 1);
    await this.#json(`/repos/${segments(repo)}/actions/workflows/${encodeURIComponent(file)}/dispatches`, {
      method: 'POST',
      needs: 'Actions: read and write',
      body: { ref: branch },
    });
  }

  async artifacts(repo: string, run: number): Promise<Artifact[]> {
    const items = await this.#pages(
      `/repos/${segments(repo)}/actions/runs/${run}/artifacts`,
      (page) => page.artifacts,
      'Actions: read',
    );
    return items.map(({ id, name, expired }) => ({ id, name, expired }));
  }

  /** Redirects to a storage server, which is why no header besides the token is sent. */
  async artifactZip(repo: string, artifact: number): Promise<Uint8Array> {
    const path = `/repos/${segments(repo)}/actions/artifacts/${artifact}/zip`;
    const response = await this.#send(path, { needs: 'Actions: read' }, {});
    return new Uint8Array(await response.arrayBuffer());
  }
}

const toRepository = (repo: any): Repository => ({
  name: repo.full_name,
  defaultBranch: repo.default_branch,
  canPush: repo.permissions?.push === true && !repo.archived,
});

async function describeFailure(response: Response, needs: string): Promise<GitHubError> {
  const { status, headers } = response;
  let detail = '';
  try {
    detail = String((await response.json()).message ?? '');
  } catch {
    // Not every failure comes with an explanation.
  }
  const fail = (message: string): GitHubError => new GitHubError(message, status);
  if (status === 401) return fail('GitHub does not accept this token. It may have expired or been revoked.');
  if (status === 429 || (status === 403 && (headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail)))) {
    return fail('GitHub is limiting requests at the moment. Try again in a few minutes.');
  }
  if (status === 403 && /not accessible|must have/i.test(detail)) {
    return fail(`The token is not allowed to do this. It needs the permission “${needs}” for this repository.`);
  }
  if (status === 404) {
    return fail(`GitHub did not find this, or the token has no access to it. It needs the permission “${needs}” for this repository.`);
  }
  return fail(`GitHub refused the request${detail ? `: ${detail}` : ` (status ${status})`}`);
}
