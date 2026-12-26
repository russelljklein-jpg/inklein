/** The end-of-week recap: the parts the server (notification, email) and the app must agree on. Pure functions. */
import { addDays, localDate, weekdayIndex, weekStart } from './dates.ts';
import { DEFAULT_PREFS } from './plan.ts';
import { load } from './priority.ts';

/** How heavy a week's work is. 0 low, 1 mid, 2 high. */
export type Heat = 0 | 1 | 2;
export const HEAT = ['Low', 'Mid', 'High'] as const;

/** A week's work against what the student wants to do in a week, on the same scale the app's day loads use. */
export function heatOf(minutes: number, dailyBudget: number[] | null | undefined = null): Heat {
  const days = dailyBudget?.length === 7 ? dailyBudget : DEFAULT_PREFS.dailyBudget;
  const { level } = load(minutes, days.reduce((a, b) => a + Number(b || 0), 0) / 7, 7);
  return level >= 3 ? 2 : level === 2 ? 1 : 0;
}

/** The two weeks a recap is about, as Mondays: the one that's ending (from Friday on) or just ended, and the one after. */
export function recapWeeks(day: string): { over: string; next: string } {
  const next = weekdayIndex(day) >= 4 ? addDays(weekStart(day), 7) : weekStart(day);
  return { over: addDays(next, -7), next };
}

interface Finishable { status: string; completed_at?: string | null; source?: string | null; late?: boolean | null }
/**
 * The day work was finished. Classroom can only say when it last changed, which for returned work is the day the
 * teacher returned it, so work that wasn't late counts on its due date at the latest.
 */
export function finishedDay(a: Finishable, due: string | null, zone: string): string | null {
  if (a.status !== 'done') return null;
  const at = a.completed_at ? localDate(a.completed_at, zone) : null;
  if (!at) return due;
  return a.source === 'classroom' && !a.late && due && at > due ? due : at;
}

/** days: minutes of work due, Monday to Sunday. */
export interface WeekFacts { finished: number; heat: Heat; due: number; days: number[]; nextHeat: Heat; nextDue: number; nextDays: number[] }

const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`;
/** The notification's words. No class names, titles or grades: it shows on a locked screen. */
export function recapWords(f: WeekFacts): { title: string; body: string } {
  const title = f.due ? ['A light week, wrapped', 'A steady week, wrapped', 'A big week, wrapped'][f.heat] : 'Your week, wrapped';
  const did = f.finished ? `You finished ${things(f.finished)}. ` : '';
  return { title, body: did + (f.nextDue ? `Next week: ${HEAT[f.nextHeat].toLowerCase()}, ${things(f.nextDue)} due.` : 'Nothing due next week so far.') };
}
