/**
 * Scoring a read against the hand-checked answers. Pure (no AI, no database), so it's unit tested.
 * Each field is counted on its own: grading method, categories (name and weight), work titles, due dates
 * and due times. Extra work that isn't in the answers is counted too (that's a false positive).
 */
import { sameItem, type DocWork as DocItem, type Grading as Proposal } from '../core/coursedocs.ts';
import type { Expected } from './fixtures.ts';

export interface DocScore {
  method: boolean;
  categories: { expected: number; right: number; extra: number };
  items: { expected: number; found: number; dateRight: number; timeRight: number; extra: number };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sameName = (a: string, b: string) => { const x = norm(a), y = norm(b); return x === y || x.includes(y) || y.includes(x); };

export function scoreGrading(p: Proposal | null, e: Expected): Pick<DocScore, 'method' | 'categories'> {
  const cats = p?.categories ?? [];
  const value = (c: Proposal['categories'][number]) => (e.method === 'standards' ? c.multiplier ?? 1 : c.weight ?? NaN);
  let right = 0;
  const used = new Set<number>();
  for (const [name, w] of e.categories) {
    const k = cats.findIndex((c, i) => !used.has(i) && sameName(c.name, name));
    if (k >= 0) { used.add(k); if (Math.abs(value(cats[k]) - w) <= 0.5) right++; }
  }
  return { method: (p?.method ?? 'unknown') === e.method, categories: { expected: e.categories.length, right, extra: cats.length - used.size } };
}

/** Only work due on or after `today` becomes a task, so only that is scored. */
export function scoreItems(items: DocItem[], e: Expected, today: string): DocScore['items'] {
  const mine = items.filter(i => i.due >= today);
  const used = new Set<number>();
  let found = 0, dateRight = 0, timeRight = 0;
  for (const x of e.items) {
    // Prefer a title match on the same day (two "Presentations" on different days are two items).
    let k = mine.findIndex((it, i) => !used.has(i) && sameItem(it.title, x.title) >= 0.6 && it.due === x.due);
    if (k < 0) k = mine.findIndex((it, i) => !used.has(i) && sameItem(it.title, x.title) >= 0.6);
    if (k < 0) continue;
    used.add(k); found++;
    if (mine[k].due === x.due) dateRight++;
    if ((mine[k].time ?? null) === x.time) timeRight++;
  }
  return { expected: e.items.length, found, dateRight, timeRight, extra: mine.length - used.size };
}

export interface Totals { docs: number; method: string; categories: string; titles: string; dates: string; times: string; extraItems: number; extraCategories: number }
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : 'n/a');

export function total(scores: DocScore[]): Totals {
  const s = (f: (d: DocScore) => number) => scores.reduce((m, d) => m + f(d), 0);
  const found = s(d => d.items.found);
  return {
    docs: scores.length,
    method: pct(s(d => Number(d.method)), scores.length),
    categories: pct(s(d => d.categories.right), s(d => d.categories.expected)),
    titles: pct(found, s(d => d.items.expected)),
    dates: pct(s(d => d.items.dateRight), found),
    times: pct(s(d => d.items.timeRight), found),
    extraItems: s(d => d.items.extra),
    extraCategories: s(d => d.categories.extra),
  };
}
