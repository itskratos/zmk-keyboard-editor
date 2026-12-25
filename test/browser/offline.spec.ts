import { expect, test } from '@playwright/test';
import { generated, KEYMAP, paste } from './helpers';

test.use({ serviceWorkers: 'allow' });

test('works without a connection after the first visit', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });
  await context.setOffline(true);
  await paste(page);
  expect(await generated(page)).toBe(KEYMAP);
  await page.goto('/help.html');
  await expect(page.getByRole('heading', { name: 'Guide' })).toBeVisible();
});
