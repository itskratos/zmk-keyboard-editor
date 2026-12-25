import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative by default, so one build works from any GitHub Pages subpath.
  // Set BASE_PATH (e.g. "/my-repo/") to force an absolute base.
  base: process.env.BASE_PATH ?? './',
  plugins: [react()],
  test: { environment: 'node', include: ['test/**/*.test.ts'], testTimeout: 120_000 },
});
