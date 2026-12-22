import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// agent-bridge GUI build:
//   dev  -> vite dev server on 5173, proxying /api, /plugins and /plugin-sdk to `bridge serve` (127.0.0.1:4173)
//   build-> static assets in web/dist, served by `bridge serve` at base '/'
export default defineConfig({
  base: '/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': { target: 'http://127.0.0.1:4173', changeOrigin: false },
      '/plugins': { target: 'http://127.0.0.1:4173', changeOrigin: false },
      '/plugin-sdk': { target: 'http://127.0.0.1:4173', changeOrigin: false },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    globals: false,
    restoreMocks: true,
    // Vitest 2.1 on this Windows host hits an EPERM race writing shared module-runner
    // temp files when test files run in parallel; serial files are stable & fast here.
    fileParallelism: false,
  },
});
