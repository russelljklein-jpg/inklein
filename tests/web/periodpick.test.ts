import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gradeDay } from '@core/dates';
import { assignments, courses, grades, periods, policies, profile, skillScores } from '../../web/src/data/store';
import { shortPeriod } from '../../web/src/views/periodpick';
import { courseGrades, gradingPeriodsOf, periodDateOf } from '../../web/src/lib/derive';

// The grade views read the page's address and saved look as they load; there is no page here.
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

const NY = 'America/New_York';
const TREE = { preset: 'custom', from: 'document', primary: 'top', nodes: [
  { key: 's1', name: 'Semester 1', weight: 100, children: [{ key: 'q1', name: 'Quarter 1', weight: 45, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 55, ref: 'Q2' }] }] };
const DATES = [{ id: '1', name: 'Q1', starts_on: '2026-09-08', ends_on: '2026-11-06' }, { id: '2', name: 'Q2', starts_on: '2026-11-07', ends_on: '2027-01-22' }];
const work = (o: object) => ({ id: 'a', course_id: 'c', source: 'classroom', title: 'Lectura', counts_for_grade: true, max_points: 100, due_at: null, due_date: null, period_key: null, category_id: null, ...o });
const score = (id: string, standard: string, level: string, o: object = {}) => ({ id, course_id: 'c', assignment_id: null, title: id, standard, level, scored_on: '2026-12-24', created_at: '2026-12-24T12:00:00Z', source: 'student', ...o });
const semester = () => courseGrades.value.get('c')!.tree!.res.year.children[0];
const quarters = () => semester().children.map(q => q.percent);

beforeEach(() => {
  profile.value = { timezone: NY } as never;
  courses.value = [{ id: 'c', name: 'Spanish' }] as never;
  policies.value = [{ course_id: 'c', method: 'skills', skill_system: 'language', periods: TREE }] as never;
  periods.value = DATES as never;
  assignments.value = []; grades.value = []; skillScores.value = [];
});

describe('the day a deadline counts for', () => {
  it('is the school day, whether the time zone is New York or an hour ahead', () => {
    const lastNight = { due_at: '2026-11-07T04:59:00Z' };   // Nov 6, 11:59 PM in New York
    expect(gradeDay(lastNight, NY)).toBe('2026-11-06');
    expect(gradeDay(lastNight, 'America/La_Paz')).toBe('2026-11-06');
    expect(gradeDay({ due_at: '2026-11-07T13:00:00Z' }, NY)).toBe('2026-11-07');
    expect(gradeDay({ due_date: '2026-11-07' }, NY)).toBe('2026-11-07');
  });
});

describe('the small tag on a score', () => {
  it('shortens a period\'s name', () => {
    expect(['Semester 1', 'Quarter 4', '2nd Quarter', 'Trimester 3', 'Exam', 'Semester 1 exam', 'New period'].map(shortPeriod)).toEqual(['S1', 'Q4', 'Q2', 'T3', 'Exam', 'S1E', 'NP']);
  });
});

