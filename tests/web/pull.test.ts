import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>, none = () => undefined;
  g.location ??= { hash: '', href: 'http://localhost/', pathname: '/', search: '', hostname: 'localhost' };
  g.localStorage ??= { getItem: () => null, setItem: none, removeItem: none };
  g.addEventListener ??= none; g.matchMedia ??= () => ({ matches: false, addEventListener: none }); g.requestAnimationFrame ??= none;
  const el = () => ({ dataset: {}, style: { setProperty: none, removeProperty: none }, classList: { toggle: none, add: none, remove: none }, setAttribute: none, append: none, appendChild: none, remove: none });
  g.document ??= { addEventListener: none, documentElement: el(), head: el(), body: el(), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
});
import { assignments, courses, grades, history, periods, policies, profile, skillScores } from '../../web/src/data/store';
import { pullOf, stepFor } from '../../web/src/lib/pull';

const work = (id: string, max: number) => ({ id, course_id: 'c', source: 'classroom', title: id, counts_for_grade: true, max_points: max, due_at: null, due_date: '2026-10-20', period_key: null, category_id: null });
const grade = (id: string, earned: number | null, possible: number) => ({ assignment_id: id, state: earned == null ? 'ungraded' : 'graded', source: 'classroom', points_earned: earned, points_possible: possible, graded_at: earned == null ? null : '2026-10-24T18:00:00Z', created_at: '2026-10-24T18:00:00Z' });
beforeEach(() => {
  profile.value = { timezone: 'America/New_York' } as never;
  courses.value = [{ id: 'c', name: 'Class', created_at: '2026-10-01T15:00:00Z' }] as never;
  periods.value = []; history.value = []; skillScores.value = [];
  policies.value = [{ course_id: 'c', method: 'points', periods: null }] as never;
  assignments.value = [work('done', 100), work('quiz', 10), work('test', 100)] as never;
  grades.value = [grade('done', 80, 100), grade('quiz', null, 10), grade('test', null, 100)] as never;
});

describe('pull your grade', () => {
  it('starts on the work that counts most and finds the lowest score that gets there', () => {
    const p = pullOf('c')!;
    expect(p.first).toBe('test');
    expect(p.options.map(o => o.id)).toEqual(['quiz', 'test', 'all']);
    // 80 of 100 so far: 90% needs exactly 100 on a 100-point test, 85% needs 90.
    expect(stepFor(p.steps('test'), 85)).toMatchObject({ score: '90%', percent: 85 });
    expect(stepFor(p.steps('test'), 90)).toMatchObject({ score: '100%', percent: 90 });
  });
  it('gives the best there is when a grade is out of reach', () => {
    expect(stepFor(pullOf('c')!.steps('quiz'), 95)!.score).toBe('100%');
    expect(stepFor(pullOf('c')!.steps('quiz'), 95)!.percent).toBeCloseTo(900 / 11, 4);
  });
  it('can put the same score on everything coming up', () => { expect(stepFor(pullOf('c')!.steps('all'), 90)!.score).toBe('100%'); expect(pullOf('c')!.steps('all')[100].percent).toBeCloseTo(190 / 2.1, 4); });
  it('makes up a 100-point assignment when nothing is coming up', () => { grades.value = [grade('done', 80, 100)] as never; assignments.value = [work('done', 100)] as never; const p = pullOf('c')!; expect(p.first).toBe('next'); expect(stepFor(p.steps('next'), 90)!.score).toBe('100%'); });
  it('stays away when the grade was typed in by hand', () => { policies.value = [{ course_id: 'c', method: 'manual', manual_percent: 90, periods: null }] as never; expect(pullOf('c')).toBeNull(); });
  it('does nothing with no steps', () => { expect(stepFor([], 90)).toBeNull(); });
});
