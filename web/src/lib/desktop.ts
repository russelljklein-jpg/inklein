/**
 * Inklein's desktop app (desktop/): the live site in its own window, so it always matches the web version.
 * Google won't sign anyone in inside an app's own window, so sign-in and connecting Google happen in the student's
 * real browser, which hands back to the app with an inklein:// link. Links that leave Inklein open in the browser.
 */
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function openExternal(url: string) {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}

/** inklein:// links that opened or reached the app, kept so a handler added later still sees one from launch. */
const seen: URL[] = [];
const handlers: ((u: URL) => void)[] = [];
export function onAppLink(h: (u: URL) => void) { handlers.push(h); seen.forEach(u => h(u)); }

if (isDesktop) {
  (async () => {
    const dl = await import('@tauri-apps/plugin-deep-link');
    const fire = (urls: string[] | null | undefined) => {
      for (const s of urls ?? []) { try { const u = new URL(s); seen.push(u); handlers.forEach(h => h(u)); } catch { /* not a link */ } }
    };
    fire(await dl.getCurrent().catch(() => null));
    await dl.onOpenUrl(fire);
  })();
  // Anything outside Inklein (Classroom, a doc, a site) opens in the browser, not in the app's window.
  document.addEventListener('click', e => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    const u = new URL(a.href, location.href);
    if (!/^(https?|mailto):$/.test(u.protocol) || (u.origin === location.origin && a.target !== '_blank')) return;
    e.preventDefault();
    openExternal(u.href);
  }, true);
  window.open = ((url?: string | URL) => { if (url) openExternal(String(url)); return null; }) as typeof window.open;
}

/**
 * A desktop sign-in is bound to a secret that never leaves the app: the server gets its SHA-256 and hands the
 * sign-in only to whoever shows the secret, so another app catching the inklein:// link gets nothing.
 */
const VERIFIER = 'ik.desk.verifier';
export async function newBinding(): Promise<string> {
  const v = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/[+/=]/g, c => (c === '+' ? '-' : c === '/' ? '_' : ''));
  localStorage.setItem(VERIFIER, v);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  return [...h].map(x => x.toString(16).padStart(2, '0')).join('');
}
export const takeVerifier = () => { const v = localStorage.getItem(VERIFIER); localStorage.removeItem(VERIFIER); return v; };

/** Where to come back to after connecting Google in the browser. */
const RETURN = 'ik.desk.return';
export const rememberReturn = (to: string) => localStorage.setItem(RETURN, to);
export const takeReturn = () => { const v = localStorage.getItem(RETURN); localStorage.removeItem(RETURN); return v; };
