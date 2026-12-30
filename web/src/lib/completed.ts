import type { Row } from './work';

/** Everything finished: the latest due date first, then what was finished last. Work with no due date goes at the end. */
export const completed = (all: Row[]): Row[] => all.filter(r => r.a.status === 'done')
  .sort((x, y) => (y.due ?? '').localeCompare(x.due ?? '') || (y.dueMs ?? 0) - (x.dueMs ?? 0) || (y.a.completed_at ?? '').localeCompare(x.a.completed_at ?? ''));

/** Completed under one heading per due day, in the same order. `day` is null for work with no due date. */
export function byDueDay(list: Row[]): { day: string | null; rows: Row[] }[] {
  const out: { day: string | null; rows: Row[] }[] = [];
  for (const r of list) { const g = out[out.length - 1]; if (g && g.day === (r.due ?? null)) g.rows.push(r); else out.push({ day: r.due ?? null, rows: [r] }); }
  return out;
}
