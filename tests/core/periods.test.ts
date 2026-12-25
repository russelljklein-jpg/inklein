import { describe, expect, it } from 'vitest';
import { calculate, DEFAULT_SCALE, type Item, type Policy } from '../../supabase/functions/_shared/core/grades';
import { calculateTree, cleanTree, findNode, nodesUpFrom, place, presetTree, shownLevel, spanOf, treeWarnings, type PeriodTree, type SchoolPeriod } from '../../supabase/functions/_shared/core/periods';

const SCHOOL: SchoolPeriod[] = [
  { name: 'Q1', starts_on: '2026-09-08', ends_on: '2026-11-06' },
  { name: 'Q2', starts_on: '2026-11-09', ends_on: '2027-01-22' },
  { name: 'Q3', starts_on: '2027-01-25', ends_on: '2027-04-02' },
  { name: 'Q4', starts_on: '2027-04-05', ends_on: '2027-06-11' },
];
const points: Policy = { method: 'points', categoryAverage: 'points', missingPolicy: 'exclude', scale: DEFAULT_SCALE, roundTo: null, categories: [] };
const weighted: Policy = {
  method: 'weighted', categoryAverage: 'points', missingPolicy: 'exclude', scale: DEFAULT_SCALE, roundTo: null,
  categories: [{ id: 'T', name: 'Tests', weight: 60, dropLowest: 0, isExtraCredit: false }, { id: 'H', name: 'Homework', weight: 40, dropLowest: 0, isExtraCredit: false }],
};
const g = (id: string, date: string | null, earned: number, possible: number, categoryId: string | null = null, title = id): Item =>
  ({ id, title, categoryId, date, state: 'graded', earned, possible });

/** The example in the roadmap: S1 = Q1 45% + Q2 55%, S2 = Q3 45% + Q4 55%, year = S1 45% + S2 55%. */
const roadmap = (): PeriodTree => ({ preset: 'custom', primary: 'top', nodes: [
  { key: 's1', name: 'Semester 1', weight: 45, children: [{ key: 'q1', name: 'Quarter 1', weight: 45, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 55, ref: 'Q2' }] },
  { key: 's2', name: 'Semester 2', weight: 55, children: [{ key: 'q3', name: 'Quarter 3', weight: 45, ref: 'Q3' }, { key: 'q4', name: 'Quarter 4', weight: 55, ref: 'Q4' }] },
] });

describe('placing work in grading periods', () => {
  it('uses the school period dates, and a choice beats the date', () => {
    const t = roadmap();
    expect(spanOf(t.nodes[0].children![0], SCHOOL)).toEqual({ start: '2026-09-08', end: '2026-11-06' });
    expect(place({ title: 'Lab', date: '2026-10-01T12:00:00Z' }, null, t, SCHOOL)).toMatchObject({ key: 'q1', how: 'date' });
    expect(place({ title: 'Lab', date: '2026-11-09' }, null, t, SCHOOL)).toMatchObject({ key: 'q2', how: 'date' });
    expect(place({ title: 'Lab', date: '2026-10-01' }, 'q3', t, SCHOOL)).toMatchObject({ key: 'q3', how: 'chosen' });
  });
  it('never guesses a period for work with no date or a date outside every period', () => {
    const t = roadmap();
    expect(place({ title: 'Essay', date: null }, null, t, SCHOOL)).toMatchObject({ key: null, how: 'none' });
    expect(place({ title: 'Essay', date: '2026-07-01' }, null, t, SCHOOL)).toMatchObject({ key: null, how: 'none' });
    expect(place({ title: 'Essay', date: '2026-07-01' }, 'nope', t, SCHOOL).key).toBe(null);   // a stale choice is ignored
  });
  it('puts work due between two periods in the next one, never leaving it out', () => {
    const t = roadmap();
    expect(place({ title: 'Lab', date: '2026-11-08' }, null, t, SCHOOL)).toMatchObject({ key: 'q2', how: 'date' });   // the Sunday after Q1 ends
    expect(place({ title: 'Lab', date: '2027-04-03' }, null, t, SCHOOL)).toMatchObject({ key: 'q4', how: 'date' });
    expect(place({ title: 'Lab', date: '2027-06-20' }, null, t, SCHOOL).key).toBe(null);   // after the year ends
  });
  it('sends a semester exam to the exam part, even when it lands a few days after the last quarter', () => {
    const t: PeriodTree = { preset: 'custom', nodes: [{ key: 's1', name: 'Semester 1', weight: 50, children: [
      { key: 'q1', name: 'Quarter 1', weight: 40, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 40, ref: 'Q2' }, { key: 's1x', name: 'Midterm exam', weight: 20, exam: true }] }] };
    expect(place({ title: 'Semester 1 Final Exam', date: '2027-01-25' }, null, t, SCHOOL)).toMatchObject({ key: 's1x', how: 'exam' });
    expect(place({ title: 'Unit 3 test', date: '2026-12-01' }, null, t, SCHOOL)).toMatchObject({ key: 'q2', how: 'date' });
  });
});

