/** The weekly recap: what's coming up, and what happened in a past week, month or school year. */
import { addDays, localDate, monthDay } from './format';
import { schoolYearEnd } from '@core/schooldays';
import { weekdayIndex, weekStart } from '@core/dates';
import { assignments, now, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseTimeline, dueDayOf, gradeByAssignment, liveAssignments, visibleCourses, type GradePoint } from './derive';

export type Kind = 'week' | 'month' | 'year';
/** Both days are included. */
export interface Span { from: string; to: string; label: string }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The week, month or school year `back` before the one `day` is in (0 is that one, still going). */
export function spanOf(kind: Kind, back: number, day: string): Span {
  if (kind === 'week') {
    const from = addDays(weekStart(day), -7 * back), to = addDays(from, 6);
    return { from, to, label: back === 0 ? 'This week' : back === 1 ? 'Last week' : `${monthDay(from)} to ${monthDay(to)}` };
  }
  if (kind === 'month') {
    const n = +day.slice(0, 4) * 12 + (+day.slice(5, 7) - 1) - back, first = (k: number) => `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}-01`;
    const year = Math.floor(n / 12);
    return { from: first(n), to: addDays(first(n + 1), -1), label: MONTHS[n % 12] + (year === +day.slice(0, 4) ? '' : ` ${year}`) };
  }
  const end = +schoolYearEnd(day).slice(0, 4) - back;
  return { from: `${end - 1}-07-01`, to: `${end}-06-30`, label: back === 0 ? 'This school year' : `${end - 1} to ${end}` };
}

/** The days "coming up" covers: through this Sunday, or from Friday on, through the next one. */
export function aheadSpan(day: string): { from: string; to: string } {
  return { from: day, to: addDays(weekStart(day), weekdayIndex(day) >= 4 ? 13 : 6) };
}

/**
 * The day work was finished. Classroom can only say when it last changed, which for returned work is the day the
 * teacher returned it, so work that wasn't late counts on its due date at the latest.
 */
export function finishedDay(a: Assignment, due: string | null, zone: string): string | null {
  if (a.status !== 'done') return null;
  const at = a.completed_at ? localDate(a.completed_at, zone) : null;
  if (!at) return due;
  return a.source === 'classroom' && !a.late && due && at > due ? due : at;
}

export interface Move { courseId: string; itemId: string; title: string; day: string; change: number }
/** Grades with a real date in the span. The rest can't be said to have happened then. */
export function datedIn(points: GradePoint[], s: { from: string; to: string }, zone: string): (GradePoint & { day: string })[] {
  return points.filter(p => (p.how === 'graded' || p.how === 'due') && p.itemId !== 'gradebook')
    .map(p => ({ ...p, day: localDate(p.at, zone) })).filter(p => p.day >= s.from && p.day <= s.to);
}

/** Less than this isn't worth a bar. */
const MOVED = 0.5;
/** The changes that mattered: the biggest ones, in the order they happened. */
export function biggest(all: Move[], most = 6): Move[] {
  return all.filter(m => Math.abs(m.change) >= MOVED).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, most).sort((a, b) => a.day.localeCompare(b.day));
}

export interface Recap { finished: number; missing: Assignment[]; graded: number; moves: Move[]; classes: { id: string; change: number | null; graded: number }[] }
export function recapOf(s: Span): Recap {
  const zone = tz.value, gm = gradeByAssignment.value;
  const inSpan = (d: string | null) => !!d && d >= s.from && d <= s.to;
  const moves: Move[] = [], classes: Recap['classes'] = [];
  let graded = 0;
  for (const c of visibleCourses.value) {
    const pts = datedIn(courseTimeline(c.id), s, zone), n = pts.filter(p => gm.get(p.itemId)?.state !== 'missing').length;
    const moved = pts.filter(p => p.change != null);
    graded += n;
    for (const p of moved) moves.push({ courseId: c.id, itemId: p.itemId, title: p.title, day: p.day, change: p.change! });
    if (pts.length) classes.push({ id: c.id, graded: n, change: moved.length ? moved.reduce((t, p) => t + p.change!, 0) : null });
  }
  return {
    finished: liveAssignments.value.filter(a => inSpan(finishedDay(a, dueDayOf(a), zone))).length,
    missing: liveAssignments.value.filter(a => a.status !== 'done' && inSpan(dueDayOf(a)) && (gm.get(a.id)?.state === 'missing' || dueDayOf(a)! < localDate(now.value, zone))),
    graded, moves: biggest(moves), classes: classes.sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0)),
  };
}

/** The first day anything is known about: there's nothing to look back at before it. */
export function firstDay(): string | null {
  const days = assignments.value.map(dueDayOf).filter((d): d is string => !!d).sort();
  return days[0] ?? null;
}
