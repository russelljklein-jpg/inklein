/**
 * Offline: the last good load is kept on this device (IndexedDB), so with no connection Inklein still opens to
 * what it last synced, read-only, with a line saying when that was. Cleared on sign-out. The app's own files are
 * kept by the service worker (public/sw.js).
 */
import { signal } from '@preact/signals';
import type { AuthUser } from './backend';
import type { Snapshot } from './types';

export interface Kept { user: AuthUser; snap: Snapshot; at: number }
/** Set while showing a kept copy: when it was saved. */
export const offlineSince = signal<number | null>(null);

const DB = 'inklein', STORE = 'kept', KEY = 'last';
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => { const q = f(db.transaction(STORE, mode).objectStore(STORE)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}

let timer = 0;
/** Save after a load; coalesced so a burst of reloads writes once. */
export function keep(user: AuthUser, snap: Snapshot) {
  clearTimeout(timer);
  timer = window.setTimeout(() => { tx('readwrite', s => s.put({ user, snap, at: Date.now() } satisfies Kept, KEY)).catch(() => {}); }, 800);
}
export const readKept = (): Promise<Kept | null> => tx<Kept | undefined>('readonly', s => s.get(KEY)).then(k => k ?? null).catch(() => null);
/** Everything kept on this device, photos included. */
export const forget = () => tx('readwrite', s => s.clear()).catch(() => {});

/**
 * Full-size copies of the student's own photos. Kept here, not in localStorage: a different photo on every tab would
 * fill localStorage's few megabytes, which the sign-in also needs. A copy already in localStorage moves over once.
 */
const photoKey = (id: string) => 'photo:' + id, oldKey = (id: string) => 'inklein.photo.' + id;
export const keepPhoto = (id: string, data: string) => tx('readwrite', s => s.put(data, photoKey(id))).then(() => {}, () => { /* fetched again when needed */ });
export async function keptPhoto(id: string): Promise<string | null> {
  let old: string | null = null;
  try { old = localStorage.getItem(oldKey(id)); if (old) localStorage.removeItem(oldKey(id)); } catch { /* storage may be off */ }
  if (old) { void keepPhoto(id, old); return old; }
  return tx<string | undefined>('readonly', s => s.get(photoKey(id))).then(d => d ?? null, () => null);
}
export function dropPhoto(id: string) {
  try { localStorage.removeItem(oldKey(id)); } catch { /* fine */ }
  void tx('readwrite', s => s.delete(photoKey(id))).catch(() => {});
}

/** True when an error means "no connection" rather than "the server said no". */
export const isOffline = (e: unknown) => !navigator.onLine || /Failed to fetch|NetworkError|Load failed|reach the server|network/i.test(String((e as Error)?.message ?? e));