describe('grades at every level', () => {
  it('works the roadmap example by hand', () => {
    // Q1 18/20 = 90%, Q2 95/100 = 95%, Q3 40/50 = 80%, Q4 nothing yet.
    const items = [g('a', '2026-10-01', 18, 20), g('b', '2026-12-01', 95, 100), g('c', '2027-02-01', 40, 50)];
    const r = calculateTree(points, items, roadmap(), SCHOOL, '2027-02-10');
    const s1 = findNode(r.year, 's1')!, s2 = findNode(r.year, 's2')!;
    expect(findNode(r.year, 'q1')!.percent).toBeCloseTo(90, 9);
    expect(findNode(r.year, 'q2')!.percent).toBeCloseTo(95, 9);
    // S1 = 90 × .45 + 95 × .55 = 40.5 + 52.25 = 92.75
    expect(s1.percent).toBeCloseTo(92.75, 9);
    // S2: Q4 has no grades, so Q3 is all of it for now: 80
    expect(s2.percent).toBeCloseTo(80, 9);
    expect(s2.explanation.join(' ')).toMatch(/Quarter 4 has no grades yet/);
    // Year = 92.75 × .45 + 80 × .55 = 41.7375 + 44 = 85.7375
    expect(r.year.percent).toBeCloseTo(85.7375, 9);
    expect(r.year.letter).toBe('B');
    expect(r.year.explanation[0]).toBe('The year = Semester 1 92.75% × 45% + Semester 2 80% × 55% = 85.74%.');
    // Today (Feb 10) is in Semester 2: that's what the class shows first.
    expect(r.primary.key).toBe('s2');
  });
  it('a quarter uses the class categories over just its own work', () => {
    // Q1: tests 80/100 (80%), homework 10/10 (100%) → 80×.6 + 100×.4 = 88. Q2: test 90/100 only → tests carry it: 90.
    const items = [g('t1', '2026-10-01', 80, 100, 'T'), g('h1', '2026-10-02', 10, 10, 'H'), g('t2', '2026-12-01', 90, 100, 'T')];
    const r = calculateTree(weighted, items, roadmap(), SCHOOL, '2026-12-05');
    expect(findNode(r.year, 'q1')!.percent).toBeCloseTo(88, 9);
    expect(findNode(r.year, 'q2')!.percent).toBeCloseTo(90, 9);
    expect(findNode(r.year, 's1')!.percent).toBeCloseTo(88 * 0.45 + 90 * 0.55, 9);   // 89.1
    // The quarter's own result keeps the full category explanation.
    expect(findNode(r.year, 'q1')!.result!.explanation.join(' ')).toMatch(/Homework/);
    expect(findNode(r.year, 'q2')!.result!.explanation.join(' ')).toMatch(/100% of the categories that have grades so far/);
  });
  it('the year over quarters matches the flat calculation when every quarter weighs the same and holds the same points', () => {
    const items = [g('a', '2026-10-01', 9, 10), g('b', '2026-12-01', 8, 10), g('c', '2027-02-01', 7, 10), g('d', '2027-05-01', 10, 10)];
    const r = calculateTree(points, items, presetTree('quarters'), SCHOOL, '2027-06-01');
    expect(r.year.percent).toBeCloseTo(calculate(points, items).percent!, 9);   // 85
  });
  it('unweighted parts share equally, and parts without a weight share what is left', () => {
    const items = [g('a', '2026-10-01', 9, 10), g('b', '2026-12-01', 6, 10)];
    const even: PeriodTree = { preset: 'custom', nodes: [{ key: 'q1', name: 'Quarter 1', weight: null, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: null, ref: 'Q2' }] };
    expect(calculateTree(points, items, even, SCHOOL, '2026-12-05').year.percent).toBeCloseTo(75, 9);
    const mixed: PeriodTree = { preset: 'custom', nodes: [{ key: 'q1', name: 'Quarter 1', weight: 70, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: null, ref: 'Q2' }] };
    expect(calculateTree(points, items, mixed, SCHOOL, '2026-12-05').year.percent).toBeCloseTo(90 * 0.7 + 60 * 0.3, 9);
  });
  it('excused, missing and ungraded work follow the class policy inside each quarter', () => {
    const items: Item[] = [g('a', '2026-10-01', 8, 10),
      { id: 'm', title: 'Missing lab', categoryId: null, date: '2026-10-05', state: 'missing', earned: null, possible: 10 },
      { id: 'x', title: 'Excused quiz', categoryId: null, date: '2026-10-06', state: 'exempt', earned: null, possible: 10 },
      { id: 'u', title: 'Not graded yet', categoryId: null, date: '2026-10-07', state: 'ungraded', earned: null, possible: 10 }];
    expect(findNode(calculateTree({ ...points, missingPolicy: 'exclude' }, items, roadmap(), SCHOOL, '2026-10-10').year, 'q1')!.percent).toBeCloseTo(80, 9);
    expect(findNode(calculateTree({ ...points, missingPolicy: 'zero' }, items, roadmap(), SCHOOL, '2026-10-10').year, 'q1')!.percent).toBeCloseTo(40, 9);
  });
  it('lists graded work no period can take instead of counting it somewhere', () => {
    const items = [g('a', '2026-10-01', 9, 10), g('late', '2026-07-15', 0, 10), g('nodate', null, 5, 10)];
    const r = calculateTree(points, items, roadmap(), SCHOOL, '2026-10-10');
    expect(r.unplaced.map(u => u.id).sort()).toEqual(['late', 'nodate']);
    expect(r.year.percent).toBeCloseTo(90, 9);
  });
  it('a what-if score is marked as hypothetical all the way up', () => {
    const items: Item[] = [g('a', '2026-10-01', 9, 10), { ...g('w', '2026-12-01', 10, 10), hypothetical: true }];
    const r = calculateTree(points, items, roadmap(), SCHOOL, '2026-12-05');
    expect(r.year.hasHypothetical).toBe(true);
    expect(findNode(r.year, 'q1')!.hasHypothetical).toBe(false);
  });
  it('a what-if score counts in the picked quarter, whatever its date, and moves the grades above it', () => {
    const real = [g('a', '2026-10-01', 9, 10), g('b', '2026-12-01', 8, 10)];
    const items: Item[] = [...real, { ...g('w', '2026-12-05', 7, 10), hypothetical: true }];
    const was = calculateTree(points, real, roadmap(), SCHOOL, '2026-12-05'), r = calculateTree(points, items, roadmap(), SCHOOL, '2026-12-05', new Map([['w', 'q1']]));
    const up = nodesUpFrom(r.year, 'q1');
    expect(up.map(n => n.key)).toEqual(['q1', 's1', 'year']);
    expect(up[0].percent).toBeCloseTo(80, 9);
    expect(findNode(r.year, 'q2')!.percent).toBeCloseTo(findNode(was.year, 'q2')!.percent!, 9);
    expect(up[1].percent!).toBeLessThan(findNode(was.year, 's1')!.percent!);
    expect(nodesUpFrom(r.year, 'nope')).toEqual([]);
  });
  it('the what-if headline is the level the class shows', () => {
    const up = nodesUpFrom(calculateTree(points, [g('a', '2026-10-01', 9, 10)], roadmap(), SCHOOL, '2026-10-05').year, 'q3');
    expect([shownLevel(up, 'top').key, shownLevel(up, 'leaf').key, shownLevel(up, 'year').key, shownLevel(up, undefined).key]).toEqual(['s2', 'q3', 'year', 's2']);
    const flat = nodesUpFrom(calculateTree(points, [], buildTree('semesters'), SCHOOL, '2026-10-05').year, 's2');
    expect(shownLevel(flat, 'top').key).toBe('s2');
  });
  it('primary can be the current quarter or the year', () => {
    const items = [g('a', '2026-10-01', 9, 10), g('b', '2026-12-01', 6, 10)];
    expect(calculateTree(points, items, { ...roadmap(), primary: 'leaf' }, SCHOOL, '2026-12-05').primary.key).toBe('q2');
    expect(calculateTree(points, items, { ...roadmap(), primary: 'year' }, SCHOOL, '2026-12-05').primary.key).toBe('year');
  });
});

