/**
 * The to-do list model. Each open task sits on the day you put it on, or else the day it's due, or the day
 * before if you chose that (today if that's passed). Its deadline never changes and is always shown.
 * A day's workload is the time of the tasks sitting on it, so the list and the numbers always agree.
 */
import { completed } from './completed';
import { computed } from '@preact/signals';
import { addDays, gradeDay, weekdayIndex, weekStart } from '@core/dates';
import { itemWorth } from '@core/grades';
import { load, priority, type Load, type Priority } from '@core/priority';
import { DEFAULT_PREFS } from '@core/plan';
import { now, profile, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseGrades, dueDayOf, dueMsOf, gradeByAssignment, isOverdue, liveAssignments, today } from './derive';
import { localDate } from './format';
import { minutesLeft, nextPart, partNumber, partsOf } from './parts';

export interface Row {
  a: Assignment;
  /** Its own name in a list: the assignment's id, with the part's place after it when it's one part of split work. */
  key: string;
  /** One smaller work time of split work: its place in work_parts, which one it is, and of how many. */
  part?: { k: number; n: number; of: number };
  /** Finished: the assignment, or just this part of it. */
  done: boolean;
  /** The day it sits on in the list. Null: no due date and not planned. */
  day: string | null;
  due: string | null;
  dueMs: number | null;
  missing: boolean;
  overdue: boolean;
  minutes: number;
  worth: number | null;
  prio: Priority;
}

/** Which day work shows up on by itself. The day it's due, unless the student chose the day before. */
export const listDay = () => (profile.value?.prefs?.listDay === 'before' ? 'before' : 'due');

/** Where a task sits by itself: the day it's due or the day before (the student's choice), or today if that's passed. */
export function naturalDay(a: Assignment, t: string): string | null {
  const due = dueDayOf(a);
  if (!due) return null;
  if (due <= t) return t;
  // Due just after midnight is really the night before: on its own date it would only show up once it's late.
  const on = listDay() === 'before' ? addDays(due, -1) : gradeDay(a, tz.value)!;
  return on < t ? t : on;
}
export function dayOf(a: Assignment, t: string): string | null {
  const parts = partsOf(a), on = parts ? parts[nextPart(parts)].day : a.planned_on;
  if (on) return on < t ? t : on;
  return naturalDay(a, t);
}
/** On this day to be worked on, with the deadline still to come: the list says so, apart from what's due that day. */
export function toWorkOn(r: Row): boolean {
  return !r.done && !r.missing && !r.overdue && !!r.day && !!r.due && r.day < gradeDay(r.a, tz.value)!;
}
export const minutesOf = minutesLeft;

/** Share of the class grade each assignment is worth, from the class's grading policy. */
export const worthById = computed(() => {
  const out = new Map<string, number | null>();
  for (const g of courseGrades.value.values()) for (const it of g.items) out.set(it.id, itemWorth(g.engine, g.items, it.id));
  return out;
});

export const rows = computed<Row[]>(() => {
  const t = today.value, n = now.value, z = tz.value, gm = gradeByAssignment.value, w = worthById.value;
  return liveAssignments.value.map(a => {
    const missing = gm.get(a.id)?.state === 'missing' && a.status !== 'done';
    const overdue = isOverdue(a);
    const worth = w.get(a.id) ?? null;
    const day = a.status === 'done' ? (a.completed_at ? localDate(a.completed_at, z) : null) : dayOf(a, t);
    return {
      a, key: a.id, done: a.status === 'done', day, due: dueDayOf(a), dueMs: dueMsOf(a), missing, overdue, minutes: minutesOf(a), worth,
      prio: priority({ dueMs: dueMsOf(a), overdue, missing, kind: a.kind, importance: a.importance, worth, minutes: a.est_minutes }, n, z),
    };
  });
});

/** The same list with split work as its parts, each on its own day: for lists of days and how full they are. Once it's late, it's one thing again. */
export const workRows = computed<Row[]>(() => rows.value.flatMap(r => {
  const parts = partsOf(r.a), t = today.value;
  if (!parts || r.overdue || r.missing) return [r];
  return parts.map((p, k): Row => ({ ...r, key: `${r.a.id}#${k}`, part: { k, n: partNumber(parts, k), of: parts.length }, done: !!p.done_on, day: p.done_on ?? (p.day < t ? t : p.day), minutes: p.minutes }));
}));

/** Your order first (from dragging), then most important, then soonest due. */
export function sortRows(list: Row[]): Row[] {
  return [...list].sort((x, y) => {
    const ox = x.a.plan_order, oy = y.a.plan_order;
    if (ox != null && oy != null && ox !== oy) return ox - oy;
    if ((ox != null) !== (oy != null)) return ox != null ? -1 : 1;
    return Number(y.missing || y.overdue) - Number(x.missing || x.overdue) || y.prio.score - x.prio.score || (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15);
  });
}

export const budgetFor = (day: string) => (profile.value?.prefs?.planning?.dailyBudget ?? DEFAULT_PREFS.dailyBudget)[weekdayIndex(day)];
export function dayLoad(list: Row[], day: string): Load { return load(list.reduce((m, r) => m + r.minutes, 0), budgetFor(day)); }
export function daysLoad(list: Row[], days: string[]): Load {
  const mins = list.reduce((m, r) => m + r.minutes, 0), budget = days.reduce((b, d) => b + budgetFor(d), 0);
  return { ...load(mins, budget / Math.max(1, days.length), days.length) };
}

export interface Plan {
  today: Row[]; doneToday: Row[];
  thisWeek: string[]; nextWeek: string[];
  byDay: Map<string, Row[]>;
  later: Row[]; noDate: Row[]; done: Row[];
}

export function buildPlan(all: Row[], t: string): Plan {
  const open = all.filter(r => !r.done);
  const end = addDays(weekStart(t), 6), nextEnd = addDays(end, 7);
  const byDay = new Map<string, Row[]>();
  for (const r of open) if (r.day && r.day <= nextEnd) { if (!byDay.has(r.day)) byDay.set(r.day, []); byDay.get(r.day)!.push(r); }
  for (const [k, l] of byDay) byDay.set(k, sortRows(l));
  const days = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
  return {
    today: byDay.get(t) ?? [],
    doneToday: all.filter(r => r.done && r.day === t),
    thisWeek: t < end ? days(addDays(t, 1), end) : [],
    nextWeek: days(addDays(end, 1), nextEnd),
    byDay,
    later: open.filter(r => r.day && r.day > nextEnd).sort((x, y) => (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15)),
    noDate: open.filter(r => !r.day),
    done: completed(all),
  };
}
