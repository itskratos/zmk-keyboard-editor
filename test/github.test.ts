import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { encodeKeymap } from '../src/core';
import { createZip, readZip } from '../src/editor/zip';
import { ConflictError, GitHub } from '../src/github/api';
import { downloadFirmware, findBuildWorkflow, findRun, firmwareName, readWorkflow, stateOf } from '../src/github/builds';
import { type GitHubFile, keymapsIn, layoutCandidates, openKeymap, openStale } from '../src/github/open';
import { combineMessages, removeEntry } from '../src/github/queue';
import { clearToken, loadQueue, loadToken, saveQueue, saveToken } from '../src/github/storage';
import { FakeGitHub } from './fake-github';
import { layerSource } from './helpers';

const STANDARD = 'name: Build ZMK firmware\non: [push, pull_request, workflow_dispatch]\n\njobs:\n  build:\n    uses: zmkfirmware/zmk/.github/workflows/build-user-config.yml@v0.3\n';
const PATH = 'config/corne.keymap';
// A byte order mark, CRLF and an emoji must all survive.
const KEYMAP = `\uFEFF// 😀\r\n${layerSource('&kp A &kp B').replaceAll('\n', '\r\n')}`;

let github: FakeGitHub;
let client: GitHub;
const open = async (branch = 'main'): Promise<GitHubFile> => {
  const snapshot = await client.snapshot(github.repo, branch);
  const opened = await openKeymap(client, { repo: github.repo, branch }, snapshot, keymapsIn(snapshot)[0]!);
  if ('queue' in opened) throw new Error('stale');
  return opened;
};
const commit = (file: GitHubFile, text: string, message = 'Change') =>
  client.commit(file.repo, file.branch, message, [{ path: file.path, bytes: encodeKeymap(text), mode: file.mode, baseSha: file.sha }]);

const fakeStorage = (): Storage => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  } as Storage;
};
beforeEach(() => {
  github = new FakeGitHub({ [PATH]: KEYMAP, 'old/corne.keymap': 'x', 'README.md': 'hi', '.github/workflows/build.yml': STANDARD });
  client = new GitHub(github.token, { fetch: github.fetch });
  Object.assign(globalThis, { localStorage: fakeStorage(), sessionStorage: fakeStorage() });
});

describe('committing', () => {
  test('makes one commit that changes only the keymap', async () => {
    const file = await open('feature/x');
    expect(file.text).toBe(KEYMAP);
    const text = KEYMAP.replace('&kp B', '&kp C');
    const result = await commit(file, text, 'First\n\n- é');
    expect(github.read('feature/x', PATH)).toBe(text);
    expect(github.read('feature/x', 'README.md')).toBe('hi');
    expect(github.log('feature/x')).toEqual(['First\n\n- é', 'Initial commit']);
    expect(github.branches.get('feature/x')).toBe(result.commit);
    expect(github.log('main')).toEqual(['Initial commit']);
    // The next commit builds on this one.
    await commit({ ...file, sha: result.blobs.get(PATH)! }, KEYMAP, 'Second');
    expect(github.log('feature/x')).toHaveLength(3);
  });
  test('keeps changes to other files', async () => {
    const file = await open();
    github.push('main', { 'README.md': 'new' });
    await commit(file, 'text');
    expect(github.read('main', 'README.md')).toBe('new');
    expect(github.log('main')).toEqual(['Change', 'Changed elsewhere', 'Initial commit']);
  });
  test('refuses if the keymap changed on GitHub', async () => {
    const file = await open();
    const head = github.push('main', { [PATH]: 'theirs' });
    await expect(commit(file, 'mine')).rejects.toBeInstanceOf(ConflictError);
    expect(github.branches.get('main')).toBe(head);
  });
  test('refuses if someone pushes at the last moment, and can be retried', async () => {
    const file = await open();
    github.before = (route) => {
      if (!route.startsWith('PATCH')) return;
      github.before = () => {};
      github.push('main', { 'README.md': 'race' });
    };
    await expect(commit(file, 'mine')).rejects.toThrow('changed at the same moment');
    expect(github.read('main', PATH)).toBe(KEYMAP);
    await commit(file, 'mine');
    expect(github.read('main', PATH)).toBe('mine');
    expect(github.read('main', 'README.md')).toBe('race');
  });
  test('a retry after a lost answer does not commit twice', async () => {
    const file = await open();
    github.after = (route) => {
      if (!route.startsWith('PATCH')) return;
      github.after = () => {};
      throw new TypeError('Failed to fetch');
    };
    await expect(commit(file, 'mine')).rejects.toThrow('could not be reached');
    const result = await commit(file, 'mine');
    expect(result.commit).toBe(github.branches.get('main'));
    expect(github.log('main')).toEqual(['Change', 'Initial commit']);
  });
  test('explains missing permissions and bad tokens, and never shows the token', async () => {
    const file = await open();
    github.denied.add('write');
    await expect(commit(file, 'mine')).rejects.toThrow('Contents: read and write');
    expect(github.log('main')).toEqual(['Initial commit']);
    const wrong = new GitHub('secret-token', { fetch: github.fetch });
    const error = await wrong.repositories().catch((problem: Error) => problem);
    expect(String(error)).toContain('does not accept this token');
    expect(JSON.stringify(error) + String(error)).not.toContain('secret-token');
  });
  test('lists only repositories that can be changed', async () => {
    expect((await client.repositories()).map(({ name }) => name)).toEqual([github.repo]);
  });
});