describe('stored trees', () => {
  it('cleans what comes from the database and rejects junk', () => {
    expect(cleanTree(null)).toBe(null);
    const t = cleanTree({ preset: 'semesters-quarters', nodes: [{ key: 's1', name: 'Semester 1', weight: 150, children: [{ key: 'q1', name: 'Q1', weight: 50, start: '2026-09-01', end: 'bad' }, { key: 'q1', name: 'Dupe', weight: 50 }] }, { name: 'no key' }] })!;
    expect(t.nodes).toHaveLength(1);
    expect(t.nodes[0].weight).toBe(null);                // 150 isn't a percent
    expect(t.nodes[0].children).toHaveLength(1);          // duplicate key dropped
    expect(t.nodes[0].children![0].end).toBeUndefined();  // bad date dropped
  });
  it('warns about weights that don\'t add up, missing dates and overlaps', () => {
    const t: PeriodTree = { preset: 'custom', nodes: [{ key: 'a', name: 'Quarter 1', weight: 40, start: '2026-09-01', end: '2026-11-10' }, { key: 'b', name: 'Quarter 2', weight: 40, start: '2026-11-01', end: '2027-01-20' }, { key: 'c', name: 'Quarter 3', weight: 10, ref: 'Q9' }] };
    const w = treeWarnings(t, SCHOOL).join(' ');
    expect(w).toMatch(/add up to 90%/);
    expect(w).toMatch(/Quarter 3 has no dates/);
    expect(w).toMatch(/Quarter 1 and Quarter 2 overlap/);
  });
});

