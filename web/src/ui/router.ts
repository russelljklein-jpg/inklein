import { signal } from '@preact/signals';

export interface Route { path: string; parts: string[]; query: URLSearchParams }

function parse(): Route {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, q = ''] = h.split('?');
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(q) };
}

export const route = signal<Route>(parse());
addEventListener('hashchange', () => { route.value = parse(); });

export function go(path: string) { if (location.hash !== '#' + path) location.hash = path; }
export const href = (path: string) => '#' + path;

/** Change the query without adding history. */
export function setQuery(q: Record<string, string | null>) {
  const r = route.value, p = new URLSearchParams(r.query);
  for (const [k, v] of Object.entries(q)) v == null ? p.delete(k) : p.set(k, v);
  const s = p.toString();
  history.replaceState(null, '', '#' + r.path + (s ? '?' + s : ''));
  route.value = parse();
}
