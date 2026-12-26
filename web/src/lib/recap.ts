/** The weekly recap: what's coming up, and what happened in a past week, month or school year. */
import { addDays, localDate, monthDay } from './format';
import { finishedDay, heatOf, recapWeeks, type Heat } from '@core/recap';
import { schoolYearEnd } from '@core/schooldays';
import { weekdayIndex, weekStart } from '@core/dates';
import { assignments, now, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseTimeline, dueDayOf, dueMsOf, gradeByAssignment, liveAssignments, visibleCourses, type GradePoint } from './derive';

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

// ---------- the week as a story (views/weekstory) ----------

export interface Story {
  over: Span; next: Span;
  /** How heavy the week was and the next one is, from the work due in each. */
  heat: Heat; due: number; minutes: number; nextHeat: Heat; nextDue: number; nextMinutes: number;
  /** This week's work against the usual week's (the four before it that had any). Null with fewer than two of those. */
  vsUsual: number | null;
  /** Monday to Sunday: minutes of work due, this week and next, and how much was finished each day. */
  days: number[]; nextDays: number[]; doneDays: number[];
  /** How much of this week's due work was done on time. */
  onTime: number;
  /** This week's minutes by class, the most first. */
  classes: { id: string; minutes: number }[];
  recap: Recap;
  /** Weeks in a row, up to this one, with nothing left missing. */
  streak: number;
}
export function storyOf(day: string, budget: number[] | null | undefined): Story {
  const w = recapWeeks(day), week = (from: string): Span => ({ from, to: addDays(from, 6), label: `${monthDay(from)} to ${monthDay(addDays(from, 6))}` });
  const all = liveAssignments.value.map(a => ({ a, due: dueDayOf(a) })).filter((x): x is { a: Assignment; due: string } => !!x.due);
  const dueIn = (s: Span) => all.filter(x => x.due >= s.from && x.due <= s.to), mins = (l: typeof all) => l.reduce((m, x) => m + (x.a.est_minutes ?? 30), 0);
  const over = week(w.over), next = week(w.next), mine = dueIn(over), coming = dueIn(next), minutes = mins(mine);
  const before = [1, 2, 3, 4].map(i => mins(dueIn(week(addDays(w.over, -7 * i))))).filter(m => m > 0);
  const zone = tz.value, seven = (s: Span) => [0, 1, 2, 3, 4, 5, 6].map(i => addDays(s.from, i));
  const byClass = new Map<string, number>();
  for (const x of mine) if (x.a.course_id) byClass.set(x.a.course_id, (byClass.get(x.a.course_id) ?? 0) + (x.a.est_minutes ?? 30));
  const done = liveAssignments.value.map(a => finishedDay(a, dueDayOf(a), zone));
  const gm = gradeByAssignment.value, start = firstDay();
  let streak = 0;
  for (let from = w.over; start && addDays(from, 6) >= start; from = addDays(from, -7)) {
    const list = dueIn(week(from));
    if (!list.length) continue;   // a week off neither breaks it nor counts
    if (list.some(x => x.a.status !== 'done' && (gm.get(x.a.id)?.state === 'missing' || (dueMsOf(x.a) ?? Infinity) < now.value))) break;
    if (list.some(x => x.a.status === 'done')) streak++;
  }
  return {
    over, next, minutes, due: mine.length, heat: heatOf(minutes, budget), nextDue: coming.length, nextMinutes: mins(coming), nextHeat: heatOf(mins(coming), budget),
    vsUsual: before.length >= 2 && minutes ? minutes / (before.reduce((a, b) => a + b, 0) / before.length) : null,
    days: seven(over).map(d => mins(mine.filter(x => x.due === d))), nextDays: seven(next).map(d => mins(coming.filter(x => x.due === d))),
    doneDays: seven(over).map(d => done.filter(x => x === d).length),
    onTime: mine.filter(x => !x.a.late && (finishedDay(x.a, x.due, zone) ?? '9999') <= x.due).length,
    classes: [...byClass].map(([id, minutes]) => ({ id, minutes })).sort((a, b) => b.minutes - a.minutes), recap: recapOf(over), streak,
  };
}
/** The Monday a recap is "seen" for. Sunday's belongs to the week it leads into, so opening it then covers Monday too. */
export const seenKey = (day: string) => recapWeeks(day).next;