import { buildTree, refKey, shapeOf, spanOf as spanOf2, calculateTree as calc2 } from '../../supabase/functions/_shared/core/periods';
import { normalizePeriods } from '../../supabase/functions/_shared/core/coursedocs';

describe('semester and quarter weighting, set up by hand or by a document', () => {
  it('matches school periods by any common name', () => {
    expect(['Q1', 'Quarter 1', '1st Quarter', 'MP 1', 'Marking Period 1', 'first quarter'].map(refKey)).toEqual(Array(6).fill('q1'));
    expect(['S2', 'Semester 2', 'Sem 2', 'Spring Semester', '2nd semester'].map(refKey)).toEqual(Array(5).fill('s2'));
    expect(refKey('Winter Break')).toBe('winter break');
  });
  it('a semester the school doesn\'t list spans its two quarters', () => {
    const school = [{ name: 'Quarter 1', starts_on: '2026-09-09', ends_on: '2026-11-06' }, { name: 'Quarter 2', starts_on: '2026-11-09', ends_on: '2027-01-29' }];
    expect(spanOf2({ key: 's1w', name: 'Semester 1 work', weight: 80, ref: 'S1' }, school)).toEqual({ start: '2026-09-09', end: '2027-01-29' });
    expect(spanOf2({ key: 'q1', name: 'Quarter 1', weight: 50, ref: 'Q1' }, school)).toEqual({ start: '2026-09-09', end: '2026-11-06' });
    expect(spanOf2({ key: 'q3', name: 'Quarter 3', weight: 50, ref: 'Q3', start: '2027-02-01', end: '2027-04-09' }, school)).toEqual({ start: '2027-02-01', end: '2027-04-09' });
  });
  it('builds the usual shapes, with an exam in each semester when asked, and recognises them again', () => {
    const t = buildTree('semesters-quarters', { exam: 20 });
    expect(t.nodes[0].children!.map(c => [c.key, c.weight, !!c.exam])).toEqual([['q1', 40, false], ['q2', 40, false], ['s1x', 20, true]]);
    expect(shapeOf(t)).toEqual({ shape: 'semesters-quarters', exam: 20 });
    expect(shapeOf(buildTree('semesters', { exam: 25 }))).toEqual({ shape: 'semesters', exam: 25 });
    expect(shapeOf(buildTree('quarters'))).toEqual({ shape: 'quarters', exam: null });
    expect(shapeOf(buildTree('semesters'))).toEqual({ shape: 'semesters', exam: null });
    expect(shapeOf(null)).toEqual({ shape: 'none', exam: null });
  });
  it('a semester grade of 80% work and a 20% exam, from what a document says', () => {
    const nodes = normalizePeriods([{ name: 'Semester work', weight: 80, partOf: 'Semester' }, { name: 'Final exam', weight: 20, partOf: 'Semester' }])!;
    expect(nodes.map(n => n.children!.map(c => [c.key, c.weight, c.ref ?? null]))).toEqual([[['s1w', 80, 'S1'], ['s1x', 20, null]], [['s2w', 80, 'S2'], ['s2x', 20, null]]]);
    const school = [{ name: 'Q1', starts_on: '2026-09-09', ends_on: '2026-11-06' }, { name: 'Q2', starts_on: '2026-11-09', ends_on: '2027-01-29' }];
    const items = [g('a', '2026-10-01', 90, 100, null, 'Unit 1 test'), g('b', '2027-01-26', 70, 100, null, 'Semester 1 final exam')];
    const r = calc2(points, items, { preset: 'custom', nodes }, school, '2027-01-28');
    expect(r.year.children[0].percent).toBeCloseTo(86, 5);   // 90 × 80% + 70 × 20%
  });
});

