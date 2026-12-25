import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createZip, readZip } from '../../src/editor/zip';
import { FakeGitHub } from '../fake-github';
import { key, KEYMAP } from './helpers';

const WORKFLOW = 'on: [push, workflow_dispatch]\njobs:\n  build:\n    uses: zmkfirmware/zmk/.github/workflows/build-user-config.yml@v0.3\n';

test('queues two changes, commits them together and downloads the firmware', async ({ page }) => {
  const github = new FakeGitHub({ 'config/my.keymap': KEYMAP, '.github/workflows/build.yml': WORKFLOW });
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const body = request.postData();
    const response = await github.fetch(request.url(), { method: request.method(), headers: request.headers(), ...(body !== null && { body }) });
    await route.fulfill({
      status: response.status,
      headers: { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' },
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^Open from GitHub/ }).click();
  await page.getByLabel(/token/i).first().fill(github.token);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByLabel('Repository')).toHaveValue(github.repo);
  await page.getByLabel('Branch').selectOption('feature/x');
  await page.getByRole('button', { name: /^Open/ }).last().click();

  const change = async (position: number, search: string, message: string): Promise<void> => {
    await key(page, position).click();
    await page.getByLabel('Search keys').fill(search);
    await page.getByLabel('Search keys').press('Enter');
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.getByRole('button', { name: 'Queue change…' }).click();
    await page.getByLabel('What did you change?').fill(message);
    await page.getByRole('button', { name: 'Add to queue' }).click();
  };
  await change(0, 'z', 'First');
  await change(1, 'y', 'Second');
  expect(github.log('feature/x')).toHaveLength(1);

  await page.getByRole('button', { name: /^Commit…/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm commit' });
  await expect(dialog.getByLabel('Commit message')).toHaveValue('Update keymap\n\n- First\n- Second');
  await dialog.getByRole('button', { name: 'Commit' }).click();
  await expect(page.getByText(/^Committed to/)).toBeVisible();
  expect(github.log('feature/x')[0]).toBe('Update keymap\n\n- First\n- Second');
  expect(github.log('main')).toHaveLength(1);
  expect(github.read('feature/x', 'config/my.keymap')).toBe(KEYMAP.replace('&kp A', '&kp Z').replace('&kp B', '&kp Y'));

  const [run] = github.runs;
  const files = [{ path: 'left.uf2', bytes: new Uint8Array([1, 2, 3]) }];
  github.finish(run!, 'success', createZip(files));
  // The editor looks for news every five seconds.
  await expect(page.getByRole('button', { name: 'Download firmware' })).toBeVisible({ timeout: 12_000 });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download firmware' }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe(`2026-12-25-firmware-${run!.sha.slice(0, 7)}.zip`);
  const entries = await readZip(new Uint8Array(readFileSync(await saved.path())));
  expect(entries.map(({ path }) => path)).toEqual([`2026-12-25-firmware-${run!.sha.slice(0, 7)}/left.uf2`]);

  await page.getByRole('button', { name: 'Rebuild' }).click();
  await expect.poll(() => github.runs[0]!.event).toBe('workflow_dispatch');
});