test('commit messages', () => {
  const combine = (...messages: string[]) => combineMessages(messages.map((message) => ({ message })));
  expect(combine()).toBe('');
  expect(combine(' Move Escape ')).toBe('Move Escape');
  expect(combine('Move Escape', 'Add combo\nfor caps')).toBe('Update keymap\n\n- Move Escape\n- Add combo\n  for caps');
});

test('removing a queued entry never loses a change or its message', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, message: `Message ${id}`, text: id }));
  expect(removeEntry([a!, b!, c!], 'a')).toEqual([{ ...b!, message: 'Message a; Message b' }, c]);
  expect(removeEntry([a!, b!, c!], 'c')).toEqual([a, b]);
});

describe('the queue', () => {
  const entries = [{ id: '1', message: 'One', text: 'queued' }];
  test('is restored when the file is opened again', async () => {
    const file = await open();
    expect(saveQueue(file, { entries, baseSha: file.sha, baseText: file.text })).toBe(true);
    expect((await open()).entries).toEqual(entries);
    expect((await open('feature/x')).entries).toEqual([]);
    saveQueue(file, { entries: [], baseSha: file.sha, baseText: file.text });
    expect(loadQueue(file)).toBeNull();
  });
  test('based on an older version cannot overwrite the new one', async () => {
    const file = await open();
    saveQueue(file, { entries, baseSha: file.sha, baseText: file.text });
    github.push('main', { [PATH]: 'theirs' });
    const snapshot = await client.snapshot(github.repo, 'main');
    const opened = await openKeymap(client, file, snapshot, keymapsIn(snapshot)[0]!);
    if (!('queue' in opened)) throw new Error('not stale');
    expect(opened.current.text).toBe('theirs');
    const stale = openStale(opened);
    expect(stale.text).toBe(KEYMAP);
    await expect(commit(stale, 'queued')).rejects.toBeInstanceOf(ConflictError);
  });
  test('is dropped if it was committed after all', async () => {
    const file = await open();
    saveQueue(file, { entries, baseSha: file.sha, baseText: file.text });
    github.push('main', { [PATH]: 'queued' });
    expect((await open()).entries).toEqual([]);
    expect(loadQueue(file)).toBeNull();
  });
  test('damaged storage is ignored', async () => {
    const file = await open();
    saveQueue(file, { entries: [{ id: 1 }] as never, baseSha: file.sha, baseText: '' });
    expect(loadQueue(file)).toBeNull();
  });
});

test('the token is only remembered on request', () => {
  saveToken('t', false);
  expect([sessionStorage, localStorage].map((s) => s.getItem('zmk-keymap-editor:github-token'))).toEqual(['t', null]);
  saveToken('t', true);
  expect([sessionStorage, localStorage].map((s) => s.getItem('zmk-keymap-editor:github-token'))).toEqual([null, 't']);
  clearToken();
  expect(loadToken()).toBeNull();
});

test('finds layout files', () => {
  const files = ['a.json', 'config/info.json', 'config/corne.json', 'boards/shields/corne/corne.dtsi', 'boards/shields/corne/corne-layouts.dtsi', 'config/corne.keymap'].map((path) => ({ path, sha: '', mode: '' }));
  expect(layoutCandidates({ files, commit: '', tree: '', truncated: false }, 'config/Corne.keymap').map(({ path }) => path)).toEqual([
    'config/corne.json', 'config/info.json', 'boards/shields/corne/corne-layouts.dtsi', 'boards/shields/corne/corne.dtsi',
  ]);
});

