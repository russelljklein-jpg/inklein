/**
 * Planning help: suggested work times and Balance My Week. Both only ever propose changes to the
 * student's own plan (planned day, study sessions). Official deadlines are never inputs that change.
 * Every proposal says why, and nothing is applied until the student accepts it.
 */
import { addDays, daysBetween, localDate, weekdayIndex, zonedTime } from './dates.ts';
import { fmtMin, type Importance } from './work.ts';

export interface PlanPrefs {
  tz: string;
  /** Work window per weekday (0 = Monday), minutes after midnight. null = no work that day. */
  windows: ([number, number] | null)[];
  maxSession: number;
  minSession: number;
  breakMin: number;
  /** Comfortable minutes of work per day (0 = Monday). */
  dailyBudget: number[];
}

export const DEFAULT_PREFS: Omit<PlanPrefs, 'tz'> = {
  windows: [[930, 1320], [930, 1320], [930, 1320], [930, 1320], [930, 1260], [600, 1200], [600, 1260]],
  maxSession: 90, minSession: 20, breakMin: 10,
  dailyBudget: [180, 180, 180, 180, 120, 150, 180],
};

export interface PlanTask { id: string; title: string; dueMs: number; minutes: number; importance: Importance; kind?: string }
export interface Interval { start: number; end: number }
export interface Suggestion { taskId: string; start: number; end: number; reason: string }

const IMP: Record<Importance, number> = { critical: 0, high: 1, normal: 2 };

/** Free intervals on a day, inside the work window, around busy time. */
function freeOn(day: string, prefs: PlanPrefs, busy: Interval[], now: number): Interval[] {
  const w = prefs.windows[weekdayIndex(day)];
  if (!w) return [];
  let start = +zonedTime(day, w[0], prefs.tz);
  const end = +zonedTime(day, w[1], prefs.tz);
  start = Math.max(start, Math.ceil(now / 9e5) * 9e5);   // from the next quarter hour
  if (end - start < prefs.minSession * 6e4) return [];
  const b = busy.filter(x => x.end > start && x.start < end).sort((x, y) => x.start - y.start);
  const out: Interval[] = []; let cur = start;
  for (const x of b) { if (x.start > cur) out.push({ start: cur, end: x.start }); cur = Math.max(cur, x.end + prefs.breakMin * 6e4); }
  if (end > cur) out.push({ start: cur, end });
  return out.filter(x => x.end - x.start >= prefs.minSession * 6e4);
}

/**
 * Suggest work sessions. Soonest deadlines and most important work first; each task's time is
 * spread over the days before its deadline, preferring the least busy day. Tests and big
 * projects are finished by the day before they're due.
 */
export function suggestSessions(tasks: PlanTask[], busy: Interval[], prefs: PlanPrefs, now: number, horizonDays = 14): { sessions: Suggestion[]; unplaced: { taskId: string; minutes: number; reason: string }[] } {
  const today = localDate(now, prefs.tz);
  const days = Array.from({ length: horizonDays }, (_, i) => addDays(today, i));
  const taken: Interval[] = [...busy];
  const load = new Map(days.map(d => [d, 0]));
  for (const b of busy) { const d = localDate(b.start, prefs.tz); if (load.has(d)) load.set(d, load.get(d)! + (b.end - b.start) / 6e4); }
  const sessions: Suggestion[] = [], unplaced: { taskId: string; minutes: number; reason: string }[] = [];
  const order = [...tasks].filter(t => t.minutes > 0 && t.dueMs > now).sort((a, b) => a.dueMs - b.dueMs || IMP[a.importance] - IMP[b.importance]);
  for (const t of order) {
    const dueDay = localDate(t.dueMs, prefs.tz);
    const finishEarly = t.kind === 'test' || t.kind === 'project';
    const lastDay = finishEarly ? addDays(dueDay, -1) : dueDay;
    let left = t.minutes;
    const eligible = days.filter(d => d <= lastDay);
    let guard = 0;
    while (left >= Math.min(prefs.minSession, t.minutes) && guard++ < 40) {
      // Least-loaded day first; earlier day on ties.
      const ranked = [...eligible].sort((a, b) => (load.get(a)! / prefs.dailyBudget[weekdayIndex(a)]) - (load.get(b)! / prefs.dailyBudget[weekdayIndex(b)]) || a.localeCompare(b));
      let placed = false;
      for (const d of ranked) {
        const slots = freeOn(d, prefs, taken, now).filter(s => s.start < t.dueMs);
        const slot = slots[0];
        if (!slot) continue;
        const len = Math.min(left, prefs.maxSession, (Math.min(slot.end, t.dueMs) - slot.start) / 6e4);
        if (len < Math.min(prefs.minSession, left)) continue;
        const s = { start: slot.start, end: slot.start + len * 6e4 };
        sessions.push({ taskId: t.id, ...s, reason: reasonFor(t, d, dueDay, load.get(d)!, prefs) });
        taken.push(s); load.set(d, load.get(d)! + len); left -= len; placed = true;
        break;
      }
      if (!placed) break;
    }
    if (left >= 5) unplaced.push({ taskId: t.id, minutes: Math.round(left), reason: `Not enough free time before it's due to fit ${fmtMin(left)} more.` });
  }
  return { sessions: sessions.sort((a, b) => a.start - b.start), unplaced };
}

