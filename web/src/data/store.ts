/** App state. Each collection is a signal; views re-render when the ones they read change. */
import { isOffline, keep, offlineSince, readKept } from './offline';
import { batch, computed, signal } from '@preact/signals';
import type { AuthUser, Backend } from './backend';
import type { Assignment, CalEvent, CalendarRow, Category, Change, ClassMeeting, Course, ClassDoc, Folder, Note, UserPhoto, SkillScoreRow, Grade, GradeHistory, Integration, Notification, Period, Policy, Profile, Session, Snapshot, SyncRun } from './types';

export let backend: Backend;
export function setBackend(b: Backend) { backend = counting(b); }

// Changes on their way to the server, and a count of their starts and ends. A load that overlaps one may not have seen it.
let writing = 0, writes = 0, settled: (() => void)[] = [];
const WRITES = ['insert', 'insertMany', 'update', 'updateMany', 'remove', 'removeMany', 'removeWhere'] as const;
function counting(b: Backend): Backend {
  const out = Object.create(b) as Backend;
  for (const k of WRITES) {
    const run = (b[k] as (...a: unknown[]) => Promise<unknown>).bind(b);
    (out as unknown as Record<string, unknown>)[k] = async (...a: unknown[]) => {
      writing++; writes++;
      try { return await run(...a); }
      finally { writes++; if (!--writing) { settled.forEach(f => f()); settled = []; } }
    };
  }
  return out;
}
const quiet = () => (writing ? new Promise<void>(ok => settled.push(ok)) : Promise.resolve());

/** Everything from the server, read again if the student changed something meanwhile, so an old copy never hides it. */
async function loadCurrent(): Promise<Snapshot> {
  for (let tries = 0; ; tries++) {
    await quiet();
    const before = writes, s = await backend.load();
    if ((writes === before && !writing) || tries === 3) return s;
  }
}

export const user = signal<AuthUser | null | undefined>(undefined);
export const loaded = signal(false);
export const loadError = signal<string | null>(null);

export const profile = signal<Profile | null>(null);
export const courses = signal<Course[]>([]);
export const policies = signal<Policy[]>([]);
export const categories = signal<Category[]>([]);
export const periods = signal<Period[]>([]);
export const assignments = signal<Assignment[]>([]);
export const grades = signal<Grade[]>([]);
export const history = signal<GradeHistory[]>([]);
export const sessions = signal<Session[]>([]);
export const calendars = signal<CalendarRow[]>([]);
export const events = signal<CalEvent[]>([]);
export const integrations = signal<Integration[]>([]);
export const runs = signal<SyncRun[]>([]);
export const changes = signal<Change[]>([]);
export const notifications = signal<Notification[]>([]);
export const settings = signal<Record<string, unknown>>({});
export const folders = signal<Folder[]>([]);
export const skillScores = signal<SkillScoreRow[]>([]);
export const notes = signal<Note[]>([]);
export const photos = signal<UserPhoto[]>([]);
export const meetings = signal<ClassMeeting[]>([]);
export const docs = signal<ClassDoc[]>([]);

/** The current time. Ticks each minute; tests can pin it with ?now=. */
export const now = signal(Date.now());
let pinned = false;
export function pinNow(ms: number) { pinned = true; now.value = ms; }
/** This moment, to the millisecond (or the pinned time in tests). */
export const nowMs = () => (pinned ? now.value : Date.now());
setInterval(() => { if (!pinned) now.value = Date.now(); }, 60_000);

export const tz = computed(() => profile.value?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone);

export function applySnapshot(s: Snapshot) {
  batch(() => {
    profile.value = s.profile; courses.value = s.courses; policies.value = s.policies; categories.value = s.categories; periods.value = s.periods;
    assignments.value = s.assignments; grades.value = s.grades; history.value = s.history; sessions.value = s.sessions;
    calendars.value = s.calendars; events.value = s.events; integrations.value = s.integrations; runs.value = s.runs;
    changes.value = s.changes; notifications.value = s.notifications; settings.value = s.settings; folders.value = s.folders ?? []; skillScores.value = s.skillScores ?? []; notes.value = s.notes ?? []; photos.value = s.photos ?? []; meetings.value = s.meetings ?? []; docs.value = s.docs ?? [];
    loaded.value = true; loadError.value = null;
  });
}

/** When data last came from the server (for "not synced since" while offline). */
export let loadedAt = 0;
export async function reload() {
  try {
    const s = await loadCurrent();
    applySnapshot(s);
    offlineSince.value = null; loadedAt = Date.now();
    if (backend.kind !== 'mock' && user.value) keep(user.value, s);
  } catch (e) {
    // No connection: open to the last sync kept on this device instead of an error.
    if (isOffline(e)) {
      const k = await readKept();
      if (k && (!user.value || k.user.id === user.value.id)) { applySnapshot(k.snap); offlineSince.value = k.at; return; }
    }
    if (!loaded.value) loadError.value = (e as Error).message;
  }
}

// ---------------------------------------------------------------------------
// Toasts (with undo)
// ---------------------------------------------------------------------------
export interface Toast { id: number; text: string; action?: { label: string; run: () => void }; tone?: 'error' | 'info';
  /** One-tap answers shown inside the toast (e.g. how long a task took). Tapping one closes it. */
  choices?: { lead: string; options: { label: string; run: () => void }[] } }
export const toasts = signal<Toast[]>([]);
let tid = 0;
/** Set by the app so an error message can be felt as well as seen (haptics live in lib, which imports this file). */
export let onErrorToast: (() => void) | null = null;
export const setOnErrorToast = (f: () => void) => { onErrorToast = f; };
export function toast(text: string, opts: { action?: Toast['action']; tone?: Toast['tone']; ms?: number; choices?: Toast['choices'] } = {}) {
  const t = { id: ++tid, text, action: opts.action, tone: opts.tone, choices: opts.choices };
  toasts.value = [...toasts.value, t].slice(-3);
  if (opts.tone === 'error') onErrorToast?.();
  setTimeout(() => { toasts.value = toasts.value.filter(x => x.id !== t.id); }, opts.ms ?? (opts.action ? 7000 : 3500));
  return t.id;
}
export const dismissToast = (id: number) => { toasts.value = toasts.value.filter(x => x.id !== id); };

/** Replace one row in a collection signal. */
export function put<T extends { id: string }>(sig: { value: T[] }, row: T) {
  const i = sig.value.findIndex(r => r.id === row.id);
  sig.value = i < 0 ? [...sig.value, row] : sig.value.map((r, k) => (k === i ? row : r));
}
export function drop<T extends { id: string }>(sig: { value: T[] }, id: string) { sig.value = sig.value.filter(r => r.id !== id); }
