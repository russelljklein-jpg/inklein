import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayOf, naturalDay, toWorkOn, type Row } from '../../web/src/lib/work';
import { profile } from '../../web/src/data/store';
import type { Assignment, Prefs, Profile } from '../../web/src/data/types';

// The list reads the page's address and saved look as they load; there is no page here.
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  const none = () => undefined;
  g.location ??= { hash: '', href: 'http://localhost/', pathname: '/', search: '', hostname: 'localhost' };
  g.localStorage ??= { getItem: () => null, setItem: none, removeItem: none };
  g.addEventListener ??= none;
  g.matchMedia ??= () => ({ matches: false, addEventListener: none });
  g.requestAnimationFrame ??= none;
  const el = () => ({ dataset: {}, style: { setProperty: none, removeProperty: none }, classList: { toggle: none, add: none, remove: none }, setAttribute: none, append: none, appendChild: none, remove: none });
  g.document ??= { addEventListener: none, documentElement: el(), head: el(), body: el(), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
});

const t = '2026-12-01';
const choose = (prefs: Prefs) => { profile.value = { timezone: 'America/New_York', prefs } as Profile; };
const work = (more: Partial<Assignment>) => ({ id: 'a', status: 'todo', due_at: null, due_date: null, planned_on: null, work_parts: null, ...more }) as Assignment;
afterEach(() => { profile.value = null; });

describe('the day work shows up on', () => {
  it('is the day it\'s due for anyone who never chose', () => {
    choose({});
    expect(naturalDay(work({ due_date: '2026-12-04' }), t)).toBe('2026-12-04');
    expect(naturalDay(work({ due_at: '2026-12-05T04:59:00Z' }), t)).toBe('2026-12-04');   // 11:59 PM Eastern
  });
  it('is the day before when that\'s chosen, and today once that\'s passed', () => {
    choose({ listDay: 'before' });
    expect(naturalDay(work({ due_date: '2026-12-04' }), t)).toBe('2026-12-03');
    expect(naturalDay(work({ due_date: t }), t)).toBe(t);
  });
  it('puts a just-after-midnight deadline on the night before either way', () => {
    const a = work({ due_at: '2026-12-04T05:00:00Z' });   // 12:00 AM on the 4th
    choose({}); expect(naturalDay(a, t)).toBe('2026-12-03');
    choose({ listDay: 'before' }); expect(naturalDay(a, t)).toBe('2026-12-03');
  });
  it('keeps late work on today, and work without a due date on no day', () => {
    choose({});
    expect(naturalDay(work({ due_date: '2026-11-28' }), t)).toBe(t);
    expect(naturalDay(work({}), t)).toBeNull();
  });
  it('never moves a day the student picked', () => {
    for (const p of [{}, { listDay: 'before' }] as Prefs[]) { choose(p); expect(dayOf(work({ due_date: '2026-12-10', planned_on: '2026-12-05' }), t)).toBe('2026-12-05'); }
  });
});

describe('work to do apart from work that\'s due', () => {
  const row = (due_date: string | null, day: string, more: Partial<Row> = {}) => ({ a: work({ due_date }), due: due_date, day, done: false, missing: false, overdue: false, ...more }) as Row;
  it('is work on a day before its deadline', () => {
    choose({});
    expect(toWorkOn(row('2026-12-04', '2026-12-02'))).toBe(true);
    expect(toWorkOn(row('2026-12-04', '2026-12-04'))).toBe(false);
    expect(toWorkOn(row('2026-12-04', '2026-12-05'))).toBe(false);
  });
  it('is never finished or late work, or work without a due date', () => {
    choose({});
    expect(toWorkOn(row('2026-12-04', '2026-12-02', { done: true }))).toBe(false);
    expect(toWorkOn(row('2026-12-04', '2026-12-02', { missing: true }))).toBe(false);
    expect(toWorkOn(row(null, '2026-12-02'))).toBe(false);
  });
});