import { calculateTreeWith } from '../../supabase/functions/_shared/core/periods';
import { SKILL_SYSTEMS, skillGrade } from '../../supabase/functions/_shared/core/skills';

describe('grading periods in a standards-based class', () => {
  it('grades each quarter on the standards scored in it, then weights them (Semester 1 = Q1 45%, Q2 55%)', () => {
    const sys = SKILL_SYSTEMS.language;
    const [a, b] = sys.standards;
    const sc = (id: string, standard: string, level: string, date: string) => ({ id, standard, level, title: 'Assessment', date, assignmentId: null });
    const scores = [sc('1', a, 'Meeting', '2026-10-01'), sc('2', b, 'Approaches', '2026-10-15'), sc('3', a, 'Exceeding', '2026-12-01'), sc('4', b, 'Exceeding', '2026-12-03')];
    const tree = { preset: 'custom' as const, primary: 'top' as const, nodes: [{ key: 's1', name: 'Semester 1', weight: 50, children: [
      { key: 'q1', name: 'Quarter 1', weight: 45, ref: 'Q1' }, { key: 'q2', name: 'Quarter 2', weight: 55, ref: 'Q2' }] },
      { key: 's2', name: 'Semester 2', weight: 50, children: [{ key: 'q3', name: 'Quarter 3', weight: 50, ref: 'Q3' }, { key: 'q4', name: 'Quarter 4', weight: 50, ref: 'Q4' }] }] };
    const school = [{ name: 'Q1', starts_on: '2026-09-09', ends_on: '2026-11-06' }, { name: 'Q2', starts_on: '2026-11-09', ends_on: '2027-01-29' }];
    const r = calculateTreeWith(scores, () => true, es => { const x = skillGrade(sys, es, points.scale); return { percent: x.percent, letter: x.letter, result: null, explanation: x.explanation, graded: es.length, hasHypothetical: false }; },
      points, tree, school, '2026-12-09');
    const q1 = (90 + 80) / 2, q2 = 96;
    expect(r.primary.key).toBe('s1');
    expect(r.primary.percent).toBeCloseTo(q1 * 0.45 + q2 * 0.55, 6);
  });
});