function reasonFor(t: PlanTask, day: string, dueDay: string, loadBefore: number, prefs: PlanPrefs): string {
  const gap = daysBetween(day, dueDay);
  const when = gap === 0 ? 'the day it\'s due' : gap === 1 ? 'the day before it\'s due' : `${gap} days before it's due`;
  return `${when[0].toUpperCase() + when.slice(1)}, on a day with ${loadBefore ? fmtMin(loadBefore) + ' already planned' : 'nothing else planned'} (your limit is ${fmtMin(prefs.dailyBudget[weekdayIndex(day)])}).`;
}

// ---------------------------------------------------------------------------
// Balance my week
// ---------------------------------------------------------------------------

export interface WeekItem { id: string; title: string; dueDay: string; plannedOn: string | null; minutes: number; importance: Importance; done: boolean; studentPlanned?: boolean;
  /** The day it shows up on without a plan, from the student's setting. Left out: the day before it's due. */
  sitsOn?: string | null }
export interface DayLoad { day: string; minutes: number; budget: number; level: 'light' | 'ok' | 'heavy'; items: string[] }
export interface Move { itemId: string; title: string; from: string; to: string; minutes: number; reason: string }

/** The day work is expected to happen: the planned day, or else the day it sits on by itself (but not in the past). */
export function workDay(it: WeekItem, today: string): string {
  if (it.plannedOn) return it.plannedOn < today ? today : it.plannedOn;
  const on = it.sitsOn ?? addDays(it.dueDay, -1);
  return on < today ? today : on;
}

export function weekLoad(items: WeekItem[], days: string[], today: string, prefs: Pick<PlanPrefs, 'dailyBudget'>): DayLoad[] {
  return days.map(day => {
    const mine = items.filter(i => !i.done && workDay(i, today) === day);
    const minutes = mine.reduce((a, i) => a + i.minutes, 0), budget = prefs.dailyBudget[weekdayIndex(day)];
    return { day, minutes, budget, level: minutes > budget ? 'heavy' : minutes < budget * 0.4 ? 'light' : 'ok', items: mine.map(i => i.id) };
  });
}

/**
 * Proposals that move work off overloaded days to lighter days that are still before the deadline.
 * Work the student placed on a day themselves is moved last.
 */
