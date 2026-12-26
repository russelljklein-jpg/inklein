import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>, none = () => undefined;
  g.location ??= { hash: '', href: 'http://localhost/', pathname: '/', search: '', hostname: 'localhost' };
  g.localStorage ??= { getItem: () => null, setItem: none, removeItem: none };
  g.addEventListener ??= none; g.matchMedia ??= () => ({ matches: false, addEventListener: none }); g.requestAnimationFrame ??= none;
  const el = () => ({ dataset: {}, style: { setProperty: none, removeProperty: none }, classList: { toggle: none, add: none, remove: none }, setAttribute: none, append: none, appendChild: none, remove: none });
  g.document ??= { addEventListener: none, documentElement: el(), head: el(), body: el(), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
});
import { aheadSpan, biggest, datedIn, spanOf, type Move } from '../../web/src/lib/recap';
import { finishedDay } from '@core/recap';
import type { GradePoint } from '../../web/src/lib/derive';
import type { Assignment } from '../../web/src/data/types';

const NY = 'America/New_York';
const range = (s: { from: string; to: string }) => [s.from, s.to];

describe('the dates a recap covers', () => {
  it('goes back whole weeks, Monday to Sunday, across a new year', () => {
    expect(range(spanOf('week', 1, '2027-01-04'))).toEqual(['2026-12-28', '2027-01-03']);
    expect(range(spanOf('week', 0, '2027-01-03'))).toEqual(['2026-12-28', '2027-01-03']);
  });
  it('goes back whole months, and names the year when it is another one', () => {
    expect(spanOf('month', 1, '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31', label: 'December 2026' });
    expect(range(spanOf('month', 1, '2028-03-31'))).toEqual(['2028-02-01', '2028-02-29']);
  });
  it('counts a school year from July to June', () => {
    expect(range(spanOf('year', 0, '2026-12-25'))).toEqual(['2026-07-01', '2027-06-30']);
    expect(range(spanOf('year', 1, '2027-07-01'))).toEqual(['2026-07-01', '2027-06-30']);
  });
  it('looks ahead through Sunday, and from Friday through the week after', () => {
    expect(range(aheadSpan('2026-12-21'))).toEqual(['2026-12-21', '2026-12-27']);
    expect(range(aheadSpan('2026-12-25'))).toEqual(['2026-12-25', '2027-01-03']);
    expect(range(aheadSpan('2026-12-27'))).toEqual(['2026-12-27', '2027-01-03']);
  });
});

describe('when work was finished', () => {
  const a = (more: Partial<Assignment>) => ({ status: 'done', source: 'classroom', completed_at: '2026-12-16T20:00:00Z', late: false, ...more }) as Assignment;
  it('uses the due date for on-time Classroom work returned later', () => { expect(finishedDay(a({}), '2026-12-04', NY)).toBe('2026-12-04'); });
  it('keeps the real day for early, late and typed-in work', () => {
    expect(finishedDay(a({}), '2026-12-18', NY)).toBe('2026-12-16');
    expect(finishedDay(a({ late: true }), '2026-12-04', NY)).toBe('2026-12-16');
    expect(finishedDay(a({ source: 'manual' }), '2026-12-04', NY)).toBe('2026-12-16');
  });
  it('says nothing for work that is not done', () => { expect(finishedDay(a({ status: 'todo' }), '2026-12-04', NY)).toBe(null); });
});

describe('what moved a grade', () => {
  const p = (itemId: string, at: string, how: GradePoint['how']) => ({ itemId, at, how, title: itemId, change: 1, percent: 90, letter: 'A-', why: '', until: null }) as GradePoint;
  it('leaves out scores with no real date, and uses the day at school', () => {
    const pts = [p('a', '2026-12-15T17:00:00Z', 'undated'), p('b', '2026-12-15T17:00:00Z', 'added'), p('gradebook', '2026-12-15T17:00:00Z', 'graded'), p('c', '2026-12-21T03:00:00Z', 'graded'), p('d', '2026-12-21T06:00:00Z', 'due')];
    expect(datedIn(pts, { from: '2026-12-14', to: '2026-12-20' }, NY).map(x => [x.itemId, x.day])).toEqual([['c', '2026-12-20']]);
  });
  it('keeps the biggest changes, in the order they happened', () => {
    const m = (itemId: string, day: string, change: number): Move => ({ courseId: 'x', itemId, title: itemId, day, change });
    expect(biggest([m('late', '2026-12-18', -3), m('tiny', '2026-12-17', 0.2), m('early', '2026-12-14', 2), m('mid', '2026-12-16', 0.6)], 2).map(x => x.itemId)).toEqual(['early', 'late']);
  });
});
