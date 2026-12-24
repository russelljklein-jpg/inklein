/** Dates in the student's own time zone. A deadline belongs to the day it falls on where the student lives. */

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(ms: number, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    fmtCache.set(tz, f);
  }
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second };
}

/** 'YYYY-MM-DD' for a moment, in a time zone. */
export function localDate(at: string | number | Date, tz: string): string {
  const p = parts(+new Date(at), tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Minutes after local midnight. */
export function localMinutes(at: string | number | Date, tz: string): number {
  const p = parts(+new Date(at), tz);
  return p.h * 60 + p.mi;
}

/** The UTC instant for a local wall-clock time in a time zone (handles daylight saving). */
export function zonedTime(day: string, minutes: number, tz: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  // Correct by the zone's offset at that moment, twice to settle across a DST change.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = parts(t, tz);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    t = guess - (asUtc - t);
  }
  return new Date(t);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function weekStart(day: string): string { return addDays(day, -weekdayIndex(day)); }

export function weekDays(day: string): string[] { const s = weekStart(day); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5);
}

/** The day a deadline falls on for the student: a date-only deadline is that day; a moment is its local day. */
export function dueDay(a: { due_at?: string | null; due_date?: string | null }, tz: string): string | null {
  if (a.due_date) return a.due_date;
  if (a.due_at) return localDate(a.due_at, tz);
  return null;
}

/**
 * The day a deadline counts for in a grade. One in the first hours after midnight is the end of the night before:
 * 11:59 PM at school reads as 12:59 AM to a student whose time zone is an hour ahead, and is still that school day.
 */
export function gradeDay(a: { due_at?: string | null; due_date?: string | null }, tz: string): string | null {
  if (a.due_date) return a.due_date;
  if (!a.due_at) return null;
  const day = localDate(a.due_at, tz);
  return localMinutes(a.due_at, tz) < 180 ? addDays(day, -1) : day;
}

/** Sort key for deadlines: date-only deadlines sort at the end of their day. */
export function dueMs(a: { due_at?: string | null; due_date?: string | null }, tz: string): number | null {
  if (a.due_at) return +new Date(a.due_at);
  if (a.due_date) return +zonedTime(a.due_date, 23 * 60 + 59, tz);
  return null;
}
