import { expect, type Page, test } from '@playwright/test';
import { generated, key, KEYMAP, paste } from './helpers';

const setKey = async (page: Page, position: number, search: string): Promise<void> => {
  await key(page, position).click();
  await page.getByLabel('Search keys').fill(search);
  await page.getByLabel('Search keys').press('Enter');
  await page.getByRole('button', { name: 'Apply' }).click();
};

test('edits a key, undoes and redoes it, and changes nothing else', async ({ page }) => {
  await paste(page);
  await setKey(page, 1, 'escape');
  await expect(key(page, 1)).toHaveAccessibleName('Key 1: &kp ESC');
  const edited = KEYMAP.replace('&kp B  &mt', '&kp ESC &mt');
  expect(await generated(page)).toBe(edited);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await generated(page)).toBe(KEYMAP);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  expect(await generated(page)).toBe(edited);
});

test('moves and deletes layers together with their references', async ({ page }) => {
  await paste(page);
  await page.getByRole('button', { name: 'Move down' }).click();
  await page.getByRole('button', { name: /base/ }).click();
  await expect(key(page, 3)).toHaveAccessibleName('Key 3: &mo 0');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: /upper/ }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click();
  expect(await generated(page)).not.toContain('upper');
});

/** Stands in for the file picker, which tests cannot operate. */
const fakeFile = (page: Page) =>
  page.addInitScript((text) => {
    const disk = { text };
    const handle = {
      name: 'my.keymap',
      getFile: async () => new File([disk.text], 'my.keymap'),
      createWritable: async () => ({
        write: async (data: Uint8Array) => void (disk.text = new TextDecoder().decode(data)),
        close: async () => {},
      }),
    };
    Object.assign(window, { disk, showOpenFilePicker: async () => [handle] });
  }, KEYMAP);
const onDisk = (page: Page) => page.evaluate(() => (window as any).disk.text as string);

test('saves to the opened file, unless it was changed elsewhere', async ({ page }) => {
  await fakeFile(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^Open a file/ }).click();
  await setKey(page, 0, 'z');
  await page.getByRole('button', { name: 'Save…' }).click();
  await page.getByRole('button', { name: 'Save to file' }).click();
  await expect(page.getByText('Saved my.keymap.')).toBeVisible();
  expect(await onDisk(page)).toBe(KEYMAP.replace('&kp A', '&kp Z'));

  await page.evaluate(() => void ((window as any).disk.text += '// changed elsewhere\n'));
  await setKey(page, 0, 'y');
  await page.getByRole('button', { name: 'Save…' }).click();
  await page.getByRole('button', { name: 'Save to file' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect(await onDisk(page)).toContain('changed elsewhere');
});

test('downloads generated files without saving anything', async ({ page }) => {
  await paste(page);
  await setKey(page, 0, 'z');
  await page.getByRole('button', { name: 'Generate files' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all as zip' }).click();
  expect((await download).suggestedFilename()).toBe('keymap-files.zip');
  await page.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByText('(unsaved changes)')).toBeVisible();
});

test('quick assign takes pressed keys and the palette as one undo step', async ({ page }) => {
  await paste(page);
  await page.getByRole('button', { name: 'Quick assign…' }).click();
  await page.keyboard.press('q');
  await page.keyboard.press('Control+Shift+w');
  // Only the tap of a hold-tap changes. Tab and Escape are keys like any other here.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ShiftRight');
  await page.getByRole('combobox', { name: /^Palette/ }).selectOption('Dvorak');
  await page.getByRole('group', { name: 'Palette' }).getByRole('button', { name: 'SQT' }).click();
  await expect(page.getByText('That was the last key.')).toBeVisible();
  await page.getByRole('button', { name: 'Apply' }).click();
  const names = await page.locator('.key').evaluateAll((keys) => keys.map((k) => k.getAttribute('aria-label')));
  expect(names).toEqual([
    'Key 0: &kp Q', 'Key 1: &kp LC(LS(W))', 'Key 2: &mt LSHFT TAB', 'Key 3: &kp ESC', 'Key 4: &kp RSHFT', 'Key 5: &kp SQT',
  ]);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await generated(page)).toBe(KEYMAP);
});

test('quick assign can be left with the keyboard alone', async ({ page }) => {
  await paste(page);
  await page.getByRole('button', { name: 'Quick assign…' }).click();
  await page.keyboard.press('x');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Apply' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(key(page, 1)).toHaveAccessibleName('Key 1: &kp ESC');
});

test('replaces all keys of a kind as one undo step', async ({ page }) => {
  await paste(page);
  await page.getByRole('button', { name: /upper/ }).click();
  await page.getByRole('button', { name: 'Replace keys…' }).click();
  await page.getByRole('button', { name: 'Replace 3 keys' }).click();
  expect((await generated(page)).match(/&none/g)).toHaveLength(5);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await generated(page)).toBe(KEYMAP);
});

test('dragging selects keys, and clicking still works', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Try the demo/ }).click();
  await page.getByRole('button', { name: 'Combos' }).click();
  await page.getByRole('button', { name: /^Edit/ }).first().click();
  const dialog = page.getByRole('dialog');
  const pressed = () => dialog.locator('.key[aria-pressed="true"]').count();
  const before = await pressed();
  const from = (await dialog.locator('.key').nth(0).boundingBox())!;
  const to = (await dialog.locator('.key').nth(1).boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect.poll(pressed).toBe(before + 2);
  await dialog.locator('.key').nth(0).click();
  await expect.poll(pressed).toBe(before + 1);
});

test('settings change the look at once and survive a reload', async ({ page }) => {
  await paste(page, KEYMAP.replace('&kp A ', '&kp LC(LS(LA(LG(A)))) ').replace('&kp B', '&kp RET'));
  await expect(key(page, 0)).toContainText('Hyper A');
  await expect(key(page, 1)).toContainText('⏎');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Colors').selectOption('dark');
  await page.getByLabel('Names of modifier keys').selectOption('windows');
  await page.getByLabel(/symbols such as/).uncheck();
  await page.getByLabel(/Hyper/).uncheck();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(key(page, 0)).toContainText('Ctrl+Shift+Alt+Win+A');
  await expect(key(page, 1)).toContainText('Enter');
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  expect(await background()).toBe('rgb(23, 24, 27)');
  expect(await generated(page)).toContain('LC(LS(LA(LG(A))))');
  await page.goto('/help.html');
  await expect.poll(background).toBe('rgb(23, 24, 27)');
});

test('the guide opens in a new tab', async ({ page, context }) => {
  await paste(page);
  const opened = context.waitForEvent('page');
  await page.getByRole('link', { name: 'Help' }).click();
  await expect((await opened).getByRole('heading', { name: 'Guide' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
});

test('the source and issue page are linked, in a new tab', async ({ page }) => {
  const repository = 'https://github.com/itskratos/zmk-keyboard-editor';
  const issues = page.getByRole('link', { name: 'Report an issue' });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Source on GitHub' })).toHaveAttribute('href', repository);
  await expect(issues).toHaveAttribute('href', `${repository}/issues`);
  await paste(page);
  await expect(issues).toHaveAttribute('href', `${repository}/issues`);
  await expect(issues).toHaveAttribute('target', '_blank');
});
