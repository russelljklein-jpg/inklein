/**
 * What the loading screen needs to draw this student's page before anything has downloaded (src/boot/skeleton.js):
 * their tabs, their look, how many classes they have, and how tall each page's header came out. Kept on this device only, and only while signed in.
 */
const KEY = 'inklein.frame';
const VARS = ['--accent', '--accent-text', '--radius', '--density', '--font-display'];

interface Frame { tabs?: [string, string][]; hero?: Record<string, [width: number, height: number]> }
const read = (): Frame => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } };

export function saveFrame(tabs: [string, string][], classes: number) {
  const root = document.documentElement;
  const vars = Object.fromEntries(VARS.map(k => [k, root.style.getPropertyValue(k)]).filter(([, v]) => v));
  try { localStorage.setItem(KEY, JSON.stringify({ hero: read().hero, tabs, classes, vars, size: root.dataset.size, mode: root.dataset.mode })); } catch { /* the logo screen shows instead */ }
}
/** How tall this page's header is at this window width, so the outline's header is the same height. */
export function saveHero(page: string) {
  const h = document.querySelector<HTMLElement>('#app .hero')?.offsetHeight, f = read();
  if (h && f.tabs) try { localStorage.setItem(KEY, JSON.stringify({ ...f, hero: { ...f.hero, [page]: [innerWidth, h] } })); } catch { /* fine */ }
}
export function clearFrame() { try { localStorage.removeItem(KEY); } catch { /* fine */ } }
