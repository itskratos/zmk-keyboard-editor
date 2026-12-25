/** An in-memory GitHub with one repository, behaving like the real API where it matters here. */
import { createHash } from 'node:crypto';

interface Commit { tree: Map<string, string>; parents: string[]; message: string }
interface FakeRun { id: number; status: string; conclusion: string | null; sha: string; event: string; path: string; branch: string; updatedAt: string }

const TOKEN = 'test-token';
const hash = (data: string | Uint8Array): string => createHash('sha1').update(data).digest('hex');

export class FakeGitHub {
  readonly token = TOKEN;
  readonly repo = 'someone/zmk-config';
  readonly blobs = new Map<string, Uint8Array>();
  readonly trees = new Map<string, Map<string, string>>();
  readonly commits = new Map<string, Commit>();
  readonly branches = new Map<string, string>();
  readonly artifacts = new Map<number, { id: number; name: string; expired: boolean; zip: Uint8Array }[]>();
  runs: FakeRun[] = [];
  requests: string[] = [];
  /** Permissions missing from the token. */
  denied = new Set<'write' | 'actions' | 'actions-write'>();
  /** Called before each request; may change state or throw to simulate a lost connection. */
  before: (route: string) => void = () => {};
  /** Called after a request took effect, before the answer arrives. */
  after: (route: string) => void = () => {};
  buildOnPush = true;

  constructor(files: Record<string, string>) {
    this.branches.set('main', this.addCommit(new Map(), files, [], 'Initial commit'));
    this.branches.set('feature/x', this.branches.get('main')!);
  }

