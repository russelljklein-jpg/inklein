import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/inklein/',
  plugins: [preact()],
  resolve: { alias: { '@core': fileURLToPath(new URL('../supabase/functions/_shared/core', import.meta.url)) } },
  server: { fs: { allow: ['..'] } },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', sourcemap: true },
  envDir: fileURLToPath(new URL('..', import.meta.url)),
});