import { countsTogether, foldTogether, schoolDefault, withTogether } from '../../supabase/functions/_shared/core/periods';

describe('quarters that count together, or each on its own', () => {
  const even = () => buildTree('semesters-quarters');
  // Q1: 90 of 100. Q2: 20 of 40, then 10 of 10.
  const items = [g('a', '2026-10-01', 90, 100), g('b', '2026-11-20', 20, 40), g('c', '2026-12-01', 10, 10)];
  const s1 = (t: PeriodTree) => calculateTree(points, items, foldTogether(t, SCHOOL), SCHOOL, '2026-12-09').year.children[0].percent;
  it('averages the quarter grades when each is graded on its own', () => {
    expect(s1(withTogether(even(), false))).toBeCloseTo((90 + 60) / 2, 6);
  });
  it('is one running semester grade when they count together', () => {
    expect(s1(withTogether(even(), true))).toBeCloseTo(120 / 150 * 100, 6);
  });
  it('keeps the exam beside the semester\'s work', () => {
    const t = foldTogether(withTogether(buildTree('semesters-quarters', { exam: 20 }), true), SCHOOL);
    expect(t.nodes[0].children!.map(c => [c.key, c.weight, !!c.exam])).toEqual([['s1w', 80, false], ['s1x', 20, true]]);
    const r = calculateTree(points, [...items, g('x', '2027-01-20', 50, 100, null, 'Semester 1 final exam')], t, SCHOOL, '2027-01-21');
    expect(r.year.children[0].percent).toBeCloseTo(80 * 0.8 + 50 * 0.2, 6);
  });
  it('work put in a quarter by hand stays in its semester', () => {
    const t = foldTogether(withTogether(even(), true), SCHOOL);
    expect(place({ title: 'Lab', date: '2026-10-01' }, 'q3', t, SCHOOL)).toMatchObject({ key: 's2', how: 'chosen' });
  });
  it('uses dates typed on the quarters, and none when only one quarter has them', () => {
    const t = withTogether(even(), true);
    const [q1, q2] = t.nodes[0].children!;
    q1.start = '2026-09-10'; q1.end = '2026-11-10';
    expect(spanOf(foldTogether(t, []).nodes[0], [])).toBeNull();
    q2.start = '2026-11-11'; q2.end = '2027-01-20';
    expect(spanOf(foldTogether(t, []).nodes[0], [])).toEqual({ start: '2026-09-10', end: '2027-01-20' });
  });
  it('defaults to together, except when quarters were weighted differently or it was chosen', () => {
    expect(countsTogether(schoolDefault(even()))).toBe(true);
    expect(countsTogether(schoolDefault(roadmap()))).toBe(false);
    expect(countsTogether(schoolDefault(withTogether(even(), false)))).toBe(false);
    expect(countsTogether(buildTree('quarters'))).toBeNull();
  });
  it('is kept when saved', () => {
    expect(countsTogether(cleanTree(JSON.parse(JSON.stringify(withTogether(even(), true)))))).toBe(true);
  });
});
