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

export default defineConfig({
  // Relative by default, so one build works from any GitHub Pages subpath.
  // Set BASE_PATH (e.g. "/my-repo/") to force an absolute base.
  base: process.env.BASE_PATH ?? './',
  build: { rolldownOptions: { input: ['index.html', 'help.html'] } },
  plugins: [react(), contentSecurityPolicy()],
  test: { environment: 'node', include: ['test/**/*.test.ts'], testTimeout: 120_000 },
});
