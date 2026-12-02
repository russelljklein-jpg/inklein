/**
 * When a class meets, and so when work "due Tuesday" is really due: at the start of that class.
 * Pure functions (no database), shared by the server and the web app.
 *
 * Where meeting times come from, best first:
 *  1. A calendar event on that very day that looks like the class ("US History" on Tue 9:00).
 *  2. The class's weekly times: found in the calendar over past weeks, or typed in by the student.
 * With neither, the time is unknown. Inklein says so rather than inventing one.
 */
import { localDate, localMinutes, weekdayIndex, zonedTime } from './dates.ts';

/** One weekly meeting. weekday: 0 = Monday … 6 = Sunday. start/end: minutes after midnight, local. */
export interface Meeting { weekday: number; start: number; end: number }
export interface CalEv { title: string | null; starts_at: string | null; ends_at: string | null; all_day?: boolean }
export interface ClassNames { name: string; nickname?: string | null; section?: string | null }

const GENERIC = new Set(['the', 'a', 'an', 'and', 'of', 'in', 'to', 'for', 'class', 'period', 'block', 'room', 'meeting', 'section', 'course', 'with', 'mr', 'ms', 'mrs', 'dr', 'at', 'on']);
const tokens = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !GENERIC.has(w));

/**
 * Does a calendar event look like this class? Every meaningful word of the shorter name has to be in the
 * other ("US History" fits "AT New York City in US History"), and one shared word only counts when it's
 * a real subject word ("Biology", not "II"). "Spanish Club" is not "Spanish II".
 */
export function eventMatchesClass(title: string | null, c: ClassNames): boolean {
  if (!title) return false;
  const E = new Set(tokens(title));
  if (!E.size) return false;
  for (const n of [c.nickname, c.name]) {
    if (!n) continue;
    const N = new Set(tokens(n));
    if (!N.size) continue;
    const shared = [...N].filter(w => E.has(w));
    const smaller = Math.min(N.size, E.size);
    if (shared.length < smaller) continue;
    if (shared.length >= 2 || shared.some(w => w.length >= 5)) return true;
  }
  return false;
}

/** Events that could be a class period: timed, at least 20 minutes, at most 4 hours. */
const periodLike = (e: CalEv) => !e.all_day && !!e.starts_at && !!e.ends_at && (() => { const m = (+new Date(e.ends_at!) - +new Date(e.starts_at!)) / 6e4; return m >= 20 && m <= 240; })();

/**
 * The class's weekly times from its calendar events: for each weekday, the start time it most often has.
 * A time needs to show up twice (or once, when there are fewer than two weeks of events to go on).
 */
export function weeklyPattern(events: CalEv[], c: ClassNames, tz: string): Meeting[] {
  const mine = events.filter(e => periodLike(e) && eventMatchesClass(e.title, c));
  if (!mine.length) return [];
  const days = mine.map(e => localDate(e.starts_at!, tz)).sort();
  const span = (+new Date(days[days.length - 1]) - +new Date(days[0])) / 864e5;
  const need = span >= 14 ? 2 : 1;
  const byDay = new Map<number, Map<string, { n: number; start: number; end: number }>>();
  for (const e of mine) {
    const wd = weekdayIndex(localDate(e.starts_at!, tz)), start = localMinutes(e.starts_at!, tz), end = localMinutes(e.ends_at!, tz);
    const m = byDay.get(wd) ?? new Map(); byDay.set(wd, m);
    const k = `${start}-${end}`, cur = m.get(k);
    m.set(k, { n: (cur?.n ?? 0) + 1, start, end });
  }
  const out: Meeting[] = [];
  for (const [weekday, m] of byDay) {
    const best = [...m.values()].sort((a, b) => b.n - a.n || a.start - b.start)[0];
    if (best.n >= need) out.push({ weekday, start: best.start, end: best.end > best.start ? best.end : best.start + 45 });
  }
  return out.sort((a, b) => a.weekday - b.weekday || a.start - b.start);
}

export interface ClassStart { at: string; from: 'calendar' | 'weekly' }

/** When this class starts on `day`, if Inklein can tell: that day's event first, then the weekly times. */
export function classStartOn(day: string, tz: string, c: ClassNames, events: CalEv[], meetings: Meeting[]): ClassStart | null {
  const that = events.filter(e => periodLike(e) && localDate(e.starts_at!, tz) === day && eventMatchesClass(e.title, c))
    .sort((a, b) => +new Date(a.starts_at!) - +new Date(b.starts_at!))[0];
  if (that) return { at: new Date(that.starts_at!).toISOString(), from: 'calendar' };
  const wd = weekdayIndex(day);
  const m = meetings.filter(x => x.weekday === wd).sort((a, b) => a.start - b.start)[0];
  if (m) return { at: zonedTime(day, m.start, tz).toISOString(), from: 'weekly' };
  return null;
}

/** "HH:MM" (24-hour) from what a document says, or null. Accepts 0-23 hours and 0-59 minutes only. */
export function docTime(hour: unknown, minute: unknown): string | null {
  const h = Number(hour), m = minute == null ? 0 : Number(minute);
  if (hour == null || !Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export type DueTimeSource = 'doc' | 'class' | 'unknown';

/**
 * The deadline for a dated item from a document: the time the document gives; otherwise the start of
 * that day's class; otherwise just the date, marked unknown so the student is asked. A deadline is either
 * a moment (due_at) or a whole day (due_date), never both.
 */
export function syllabusDeadline(day: string, time: string | null, tz: string, c: ClassNames, events: CalEv[], meetings: Meeting[]): { due_date: string | null; due_at: string | null; source: DueTimeSource } {
  if (time) {
    const [h, m] = time.split(':').map(Number);
    return { due_date: null, due_at: zonedTime(day, h * 60 + m, tz).toISOString(), source: 'doc' };
  }
  const s = classStartOn(day, tz, c, events, meetings);
  return s ? { due_date: null, due_at: s.at, source: 'class' } : { due_date: day, due_at: null, source: 'unknown' };
}
