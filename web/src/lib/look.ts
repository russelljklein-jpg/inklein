/**
 * Looks: four personalities (Bold, Glass, Classic, Data), each light and dark, then the student's own
 * tweaks. Saved to the account so every device matches, and mirrored on this device so the right look
 * paints before anything loads.
 */
import { ACCENTS } from '../views/colors';
import { tileSvg } from '../ui/brand';
import { computed, effect, signal } from '@preact/signals';
import { keepPhoto, keptPhoto } from '../data/offline';
import { backend, photos, profile } from '../data/store';
import { route } from '../ui/router';

export type LookName = 'bold' | 'glass' | 'classic' | 'data';
export type Mode = 'auto' | 'light' | 'dark';
export interface LookPrefs {
  theme: LookName; mode: Mode; accent: string | null; font: 'theme' | 'sans' | 'serif' | 'condensed';
  density: 'compact' | 'regular' | 'roomy'; radius: number | null;
  /** 'small' = the Data look's type sizes and spacing, on any look. */
  size?: 'look' | 'small';
  /** 'pages' = a different photo per page; a built-in photo id; 'user:<id>' = one the student added (synced); 'mine' = an older device-only photo; 'none'. */
  photo: string;
  /** Tabs with a photo of their own, over `photo`: a built-in photo id, 'user:<id>' or 'none'. */
  photos?: Partial<Record<PhotoPage, string>> | null;
  /** 'deep' = the photo runs up behind the top bar in a dark shade of the accent; 'bright' = the look's own header. null = bright, the default. */
  header?: 'deep' | 'bright' | null;
}
export const DEFAULT_LOOK: LookPrefs = { theme: 'bold', mode: 'auto', accent: null, font: 'theme', density: 'regular', radius: null, photo: 'pages', photos: null, header: null };
export const headerOf = (p: LookPrefs): 'deep' | 'bright' => p.header ?? 'bright';

export const THEMES: Record<LookName, { name: string; blurb: string; accent: string }> = {
  bold: { name: 'Bold', blurb: 'Big condensed type and solid color blocks.', accent: '#9e1631' },
  glass: { name: 'Glass', blurb: 'Frosted layers over a color photo.', accent: '#9e1631' },
  classic: { name: 'Classic', blurb: 'A black-and-white photo and serif headings.', accent: '#9e1631' },
  data: { name: 'Data', blurb: 'Dense rows, more on screen, quiet color.', accent: '#9e1631' },
};

export interface Photo { id: string; label: string; pos: string }
/** Public-domain (CC0) photos. Sources in docs/CREDITS.md. */
export const PHOTOS: Photo[] = [
  { id: 'building-exterior', label: 'Roofline', pos: 'center 40%' },
  { id: 'hotel-facade', label: 'Windows', pos: 'center 45%' },
  { id: 'art-gallery', label: 'Staircase', pos: 'center 55%' },
  { id: 'angular-roof', label: 'Canopy', pos: 'center 30%' },
  { id: 'museum', label: 'Gallery', pos: 'center 35%' },
  { id: 'geometric', label: 'Facade', pos: 'center' },
  { id: 'windows', label: 'Shutters', pos: 'center' },
  { id: 'meadow', label: 'Meadow', pos: 'center 55%' },
  { id: 'tree', label: 'Lone tree', pos: 'center 35%' },
];
export type Page = 'today' | 'calendar' | 'grades' | 'insights' | 'notes' | 'settings';
/** Pages that can have their own header photo. Home (the dashboard) counts as Today everywhere else. */
export type PhotoPage = Page | 'home';
const PAGE_PHOTO: Record<PhotoPage, string> = { home: 'building-exterior', today: 'building-exterior', calendar: 'hotel-facade', grades: 'art-gallery', insights: 'meadow', notes: 'tree', settings: 'angular-roof' };

const LS_KEY = 'inklein.look', MINE_KEY = 'inklein.photo';
// Settings saved before the rename to Inklein move over once.
try { for (const k of ['look', 'photo']) { const v = localStorage.getItem('kestrel.' + k); if (v != null && localStorage.getItem('inklein.' + k) == null) localStorage.setItem('inklein.' + k, v); localStorage.removeItem('kestrel.' + k); } } catch { /* storage may be off */ }
const read = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: the account copy still has it */ } };

