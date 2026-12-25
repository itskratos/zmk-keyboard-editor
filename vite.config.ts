import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Limit what the built page may load and contact. It can hold a GitHub token, so
 * nothing but GitHub's API and its storage for build results is allowed.
 */
const contentSecurityPolicy = (): Plugin => ({
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => {
    const api = new URL(process.env.VITE_GITHUB_API ?? 'https://api.github.com').origin;
    const content = [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      `connect-src 'self' data: ${api} https://*.blob.core.windows.net`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ');
    return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content }, injectTo: 'head-prepend' }];
  },
});

/** Write `sw.js`, which stores exactly the files of this build for use without a connection. */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const template = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf8');
    const licenses = readFileSync(new URL('./public/THIRD_PARTY_LICENSES.txt', import.meta.url));
    const names = Object.keys(bundle).filter((name) => !name.endsWith('.map')).toSorted();
    const hash = createHash('sha256').update(template).update(licenses);
    for (const name of names) {
      const file = bundle[name]!;
      hash.update(name).update(file.type === 'chunk' ? file.code : file.source);
    }
    // `./` is how the main page is usually asked for.
    const files = ['./', ...names, 'THIRD_PARTY_LICENSES.txt'];
    this.emitFile({
      type: 'asset',
      fileName: 'sw.js',
      source: template.replace('__VERSION__', hash.digest('hex').slice(0, 16)).replace('__FILES__', JSON.stringify(files)),
    });
  },
});

export default defineConfig({
  // Relative by default, so one build works from any GitHub Pages subpath.
  // Set BASE_PATH (e.g. "/my-repo/") to force an absolute base.
  base: process.env.BASE_PATH ?? './',
  // Older targets turn `light-dark()` into rules that ignore the theme chosen in the settings.
  build: { cssTarget: ['chrome123', 'firefox120', 'safari17.5'], rolldownOptions: { input: ['index.html', 'help.html'] } },
  plugins: [react(), contentSecurityPolicy(), offline()],
  test: { environment: 'node', include: ['test/*.test.ts'], testTimeout: 120_000 },
});