describe('picking a quarter', () => {
  it('moves a typed score, and the semester follows the 45/55 weights', () => {
    skillScores.value = [score('Listening 1', 'Listening', 'AE+'), score('Writing 1', 'Writing', 'EE')] as never;
    expect(quarters()).toEqual([null, 91]);
    skillScores.value = skillScores.value.map(x => (x.id === 'Listening 1' ? { ...x, period_key: 'q1' } : x));
    expect(quarters()).toEqual([86, 96]);
    expect(semester().percent).toBeCloseTo(91.5, 6);
  });
  it('an assignment\'s pick covers its scores', () => {
    assignments.value = [work({ due_date: '2026-10-01', period_key: 'q1' })] as never;
    skillScores.value = [score('x', 'Reading', 'ME', { assignment_id: 'a' })] as never;
    expect(periodDateOf(assignments.value[0])).toBe('2026-12-24');
    expect(quarters()).toEqual([90, null]);
  });
  it('places a last-night deadline in the quarter that is ending, in a points class too', () => {
    policies.value = [{ course_id: 'c', method: 'points', periods: TREE }] as never;
    assignments.value = [work({ due_at: '2026-11-07T04:59:00Z' })] as never;
    grades.value = [{ assignment_id: 'a', state: 'graded', points_earned: 80, points_possible: 100, graded_at: '2026-11-20T12:00:00Z' }] as never;
    for (const timezone of [NY, 'America/La_Paz']) { profile.value = { timezone } as never; expect(quarters()).toEqual([80, null]); }
  });
  it('one set of school dates places work in every class, by quarter or by semester', () => {
    const y = (nodes: object[]) => ({ preset: 'custom', primary: 'top', nodes });
    profile.value = { timezone: NY, prefs: { periods: y([{ key: 's1', name: 'Semester 1', weight: 50, children: [{ key: 'q1', name: 'Quarter 1', weight: 50, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 50, ref: 'Q2' }] }]) } } as never;
    courses.value = [{ id: 'doc' }, { id: 'sem' }, { id: 'school' }] as never;
    policies.value = [{ course_id: 'doc', method: 'points', periods: TREE },
      { course_id: 'sem', method: 'points', periods: y([{ key: 's1', name: 'Semester 1', weight: 50, ref: 'S1' }, { key: 's2', name: 'Semester 2', weight: 50, ref: 'S2' }]) },
      { course_id: 'school', method: 'points', periods: null }] as never;
    periods.value = [...DATES, { id: '3', name: 'Q3', starts_on: '2027-01-25', ends_on: '2027-04-02' }, { id: '4', name: 'Q4', starts_on: '2027-04-05', ends_on: '2027-06-11' }] as never;
    assignments.value = ['doc', 'sem', 'school'].map(c => work({ id: c, course_id: c, due_date: '2026-12-01' })) as never;
    grades.value = ['doc', 'sem', 'school'].map(c => ({ assignment_id: c, state: 'graded', points_earned: 80, points_possible: 100 })) as never;
    const where = (c: string) => courseGrades.value.get(c)!.tree!.res.placements.get(c)!.key;
    expect([where('doc'), where('sem'), where('school')]).toEqual(['q2', 's1', 's1']);   // the school's even quarters count together
    for (const c of ['doc', 'sem', 'school']) expect(courseGrades.value.get(c)!.shown).toMatchObject({ percent: 80, label: 'Semester 1' });
  });
  it('with only the first two quarters\' dates in and nothing chosen, a class gets one running semester grade', () => {
    policies.value = [{ course_id: 'c', method: 'points', periods: null }] as never;
    assignments.value = [work({ id: 'a', due_date: '2026-10-01' }), work({ id: 'b', due_date: '2026-12-01' })] as never;
    grades.value = [{ assignment_id: 'a', state: 'graded', points_earned: 90, points_possible: 100 }, { assignment_id: 'b', state: 'graded', points_earned: 30, points_possible: 50 }] as never;
    expect(courseGrades.value.get('c')!.shown).toMatchObject({ percent: 80, label: 'Semester 1' });
    profile.value = { timezone: NY, prefs: { periods: { preset: 'none', nodes: [] } } } as never;
    expect(courseGrades.value.get('c')!.shown).toMatchObject({ percent: 80, label: null });   // "whole year", picked on purpose
  });
  it('offers the quarters before they have dates, and nothing in a whole-year class', () => {
    periods.value = [];
    expect(gradingPeriodsOf('c')).toMatchObject({ dated: false, options: [{ key: 'q1' }, { key: 'q2' }] });
    policies.value = [{ course_id: 'c', method: 'skills', skill_system: 'language', periods: null }] as never;
    expect(gradingPeriodsOf('c')).toBeNull();
  });
});
