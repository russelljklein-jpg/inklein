/**
 * School days on a rotating schedule: "Day 1" to "Day 7", then Day 1 again, skipping days with no school.
 * Pure functions (no database), shared by the server and the web app.
 *
 * Which day is which comes from the all-day "Day 3" labels many schools put in the student's calendar, or, without
 * those, from one known day and the days off the student typed in.
 */
import { addDays, weekdayIndex } from './dates.ts';

export interface DayLabel { n: number; /** Classes don't run as usual, so nothing repeats on it. */ off: boolean; /** The label says more than the number. */ extra: boolean }

/** "Day 3" → 3. Longer titles count only when the rest is in brackets or after a dash: "Day 1 of camp" is not a label. */
export function dayLabelOf(title: string | null | undefined): DayLabel | null {
  const m = /^\s*day\s*(\d{1,2})\s*(?:$|([(\[:–—-].*)$)/i.exec(title ?? '');
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 10) return null;
  return { n, off: /\bhalf[ -]day\b|\bno (?:classes|class|school)\b/i.test(m[2] ?? ''), extra: !!m[2] };
}

export interface SchoolDays {
  /** How many days the schedule has. */
  length: number;
  /** Every labeled date and its day number. */
  days: Record<string, number>;
  /** Labeled dates when classes don't run as usual. */
  off: string[];
}

interface LabelEvent { calendar_id: string; title: string | null; all_day: boolean; starts_on: string | null }

/**
 * The schedule from the calendar's labels, or null. A conference with a "Day 1" and "Day 2" isn't a schedule: it
 * takes at least five labeled dates and three different numbers in one calendar.
 */
export function schoolDaysFrom(events: LabelEvent[]): SchoolDays | null {
  const by = new Map<string, Map<string, DayLabel>>();
  for (const e of events) {
    const l = e.all_day && e.starts_on ? dayLabelOf(e.title) : null;
    if (!l) continue;
    const cal = by.get(e.calendar_id) ?? new Map<string, DayLabel>(); by.set(e.calendar_id, cal);
    const cur = cal.get(e.starts_on!);
    if (!cur || (cur.extra && !l.extra)) cal.set(e.starts_on!, l);
  }
  const best = [...by.values()].filter(m => m.size >= 5 && new Set([...m.values()].map(l => l.n)).size >= 3).sort((a, b) => b.size - a.size)[0];
  if (!best) return null;
  const list = [...best].sort((a, b) => a[0].localeCompare(b[0]));
  return { length: Math.max(...list.map(([, l]) => l.n)), days: Object.fromEntries(list.map(([d, l]) => [d, l.n])), off: list.filter(([, l]) => l.off).map(([d]) => d) };
}

/** What the student typed in: `on` is Day `day`, and the days off, as first and last dates. */
export interface TypedSchoolDays { length: number; on: string; day: number; off: [string, string][] }

/** Counts the schedule out over weekdays, from `from` through `to`, skipping the days off. */
export function countSchoolDays(t: TypedSchoolDays, from: string, to: string): SchoolDays {
  const open = (d: string) => weekdayIndex(d) < 5 && !t.off.some(([a, b]) => d >= a && d <= (b || a));
  const days: Record<string, number> = {};
  let n = t.day;
  for (let d = t.on; d <= to; d = addDays(d, 1)) if (open(d)) { if (d >= from) days[d] = n; n = (n % t.length) + 1; }
  n = t.day;
  for (let d = addDays(t.on, -1); d >= from; d = addDays(d, -1)) if (open(d)) { n = ((n - 2 + t.length) % t.length) + 1; if (d <= to) days[d] = n; }
  return { length: t.length, days, off: [] };
}

/** The dates things can repeat on, with their day numbers. */
export function repeatable(s: SchoolDays): Record<string, number> {
  const off = new Set(s.off);
  return Object.fromEntries(Object.entries(s.days).filter(([d]) => !off.has(d)));
}

/** The last day of the school year `day` is in. */
export const schoolYearEnd = (day: string) => `${+day.slice(0, 4) + (day.slice(5, 7) >= '07' ? 1 : 0)}-06-30`;

/** Which time through the schedule each date is in: 0, then 1 once the numbers start over. */
function cycles(map: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  let c = 0, prev = 0;
  for (const d of Object.keys(map).sort()) { if (map[d] < prev) c++; prev = map[d]; out[d] = c; }
  return out;
}

/** Every `n` times through the schedule. The first of the days on or after `from` is in one that counts. */
export interface Every { n: number; from: string }

/** Dates from `start` through `end` that fall on one of `days`. */
export function datesOnDays(map: Record<string, number>, days: number[], start: string, end: string | null, every: Every = { n: 1, from: start }): string[] {
  const on = Object.keys(map).filter(d => days.includes(map[d])).sort(), all = on.filter(d => d >= start && (!end || d <= end));
  if (every.n <= 1) return all;
  const cycle = cycles(map), first = on.find(d => d >= every.from);
  return first ? all.filter(d => (cycle[d] - cycle[first]) % every.n === 0) : [];
}

/** Dates from `start` through `end` on the given weekdays (0 = Sunday), every `everyN` weeks. */
export function datesOnWeekdays(weekdays: number[], everyN: number, start: string, end: string, max = 500): string[] {
  const out: string[] = [], sunday = addDays(start, -((weekdayIndex(start) + 1) % 7));
  for (let week = sunday; week <= end && out.length < max; week = addDays(week, 7 * everyN))
    for (const wd of [...weekdays].sort()) { const d = addDays(week, wd); if (d >= start && d <= end && out.length < max) out.push(d); }
  return out;
}

/**
 * When the school moves its days (a snow day pushes everything back), which dates something that repeats on `days`
 * leaves and which it joins, from `from` on. With `every`, both maps must reach back to the date it counts from. Dates past the last one now known are left as they were.
 */
export function movedDates(before: Record<string, number>, after: Record<string, number>, days: number[], from: string, end: string | null, every?: Every): { leave: string[]; join: string[] } {
  const last = Object.keys(after).sort().pop() ?? '';
  const was = new Set(datesOnDays(before, days, from, end, every)), is = new Set(datesOnDays(after, days, from, end, every));
  return { leave: [...was].filter(d => d <= last && !is.has(d)), join: [...is].filter(d => !was.has(d)) };
}
