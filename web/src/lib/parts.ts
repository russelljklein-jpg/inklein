/**
 * Splitting a long assignment into smaller work times: each part has its own day and length, and shows on
 * that day in the list. The assignment and its deadline stay whole. A part is known by its place in the saved list.
 */
import type { Assignment, WorkPart } from '../data/types';

/** Long enough that splitting it is worth suggesting. */
export const LONG = 60;

/** Its parts, when it's split and there's still some to do. Finished work, or work with every part ticked, is one thing again. */
export function partsOf(a: Assignment): WorkPart[] | null {
  const p = a.work_parts;
  return a.status !== 'done' && p?.length && p.some(x => !x.done_on) ? p : null;
}
export const minutesLeft = (a: Assignment) => partsOf(a)?.reduce((m, p) => m + (p.done_on ? 0 : p.minutes), 0) ?? a.est_minutes ?? 30;

/** Which one it is, counting finished parts first and then by day: 2 for "Part 2 of 3". */
export function partNumber(parts: WorkPart[], k: number): number {
  const at = (p: WorkPart) => (p.done_on ? '0' + p.done_on : '1' + p.day);
  return parts.map((p, i) => ({ i, at: at(p) })).sort((x, y) => x.at.localeCompare(y.at) || x.i - y.i).findIndex(x => x.i === k) + 1;
}
/** The next part to do. */
export function nextPart(parts: WorkPart[]): number {
  let best = -1;
  parts.forEach((p, k) => { if (!p.done_on && (best < 0 || p.day < parts[best].day)) best = k; });
  return best;
}

/** About three quarters of an hour each, between 2 and 6. */
export const goodCount = (minutes: number) => Math.max(2, Math.min(6, Math.round(minutes / 45)));

/** Even lengths in steps of 5 minutes that add up to the whole (never under 5 each). */
export function evenSizes(minutes: number, n: number): number[] {
  const each = Math.max(5, Math.round(minutes / n / 5) * 5);
  return Array.from({ length: n }, (_, i) => (i < n - 1 ? each : Math.max(5, minutes - each * (n - 1))));
}

/** The lightest days for these parts, earliest first. A day is used twice only when there are more parts than days. */
export function lightDays(sizes: number[], days: string[], load: (day: string) => number): string[] {
  const added = new Map(days.map(d => [d, 0])), used = new Map(days.map(d => [d, 0]));
  return sizes.map(m => {
    const d = days.reduce((a, b) => (used.get(b)! - used.get(a)! || load(b) + added.get(b)! - load(a) - added.get(a)!) < 0 ? b : a);
    added.set(d, added.get(d)! + m); used.set(d, used.get(d)! + 1);
    return d;
  }).sort();
}
