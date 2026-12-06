/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig, Plugin } from 'vite';

// Strict Content-Security-Policy, added only at build time because the dev
// server needs an inline script for hot reload. The web build (`--mode web`)
// also allows secure WebSockets, which WebRTC signalling uses. media-src
// blob: lets voice notes play from memory.
const csp = (web: boolean) =>
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; " +
  `connect-src 'self'${web ? ' wss: https://api.github.com' : ''}`;

const cspPlugin = (web: boolean): Plugin => ({
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp(web) }, injectTo: 'head-prepend' },
  ],
});

export default defineConfig(({ mode }) => ({
  root: 'src/renderer',
  base: './', // relative asset paths so loadFile() works in the packaged app
  plugins: [react(), cspPlugin(mode === 'web')],
  server: { port: 5173, strictPort: true },
  build: {
    outDir: mode === 'web' ? '../../dist/web' : '../../dist/renderer',
    emptyOutDir: true,
    // The web build also has to work on older phone browsers, so newer
    // syntax is converted down (APIs are covered by polyfills.ts).
    target: mode === 'web' ? ['chrome87', 'edge88', 'firefox78', 'safari14'] : 'baseline-widely-available',
  },
  test: {
    root: '.',
    globals: true,
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
}));
