import { defineConfig } from '@playwright/test';

const port = 4180;

/** Tests of the built app in a real browser. Run `npm run build` first. */
export default defineConfig({
  testDir: 'test/browser',
  outputDir: 'node_modules/.cache/playwright',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 20_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    // Locally, the installed Chrome saves downloading a browser.
    ...(!process.env.CI && { channel: 'chrome' }),
    // It would hide requests from the tests; the offline test turns it on.
    serviceWorkers: 'block',
    actionTimeout: 5000,
    viewport: { width: 1280, height: 900 },
  },
  webServer: { command: `npx vite preview --port ${port} --strictPort`, port, reuseExistingServer: false },
});
