import { LIVE } from './config';
import { render } from 'preact';
import './styles/app.css';
import './lib/look';
import { App } from './app';
import { backend, loadedAt, pinNow, reload, setBackend, setOnErrorToast, toast, user } from './data/store';
import { haptic } from './lib/haptics';
import { offlineSince, readKept } from './data/offline';
import type { Backend } from './data/backend';
import { autoSync, listenLive } from './data/actions';

async function makeBackend(): Promise<Backend> {
  // The mock backend is only compiled into test builds (VITE_MOCK=1); production builds drop this branch.
  if (import.meta.env.VITE_MOCK === '1') {
    const q = new URLSearchParams(location.search);
    if ((q.get('fit') ?? '0') !== '0') document.documentElement.dataset.fit = q.get('fit')!;
    const n = q.get('now') ? Date.parse(q.get('now')!) : Date.now();
    if (q.get('now')) pinNow(n);
    const { mockBackend } = await import('./data/mock');
    return mockBackend({ now: n, empty: q.has('empty'), signedIn: !q.has('signedout') });
  }
  const url = (import.meta.env.VITE_SUPABASE_URL as string) || LIVE.supabaseUrl, key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || LIVE.supabaseKey;
  if (!url || !key) throw new Error('This build is missing its Supabase settings (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY).');
  const { supabaseBackend } = await import('./data/supabase');
  return supabaseBackend(url, key);
}

// The browser would put a reloaded page back where it was scrolled, but our content arrives a moment
// later, so the jump lands after the page has drawn (it looked like the app snapping down when a laptop
// woke up and the tab reloaded). Inklein decides where each page opens instead.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

setOnErrorToast(() => haptic('warn'));

async function boot() {
  const root = document.getElementById('app')!;
  try {
    setBackend(await makeBackend());
  } catch (e) {
    document.getElementById('splash')?.remove();
    root.innerHTML = `<div class="center"><p>${(e as Error).message}</p></div>`;
    return;
  }
  // ResizeObserver's loop notice is a harmless browser message, not an Inklein error.
  addEventListener('error', e => { if (!/ResizeObserver loop/.test(String(e.message))) backend.reportError(String(e.message), { src: e.filename, line: e.lineno }); });
  addEventListener('unhandledrejection', e => backend.reportError(String((e.reason as Error)?.message ?? e.reason)));
  // Session refreshes (common when a laptop wakes) report the same person again; only a real change re-renders.
  backend.onAuthChange(u => { const was = user.value?.id ?? null; if ((u?.id ?? null) === was) return; user.value = u; if (u) { reload(); listenLive(); } });
  // With no connection the sign-in check can't reach Google or the server; open the last sync kept here instead.
  let u = await backend.currentUser().catch(() => null);
  if (!u && !navigator.onLine) { const k = await readKept(); if (k) u = k.user; }
  user.value = u;
  // Opening or refreshing the app syncs right away (Classroom, Calendar, course documents, gradebooks), and from then
  // on the server's background changes arrive by themselves.
  if (u) { await reload(); if (!offlineSince.value) { autoSync('open'); listenLive(); } }
  addEventListener('online', () => { if (user.value) reload().then(() => { if (!offlineSince.value) { toast('Back online', { ms: 2200 }); listenLive(); autoSync('return'); } }); });
  addEventListener('offline', () => { if (user.value && !offlineSince.value) offlineSince.value = loadedAt || Date.now(); });
  // The app's own files, kept for opening offline. Not in development, where files change constantly.
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    const reg = () => navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {});
    if (document.readyState === 'complete') reg(); else addEventListener('load', reg);
  }
  // Coming back to the app (another tab, the laptop waking, the window in focus) syncs if it's been a little while,
  // and while it's open and in view it keeps itself fresh every couple of minutes.
  let last = Date.now();
  const back = () => { if (document.visibilityState === 'visible' && user.value && navigator.onLine && Date.now() - last > 45_000) { last = Date.now(); reload().then(() => autoSync('return')); } };
  document.addEventListener('visibilitychange', back);
  addEventListener('focus', back);
  setInterval(() => { if (document.visibilityState === 'visible' && user.value && navigator.onLine) { last = Date.now(); autoSync('tick'); } }, 2 * 60_000);
  render(<App />, root);
  document.getElementById('home-static')?.remove();   // the plain copy in index.html is only for readers without scripts
}
boot();