  addBlob(bytes: Uint8Array): string {
    const sha = hash(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]));
    this.blobs.set(sha, bytes);
    return sha;
  }
  addCommit(base: Map<string, string>, files: Record<string, string>, parents: string[], message: string): string {
    const tree = new Map(base);
    for (const [path, text] of Object.entries(files)) tree.set(path, this.addBlob(new TextEncoder().encode(text)));
    const sha = hash(JSON.stringify([[...tree], parents, message]));
    this.commits.set(sha, { tree, parents, message });
    return sha;
  }
  /** Someone else pushes to a branch. */
  push(branch: string, files: Record<string, string>): string {
    const head = this.branches.get(branch)!;
    const sha = this.addCommit(this.commits.get(head)!.tree, files, [head], 'Changed elsewhere');
    this.branches.set(branch, sha);
    return sha;
  }
  read(branch: string, path: string): string {
    const sha = this.commits.get(this.branches.get(branch)!)!.tree.get(path)!;
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(this.blobs.get(sha));
  }
  log(branch: string): string[] {
    const messages: string[] = [];
    for (let sha: string | undefined = this.branches.get(branch); sha; sha = this.commits.get(sha)!.parents[0]) {
      messages.push(this.commits.get(sha)!.message);
    }
    return messages;
  }
  addRun(sha: string, branch: string, event: string): FakeRun {
    const run = { id: 100 + this.runs.length, status: 'queued', conclusion: null, sha, event, branch, path: '.github/workflows/build.yml', updatedAt: '2026-12-25T12:00:00Z' };
    this.runs.unshift(run);
    return run;
  }
  finish(run: FakeRun, conclusion: string, zip?: Uint8Array, name = 'firmware'): void {
    Object.assign(run, { status: 'completed', conclusion });
    if (zip) this.artifacts.set(run.id, [...(this.artifacts.get(run.id) ?? []), { id: run.id * 10 + (this.artifacts.get(run.id)?.length ?? 0), name, expired: false, zip }]);
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const route = `${request.method} ${decodeURIComponent(url.pathname)}`;
    this.requests.push(route);
    this.before(route);
    const body = request.method === 'GET' ? null : await request.json();
    const response = this.#answer(route, url.searchParams, body, request.headers.get('authorization'));
    this.after(route);
    return response;
  };

  #answer(route: string, query: URLSearchParams, body: any, authorization: string | null): Response {
    const json = (value: unknown, status = 200): Response => Response.json(value, { status });
    const missing = json({ message: 'Not Found' }, 404);
    const forbidden = json({ message: 'Resource not accessible by personal access token' }, 403);
    if (authorization !== `Bearer ${TOKEN}`) return json({ message: 'Bad credentials' }, 401);
    const repository = { full_name: this.repo, default_branch: 'main', archived: false, permissions: { push: true } };
    if (route === 'GET /user/repos') {
      return json([repository, { ...repository, full_name: 'someone/read-only', permissions: { push: false } }]);
    }
    const prefix = `/repos/${this.repo}`;
    const [method, path = ''] = route.split(' ', 1).concat(route.slice(route.indexOf(' ') + 1));
    if (!path.startsWith(prefix)) return missing;
    const rest = path.slice(prefix.length);
    const at = `${method} ${rest}`;
    if (method !== 'GET' && rest.startsWith('/git/') && this.denied.has('write')) return forbidden;
    if (rest.startsWith('/actions/') && this.denied.has('actions')) return forbidden;
    if (method !== 'GET' && rest.startsWith('/actions/') && this.denied.has('actions-write')) return forbidden;

    let match: RegExpExecArray | null;
    if (at === 'GET ') return json(repository);
    if (at === 'GET /branches') return json([...this.branches.keys()].map((name) => ({ name })));
    if ((match = /^GET \/git\/ref\/heads\/(.+)$/.exec(at))) {
      const sha = this.branches.get(match[1]!);
      return sha ? json({ object: { sha } }) : missing;
    }
    if ((match = /^GET \/git\/commits\/(\w+)$/.exec(at))) {
      const commit = this.commits.get(match[1]!);
      if (!commit) return missing;
      this.trees.set(match[1]!, commit.tree);
      return json({ tree: { sha: match[1] } });
    }
    if ((match = /^GET \/git\/trees\/(\w+)$/.exec(at))) {
      const tree = this.trees.get(match[1]!);
      return tree ? json({ truncated: false, tree: [{ path: 'config', type: 'tree', sha: 'x', mode: '040000' }, ...[...tree].map(([p, sha]) => ({ path: p, sha, type: 'blob', mode: '100644' }))] }) : missing;
    }
    if ((match = /^GET \/git\/blobs\/(\w+)$/.exec(at))) {
      const blob = this.blobs.get(match[1]!);
      // GitHub breaks base64 into lines.
      return blob ? json({ content: Buffer.from(blob).toString('base64').replace(/.{60}/g, '$&\n') }) : missing;
    }
    if (at === 'POST /git/blobs') return json({ sha: this.addBlob(new Uint8Array(Buffer.from(body.content, 'base64'))) }, 201);
    if (at === 'POST /git/trees') {
      const tree = new Map(this.trees.get(body.base_tree));
      for (const entry of body.tree) tree.set(entry.path, entry.sha);
      const sha = hash(JSON.stringify([...tree]));
      this.trees.set(sha, tree);
      return json({ sha }, 201);
    }
    if (at === 'POST /git/commits') {
      const sha = hash(JSON.stringify(body));
      this.commits.set(sha, { tree: this.trees.get(body.tree)!, parents: body.parents, message: body.message });
      return json({ sha }, 201);
    }
    if ((match = /^PATCH \/git\/refs\/heads\/(.+)$/.exec(at))) {
      const head = this.branches.get(match[1]!);
      if (!this.commits.get(body.sha)!.parents.includes(head!)) return json({ message: 'Update is not a fast forward' }, 422);
      this.branches.set(match[1]!, body.sha);
      if (this.buildOnPush) this.addRun(body.sha, match[1]!, 'push');
      return json({});
    }
    if (at === 'GET /actions/runs') {
      const matches = this.runs.filter(
        (run) =>
          (!query.has('head_sha') || run.sha === query.get('head_sha')) &&
          (!query.has('event') || run.event === query.get('event')) &&
          (!query.has('branch') || run.branch === query.get('branch')),
      );
      return json({ workflow_runs: matches.map((run) => ({ ...run, head_sha: run.sha, updated_at: run.updatedAt, html_url: `https://github.com/${this.repo}/actions/runs/${run.id}` })) });
    }
    if ((match = /^GET \/actions\/runs\/(\d+)\/artifacts$/.exec(at))) {
      return json({ artifacts: (this.artifacts.get(Number(match[1])) ?? []).map(({ id, name, expired }) => ({ id, name, expired })) });
    }
    if ((match = /^GET \/actions\/artifacts\/(\d+)\/zip$/.exec(at))) {
      const found = [...this.artifacts.values()].flat().find(({ id }) => id === Number(match![1]));
      return found ? new Response(new Uint8Array(found.zip)) : missing;
    }
    if (at === 'POST /actions/workflows/build.yml/dispatches') {
      this.addRun(this.branches.get(body.ref)!, body.ref, 'workflow_dispatch');
      return new Response(null, { status: 204 });
    }
    return missing;
  }
}