describe('builds', () => {
  test.each([
    ['on: [push, workflow_dispatch]', 'yes', true],
    ['on: push', 'yes', false],
    ['on:\n  push:\n  workflow_dispatch:', 'yes', true],
    ['on:\n  push:\n    paths:\n      - "config/**"\n  workflow_dispatch:', 'filtered', true],
    ['on:\n  push:\n  pull_request:\n    branches: [main]', 'yes', false],
    ['on:\n  # push:\n  workflow_dispatch:', 'no', true],
    ['"on":\r\n  push:\r\n    branches: [main]\r\njobs:\r\n  workflow_dispatch:', 'filtered', false],
  ])('reads triggers of %j', (text, onPush, canStart) => {
    expect(readWorkflow('w.yml', `name: push\n${text}\njobs:\n  push:\n`)).toMatchObject({ onPush, canStart });
  });

  test('a commit starts a build that can be followed and downloaded', async () => {
    const file = await open();
    expect(file.workflow).toEqual({ path: '.github/workflows/build.yml', onPush: 'yes', canStart: true });
    const { commit: sha } = await commit(file, 'mine');
    const find = async () => findRun(await client.runs(file.repo, { sha }), file.workflow, new Set())!;
    expect(stateOf(await find())).toBe('waiting');
    const firmware = { path: 'corne_left.uf2', bytes: new Uint8Array(3000).map((_, i) => i * 7) };
    github.finish(github.runs[0]!, 'success', createZip([{ path: 'other', bytes: new Uint8Array(1) }]), 'log');
    github.finish(github.runs[0]!, 'success', createZip([firmware]));
    github.push('main', { 'README.md': 'newer commit' });
    const run = await find();
    expect(stateOf(run)).toBe('passed');
    const { name, zip } = await downloadFirmware(client, file.repo, run);
    expect(name).toMatch(/^2026-12-2[456]-firmware-[0-9a-f]{7}$/);
    expect(name.endsWith(sha.slice(0, 7))).toBe(true);
    const directory = mkdtempSync(join(tmpdir(), 'firmware-'));
    writeFileSync(join(directory, 'f.zip'), zip);
    execFileSync('unzip', ['-q', 'f.zip'], { cwd: directory });
    expect(readdirSync(directory).toSorted()).toEqual([name, 'f.zip'].toSorted());
    expect(readdirSync(join(directory, name))).toEqual(['corne_left.uf2']);
    expect(new Uint8Array(readFileSync(join(directory, name, 'corne_left.uf2')))).toEqual(firmware.bytes);
  });
  test('rebuilding is a new run without a commit', async () => {
    const file = await open();
    const before = new Set((await client.runs(file.repo, { dispatchedOn: 'main' })).map(({ id }) => id));
    await client.startWorkflow(file.repo, file.workflow!.path, 'main');
    const run = findRun(await client.runs(file.repo, { dispatchedOn: 'main' }), file.workflow, before);
    expect(run?.sha).toBe(github.branches.get('main'));
    expect(github.log('main')).toHaveLength(1);
    github.denied.add('actions-write');
    await expect(client.startWorkflow(file.repo, file.workflow!.path, 'main')).rejects.toThrow('Actions: read and write');
  });
  test('missing and expired files are explained', async () => {
    const run = { id: 1, status: 'completed', conclusion: 'success', url: '', sha: 'a'.repeat(40), updatedAt: '2026-12-25T12:00:00Z', workflow: '' };
    await expect(downloadFirmware(client, github.repo, run)).rejects.toThrow('no files');
    github.artifacts.set(1, [{ id: 1, name: 'firmware', expired: true, zip: new Uint8Array() }]);
    await expect(downloadFirmware(client, github.repo, run)).rejects.toThrow('because of their age');
  });
  test('no build workflow', async () => {
    const empty = new FakeGitHub({ [PATH]: '', '.github/workflows/draw.yml': 'on: push' });
    const other = new GitHub(empty.token, { fetch: empty.fetch });
    expect(await findBuildWorkflow(other, empty.repo, await other.snapshot(empty.repo, 'main'))).toBeNull();
  });
  test('the date is the local day', () => {
    const local = new Date(2026, 0, 5, 23, 59).toISOString();
    expect(firmwareName({ updatedAt: local, sha: 'abcdef0123' })).toBe('2026-01-05-firmware-abcdef0');
  });
});

describe('reading zip files', () => {
  test('made by other tools, compressed and streamed', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'zip-'));
    mkdirSync(join(directory, 'sub'));
    writeFileSync(join(directory, 'sub/a.txt'), 'hello '.repeat(500));
    writeFileSync(join(directory, 'empty'), '');
    const zip = new Uint8Array(execFileSync('sh', ['-c', 'zip -q -r - sub empty | cat'], { cwd: directory }));
    const entries = await readZip(zip);
    expect(entries.map(({ path, bytes }) => [path, new TextDecoder().decode(bytes)])).toEqual([['sub/a.txt', 'hello '.repeat(500)], ['empty', '']]);
  });
  test('damaged or dangerous files are refused', async () => {
    const zip = createZip([{ path: 'a', bytes: new Uint8Array([1, 2, 3]) }]);
    const broken = zip.slice();
    broken[32]! ^= 1;
    for (const bad of [broken, zip.slice(0, -5), new Uint8Array(), createZip([{ path: '../a', bytes: new Uint8Array() }]), createZip([{ path: '/a', bytes: new Uint8Array() }])]) {
      await expect(readZip(bad)).rejects.toThrow('damaged');
    }
  });
});
