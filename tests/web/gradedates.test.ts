import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gradeDates, type GradeRow } from '../../web/src/lib/gradedates';
import { assignments, courses, grades, history, periods, policies, profile, skillScores } from '../../web/src/data/store';
import { courseGrades, courseTimeline } from '../../web/src/lib/derive';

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

const NY = 'America/New_York', JOINED = '2026-12-01T15:00:00Z';
const row = (id: string, o: Partial<GradeRow>): GradeRow => ({ id, source: 'classroom', graded: null, due: null, learned: JOINED, ...o });
const place = (...rows: GradeRow[]) => Object.fromEntries([...gradeDates(rows, JOINED, NY)].map(([k, v]) => [k, [v.at.slice(0, 10), v.how, !!v.until]]));

describe('where a grade goes on the chart', () => {
  it("uses Classroom's own date for a grade from before Inklein, marked as worked out", () => {
    expect(place(row('a', { graded: '2026-10-05T18:00:00Z', due: '2026-10-01' }))).toEqual({ a: ['2026-10-05', 'graded', true] });
  });
  it('records a grade that arrives while Inklein is syncing', () => {
    expect(place(row('a', { graded: '2026-12-10T18:00:00Z', due: '2026-12-08', learned: '2026-12-10T19:00:00Z' }))).toEqual({ a: ['2026-12-10', 'graded', false] });
  });
  it('uses due dates when a whole class was returned on one day', () => {
    const today = { graded: '2026-12-24T18:00:00Z', learned: '2026-12-24T19:00:00Z' };
    expect(place(row('a', { ...today, due: '2026-09-15' }), row('b', { ...today, due: '2026-10-20' }), row('c', { ...today, due: '2026-12-22' })))
      .toEqual({ a: ['2026-09-15', 'due', true], b: ['2026-10-20', 'due', true], c: ['2026-12-22', 'due', false] });
  });
  it('believes three grades returned together for work from the same week', () => {
    const r = { graded: '2026-10-09T18:00:00Z' };
    expect(Object.values(place(row('a', { ...r, due: '2026-10-05' }), row('b', { ...r, due: '2026-10-06' }), row('c', { ...r, due: '2026-10-07' }))).map(x => x[1])).toEqual(['graded', 'graded', 'graded']);
  });
  it('puts a typed or old gradebook score on its due date, and one with no date on the day it was added', () => {
    const typed = '2026-12-24T12:00:00Z';
    expect(place(row('t', { source: 'student', due: '2026-10-01', learned: typed }), row('g', { source: 'gradebook', graded: typed, due: '2026-10-02', learned: typed }), row('n', { source: 'student', learned: typed }), row('x', { learned: null })))
      .toEqual({ t: ['2026-10-01', 'due', true], g: ['2026-10-02', 'due', true], n: ['2026-12-24', 'added', false] });
  });
  it('counts scores with no date from the start when they were copied in together, so the line has no false jump', () => {
    const typed = '2026-12-24T12:00:00Z', loose = ['x', 'y', 'z'].map(id => row(id, { source: 'gradebook', learned: typed }));
    const at = gradeDates([row('a', { graded: '2026-10-05T18:00:00Z' }), ...loose], JOINED, NY);
    expect(['x', 'y', 'z'].map(id => [at.get(id)!.at, at.get(id)!.how, at.get(id)!.until])).toEqual(Array(3).fill(['2026-10-05T17:59:00.000Z', 'undated', '2026-12-24T12:00:00.000Z']));
    // With nothing dated to go before, they stay on the day they came in.
    expect(place(...loose)).toEqual({ x: ['2026-12-24', 'undated', false], y: ['2026-12-24', 'undated', false], z: ['2026-12-24', 'undated', false] });
    // One that came with the class itself counts from the start too; one typed later is that day's news.
    expect(place(row('a', { graded: '2026-10-05T18:00:00Z' }), row('n', { learned: '2026-12-02T12:00:00Z' }), row('m', { learned: typed })).n[1]).toBe('undated');
    expect(place(row('a', { graded: '2026-10-05T18:00:00Z' }), row('m', { learned: typed })).m).toEqual(['2026-12-24', 'added', false]);
  });
  it('never puts a grade after the day it was in', () => {
    expect(place(row('t', { source: 'student', due: '2027-01-15', learned: '2026-12-24T12:00:00Z' }))).toEqual({ t: ['2026-12-24', 'due', false] });
  });
});

describe('a class over time', () => {
  const work = (id: string, due: string) => ({ id, course_id: 'c', source: 'classroom', title: id, counts_for_grade: true, max_points: 100, due_at: null, due_date: due, period_key: null, category_id: null });
  beforeEach(() => {
    profile.value = { timezone: NY } as never;
    courses.value = [{ id: 'c', name: 'Class', created_at: JOINED }] as never;
    periods.value = []; history.value = []; grades.value = []; skillScores.value = [];
    assignments.value = [work('one', '2026-09-20'), work('two', '2026-10-20')] as never;
  });
  it('starts with the first grade of the year, not the day the app was added', () => {
    policies.value = [{ course_id: 'c', method: 'points', periods: null }] as never;
    grades.value = [['one', 90, '2026-09-22T18:00:00Z'], ['two', 70, '2026-10-24T18:00:00Z']].map(([a, e, at]) => ({ assignment_id: a, state: 'graded', source: 'classroom', points_earned: e, points_possible: 100, graded_at: at, created_at: JOINED })) as never;
    // 90, then 160/200 = 80
    expect(courseTimeline('c').map(p => [p.at.slice(0, 10), p.percent, !!p.until])).toEqual([['2026-09-22', 90, true], ['2026-10-24', 80, true]]);
  });
  it('rebuilds a standards class from its due dates, one point per piece of work', () => {
    policies.value = [{ course_id: 'c', method: 'skills', skill_system: 'language', periods: null }] as never;
    const typed = { course_id: 'c', scored_on: '2026-12-24', created_at: '2026-12-24T17:00:00Z', source: 'student' };
    skillScores.value = [{ ...typed, id: 'x', assignment_id: 'two', title: 'two', standard: 'Listening', level: 'AE+' }, { ...typed, id: 'y', assignment_id: 'one', title: 'one', standard: 'Writing', level: 'EE' }, { ...typed, id: 'z', assignment_id: 'one', title: 'one', standard: 'Reading', level: 'EE' }] as never;
    const t = courseTimeline('c');
    expect(t.map(p => [p.title, p.at.slice(0, 10), p.how])).toEqual([['one', '2026-09-20', 'due'], ['two', '2026-10-20', 'due']]);
    expect(t[1].percent).toBe(courseGrades.value.get('c')!.shown.percent);
  });
});