export function balanceWeek(items: WeekItem[], days: string[], today: string, prefs: Pick<PlanPrefs, 'dailyBudget'>): { load: DayLoad[]; moves: Move[]; after: DayLoad[] } {
  const load = weekLoad(items, days, today, prefs);
  const minutes = new Map(load.map(l => [l.day, l.minutes]));
  const where = new Map(items.map(i => [i.id, workDay(i, today)]));
  const budget = (d: string) => prefs.dailyBudget[weekdayIndex(d)];
  const moves: Move[] = [];
  for (const day of days) {
    if (day < today) continue;
    const movable = items.filter(i => !i.done && where.get(i.id) === day)
      .sort((a, b) => Number(!!a.studentPlanned) - Number(!!b.studentPlanned) || IMP[b.importance] - IMP[a.importance] || b.minutes - a.minutes);
    for (const it of movable) {
      if (minutes.get(day)! <= budget(day)) break;
      // Any day from today up to the day before it's due (or the due day itself for small work).
      const options = days.filter(d => d >= today && d !== day && d < it.dueDay && minutes.get(d)! + it.minutes <= budget(d));
      if (!options.length) continue;
      const to = options.sort((a, b) => minutes.get(a)! / budget(a) - minutes.get(b)! / budget(b) || b.localeCompare(a))[0];
      const fromLoad = minutes.get(day)!, toLoad = minutes.get(to)!;
      moves.push({ itemId: it.id, title: it.title, from: day, to, minutes: it.minutes,
        reason: `${dayName(day)} has ${fmtMin(fromLoad)} of work against your ${fmtMin(budget(day))} limit. ${dayName(to)} has ${toLoad ? fmtMin(toLoad) : 'nothing'} and is still before it's due.` });
      minutes.set(day, fromLoad - it.minutes); minutes.set(to, toLoad + it.minutes); where.set(it.id, to);
    }
  }
  const after = days.map(day => {
    const m = minutes.get(day)!, b = budget(day);
    return { day, minutes: m, budget: b, level: (m > b ? 'heavy' : m < b * 0.4 ? 'light' : 'ok') as DayLoad['level'], items: items.filter(i => where.get(i.id) === day && !i.done).map(i => i.id) };
  });
  return { load, moves, after };
}

const DN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const dayName = (day: string) => DN[weekdayIndex(day)];

/**
 * Spread out my work: even out the days instead of piling work on one. Moves only the day you'll work
 * on something (never its deadline), only to a day on or before it's due, and never something you
 * placed yourself. Each move must make the fuller of the two days lighter.
 */
export function spreadWork(items: WeekItem[], days: string[], today: string, maxMoves = 8): { before: { day: string; minutes: number }[]; after: { day: string; minutes: number }[]; moves: Move[] } {
  const open = days.filter(d => d >= today);
  const where = new Map(items.filter(i => !i.done).map(i => [i.id, workDay(i, today)]));
  const loadOf = () => new Map(open.map(d => [d, items.filter(i => !i.done && where.get(i.id) === d).reduce((a, i) => a + i.minutes, 0)]));
  const before = days.map(d => ({ day: d, minutes: loadOf().get(d) ?? 0 }));
  const moves: Move[] = [];
  for (let n = 0; n < maxMoves; n++) {
    const L = loadOf();
    let best = null as { it: WeekItem; from: string; to: string; peak: number } | null;
    for (const from of [...open].sort((a, b) => L.get(b)! - L.get(a)!)) {
      const here = items.filter(i => !i.done && !i.studentPlanned && where.get(i.id) === from && !moves.some(m => m.itemId === i.id));
      for (const it of here) for (const to of open) {
        if (to === from || to > it.dueDay) continue;
        const peak = Math.max(L.get(from)! - it.minutes, L.get(to)! + it.minutes);
        if (peak < L.get(from)! - 4 && (!best || peak < best.peak || (peak === best.peak && to < best.to))) best = { it, from, to, peak };
      }
      if (best) break;   // fix the fullest day first
    }
    if (!best) break;
    where.set(best.it.id, best.to);
    const wd = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long' });
    moves.push({ itemId: best.it.id, title: best.it.title, from: best.from, to: best.to, minutes: best.it.minutes, reason: `${wd(best.from)} has the most work; ${wd(best.to)} has room and it's still before the due date.` });
  }
  const L = loadOf();
  return { before, after: days.map(d => ({ day: d, minutes: L.get(d) ?? 0 })), moves };
}
