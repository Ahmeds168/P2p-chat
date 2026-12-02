/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig, Plugin } from 'vite';

// Strict Content-Security-Policy for the packaged app. Added only at build
// time, because the dev server needs an inline script for hot reload.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'";

const cspPlugin = (): Plugin => ({
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
  ],
});

export default defineConfig({
  root: 'src/renderer',
  base: './', // relative asset paths so loadFile() works in the packaged app
  plugins: [react(), cspPlugin()],
  server: { port: 5173, strictPort: true },
  build: { outDir: '../../dist/renderer', emptyOutDir: true },
  test: {
    root: '.',
    globals: true,
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
