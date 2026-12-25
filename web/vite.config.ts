import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';

/**
 * A Content Security Policy for the built page (GitHub Pages can't send headers, so it goes in a meta tag):
 * scripts only from this site, the hashed inline look script and Google's file picker; network only to Supabase and Google.
 */
function csp(): Plugin {
  return {
    name: 'inklein-csp', apply: 'build',
    transformIndexHtml: { order: 'post', handler(html) {
      const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
        .map(m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
      const policy = [
        "default-src 'self'", `script-src 'self' https://apis.google.com ${inline.join(' ')}`, "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://*.googleusercontent.com https://*.gstatic.com https://*.google.com", "font-src 'self'",
        "connect-src 'self' https://*.googleapis.com https://*.supabase.co wss://*.supabase.co ipc: http://ipc.localhost", "manifest-src 'self'", "worker-src 'self'",
        "frame-src https://drive.google.com https://docs.google.com https://content.googleapis.com https://accounts.google.com https://www.youtube-nocookie.com",
        "object-src 'none'", "base-uri 'self'", "form-action 'self'",
      ].join('; ');
      return html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`);
    } },
  };
}

/** The demo is a copy of the app with sample data, so search engines are told to skip it and list only the real home page. */
function hideDemoFromSearch(): Plugin {
  return {
    name: 'inklein-demo-noindex',
    transformIndexHtml: html => process.env.VITE_MOCK !== '1' ? html
      : html.replace(/<link rel="canonical"[^>]*>/, '<meta name="robots" content="noindex">'),
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',   // inklein.app serves the site from its root
  plugins: [preact(), csp(), hideDemoFromSearch()],
  resolve: { alias: { '@core': fileURLToPath(new URL('../supabase/functions/_shared/core', import.meta.url)) } },
  server: { fs: { allow: ['..'] } },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2022', sourcemap: true },
  envDir: fileURLToPath(new URL('..', import.meta.url)),
});
