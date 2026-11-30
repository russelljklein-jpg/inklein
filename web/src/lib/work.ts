/**
 * The to-do list model. Each open task sits on the day you'll work on it: the day you put it on, or
 * else the day before it's due (today if that's passed). Its deadline never changes and is always shown.
 * A day's workload is the time of the tasks sitting on it, so the list and the numbers always agree.
 */
import { computed } from '@preact/signals';
import { addDays, weekdayIndex, weekStart } from '@core/dates';
import { itemWorth } from '@core/grades';
import { load, priority, type Load, type Priority } from '@core/priority';
import { DEFAULT_PREFS } from '@core/plan';
import { now, profile, tz } from '../data/store';
import type { Assignment } from '../data/types';
import { courseGrades, dueDayOf, dueMsOf, gradeByAssignment, isOverdue, liveAssignments, today } from './derive';
import { localDate } from './format';

export interface Row {
  a: Assignment;
  /** The day it sits on in the list. Null: no due date and not planned. */
  day: string | null;
  due: string | null;
  dueMs: number | null;
  /** You put it on a different day than it would sit on by itself. */
  moved: boolean;
  missing: boolean;
  overdue: boolean;
  minutes: number;
  worth: number | null;
  prio: Priority;
}

/** Where a task sits by itself: the day before it's due, or today if that's passed. */
export function naturalDay(a: Assignment, t: string): string | null {
  const due = dueDayOf(a);
  if (!due) return null;
  if (due <= t) return t;
  const before = addDays(due, -1);
  return before < t ? t : before;
}
export function dayOf(a: Assignment, t: string): string | null {
  if (a.planned_on) return a.planned_on < t ? t : a.planned_on;
  return naturalDay(a, t);
}
export const minutesOf = (a: Assignment) => a.est_minutes ?? 30;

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
    const nat = naturalDay(a, t);
    return {
      a, day, due: dueDayOf(a), dueMs: dueMsOf(a), missing, overdue, minutes: minutesOf(a), worth,
      moved: a.status !== 'done' && !!a.planned_on && a.planned_on >= t && a.planned_on !== nat,
      prio: priority({ dueMs: dueMsOf(a), overdue, missing, kind: a.kind, importance: a.importance, worth, minutes: a.est_minutes }, n, z),
    };
  });
});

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
  const open = all.filter(r => r.a.status !== 'done');
  const end = addDays(weekStart(t), 6), nextEnd = addDays(end, 7);
  const byDay = new Map<string, Row[]>();
  for (const r of open) if (r.day && r.day <= nextEnd) { if (!byDay.has(r.day)) byDay.set(r.day, []); byDay.get(r.day)!.push(r); }
  for (const [k, l] of byDay) byDay.set(k, sortRows(l));
  const days = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
  return {
    today: byDay.get(t) ?? [],
    doneToday: all.filter(r => r.a.status === 'done' && r.day === t),
    thisWeek: t < end ? days(addDays(t, 1), end) : [],
    nextWeek: days(addDays(end, 1), nextEnd),
    byDay,
    later: open.filter(r => r.day && r.day > nextEnd).sort((x, y) => (x.dueMs ?? 9e15) - (y.dueMs ?? 9e15)),
    noDate: open.filter(r => !r.day),
    done: all.filter(r => r.a.status === 'done').sort((x, y) => (y.a.completed_at ?? '').localeCompare(x.a.completed_at ?? '')).slice(0, 30),
  };
}
