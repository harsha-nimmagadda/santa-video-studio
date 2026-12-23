import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Serve MediaPipe's wasm from our own origin instead of a third-party CDN.
const src = resolve(import.meta.dirname, 'node_modules/@mediapipe/tasks-vision/wasm');
const dest = resolve(import.meta.dirname, 'public/mediapipe/wasm');
if (!existsSync(dest)) {
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true, filter: (f) => !f.includes('mask_tracker') });
}

// Only our own files and the MediaPipe models may be fetched. This also blocks the
// usage metrics tasks-vision would otherwise POST to odml.pa.googleapis.com.
const connectPolicy = (dev: boolean): Plugin => ({
  name: 'connect-policy',
  transformIndexHtml: () => [{
    tag: 'meta',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: `connect-src 'self' blob: data: https://storage.googleapis.com${dev ? ' ws:' : ''}`,
    },
    injectTo: 'head-prepend',
  }],
});

export default defineConfig(({ command }) => ({
  base: './', // relative, so it works under any GitHub Pages sub-path
  plugins: [react(), connectPolicy(command === 'serve')],
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
}));