/** The student's own photo lives on this device only (it's too big to send with every settings change). */
export const myPhoto = signal<string | null>(read<string>(MINE_KEY));
export function setMyPhoto(dataUrl: string | null) { myPhoto.value = dataUrl; if (dataUrl) write(MINE_KEY, dataUrl); else try { localStorage.removeItem(MINE_KEY); } catch { /* ignore */ } }

const local = read<Partial<LookPrefs>>(LS_KEY);
export const look = computed<LookPrefs>(() => ({ ...DEFAULT_LOOK, ...(local ?? {}), ...((profile.value?.prefs as { look?: Partial<LookPrefs> } | undefined)?.look ?? {}) }));

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const systemDark = signal(!!media?.matches);
media?.addEventListener('change', () => { systemDark.value = media.matches; });
export const dark = computed(() => look.value.mode === 'dark' || (look.value.mode === 'auto' && systemDark.value));

export const BASE = (import.meta.env.BASE_URL ?? '/') as string;
/** Absolute, so it works inside CSS variables (which resolve relative URLs against the stylesheet). */
export const photoUrl = (id: string, small = false) => new URL(`${BASE}photos/${id}${small ? '-s' : ''}.webp`, location.href).href;

export const page = computed<Page>(() => {
  const p = route.value.parts[0];
  if (p === 'recap') return 'insights';   // reached from Insights, and shares its photo
  return p === 'calendar' || p === 'grades' || p === 'insights' || p === 'notes' || p === 'settings' ? p : 'today';
});

const photoPage = computed<PhotoPage>(() => route.value.parts[0] === 'dashboard' ? 'home' : page.value);

/** Full-size copies of the student's own photos, fetched once and kept on this device. */
export const photoData = signal<Record<string, string>>({});
const fetching = new Set<string>();
export function loadPhoto(id: string) {
  if (photoData.value[id] || fetching.has(id)) return;
  fetching.add(id);
  (async () => {
    const kept = await keptPhoto(id);
    const full = kept ?? (await backend.getOne<{ data: string }>('user_photos', id, 'data'))?.data;
    if (!full) return;
    photoData.value = { ...photoData.value, [id]: full };
    if (!kept) void keepPhoto(id, full);
  })().catch(() => { /* keep showing the preview */ }).finally(() => fetching.delete(id));
}

/** Decoded header photos, kept so switching pages paints the photo in the same frame (no blank band, no pop-in). */
const decoded = new Map<string, HTMLImageElement>();
export const isDecoded = (src: string) => decoded.has(src);
export function preloadPhotos() {
  const pages: PhotoPage[] = ['home', 'today', 'calendar', 'grades', 'insights', 'notes', 'settings'];
  const srcs = [...new Set(pages.map(pg => photoFor(pg)?.src).filter((x): x is string => !!x))];
  const run = () => srcs.forEach(src => {
    if (decoded.has(src)) return;
    const img = new Image(); img.decoding = 'async'; img.src = src;
    img.decode().then(() => decoded.set(src, img), () => {});
  });
  // After the first page is drawn, while the browser is idle.
  const ric = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  ric ? ric(run, { timeout: 1500 }) : setTimeout(run, 300);
}

/** What a tab shows: its own pick, or the one for all tabs. A pick whose photo was since removed doesn't count. */
export function photoChoice(p: LookPrefs, pg: PhotoPage): string {
  const own = p.photos?.[pg];
  return own && !(own.startsWith('user:') && !photos.value.some(x => 'user:' + x.id === own)) ? own : p.photo;
}

/** The header photo for a page, or null for none. */
export function photoFor(pg: PhotoPage): { src: string; small: string; pos: string } | null {
  const p = photoChoice(look.value, pg);
  if (p.startsWith('user:')) {
    const id = p.slice(5), row = photos.value.find(x => x.id === id);
    if (!row) return null;
    const full = photoData.value[id];
    if (!full) queueMicrotask(() => loadPhoto(id));
    return { src: full ?? row.thumb, small: row.thumb, pos: 'center' };
  }
  return photoPreview(p, pg);
}
/** A choice's picture on a page, without fetching a full-size copy. */
export function photoPreview(p: string, pg: PhotoPage): { src: string; small: string; pos: string } | null {
  if (p === 'none') return null;
  if (p.startsWith('user:')) { const t = photos.value.find(x => 'user:' + x.id === p)?.thumb; return t ? { src: t, small: t, pos: 'center' } : null; }
  if (p === 'mine') return myPhoto.value ? { src: myPhoto.value, small: myPhoto.value, pos: 'center' } : null;
  const id = p === 'pages' ? PAGE_PHOTO[pg] : p;
  const ph = PHOTOS.find(x => x.id === id) ?? PHOTOS[0];
  return { src: photoUrl(ph.id), small: photoUrl(ph.id, true), pos: ph.pos };
}

const FONTS: Record<LookPrefs['font'], string | null> = { theme: null, sans: '"Inter", system-ui, sans-serif', serif: '"Source Serif", Georgia, serif', condensed: '"Barlow Condensed", sans-serif' };
const DENSITY: Record<LookPrefs['density'], number | null> = { compact: 0.8, regular: null, roomy: 1.18 };

/** The accent the app icon is drawn in: the student's accent, or the nearest of the ones icons are made for. */
export function iconAccent(p: LookPrefs): string {
  const want = (p.accent ?? THEMES[p.theme].accent).toLowerCase();
  if (ACCENTS.includes(want)) return want;
  const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(/^#[0-9a-f]{6}$/.test(want) ? want : '#9e1631');
  return ACCENTS.map(a => { const [x, y, z] = rgb(a); return { a, d: (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2 }; }).sort((m, n) => m.d - n.d)[0].a;
}

/**
 * Tab icon, home-screen icon and installed-app icon follow the accent. The tab icon is drawn in the exact color;
 * home-screen and dock icons come from icons/<hex>/ (scripts/accent-icons.py) in the nearest made color. An app
 * already on a home screen keeps the color it was added with.
 */
effect(() => {
  const p = look.value, exact = p.accent ?? THEMES[p.theme].accent, near = iconAccent(p).slice(1), base = import.meta.env.BASE_URL;
  const link = (sel: string, make: () => HTMLLinkElement) => (document.querySelector(sel) as HTMLLinkElement | null) ?? (() => { const l = make(); document.head.append(l); return l; })();
  link('link[rel="icon"][type="image/svg+xml"]', () => Object.assign(document.createElement('link'), { rel: 'icon', type: 'image/svg+xml' })).href = 'data:image/svg+xml,' + encodeURIComponent(tileSvg(exact));
  link('link[rel="apple-touch-icon"]', () => Object.assign(document.createElement('link'), { rel: 'apple-touch-icon' })).href = `${base}icons/${near}/apple-touch-icon.png`;
  link('link[rel="manifest"]', () => Object.assign(document.createElement('link'), { rel: 'manifest' })).href = `${base}icons/${near}/manifest.webmanifest`;
});

/** Put the look on the page. Runs whenever the look, the mode or the page changes. */
effect(() => {
  const p = look.value, d = dark.value, root = document.documentElement;
  root.dataset.look = p.theme;
  root.dataset.mode = d ? 'dark' : 'light';
  root.dataset.header = headerOf(p);
  if (p.size === 'small' && p.theme !== 'data') root.dataset.size = 'compact'; else delete root.dataset.size;
  const set = (k: string, v: string | null) => (v == null ? root.style.removeProperty(k) : root.style.setProperty(k, v));
  set('--accent', p.accent ? (d ? `color-mix(in oklab, ${p.accent} 62%, white)` : p.accent) : null);
  set('--accent-text', p.accent ? (d ? `color-mix(in oklab, ${p.accent} 45%, white)` : p.accent) : null);
  set('--radius', p.radius == null ? null : p.radius + 'px');
  set('--density', DENSITY[p.density] == null ? null : String(DENSITY[p.density]));
  set('--font-display', FONTS[p.font]);
  const ph = photoFor(photoPage.value);
  set('--photo-s', ph ? `url("${ph.small}")` : null);
  write(LS_KEY, p);
  requestAnimationFrame(() => {
    const meta = document.querySelector('meta[name="theme-color"]:not([media])') ?? (() => { const m = document.createElement('meta'); m.name = 'theme-color'; document.head.append(m); return m; })();
    document.querySelectorAll('meta[name="theme-color"][media]').forEach(m => m.remove());
    (meta as HTMLMetaElement).content = headerOf(p) === 'deep' ? `color-mix(in srgb, ${getComputedStyle(root).getPropertyValue('--accent').trim() || '#9e1631'} 72%, black)`
      : getComputedStyle(root).getPropertyValue(p.theme === 'bold' ? '--accent' : '--bg').trim() || '#000';
  });
});
