import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { combineGrading, deptSystemOf, uncountedKinds, gradingSig, localPeriods, mentionsPeriodWeights, localGrading, localWork, normalizeGrading, normalizePeriods, normalizeWork, pickGrading, planWork, rankTitle, signals, unitOfTitle, withListedWork, workKey,
  type ExistingWork, type Grading } from '../../supabase/functions/_shared/core/coursedocs';

const fixture = (n: string) => readFileSync(new URL(`../server/fixtures/${n}`, import.meta.url), 'utf8');

describe('which documents matter', () => {
  it('course expectations rank first for grading; unit syllabi and homework calendars for work', () => {
    const r = (t: string) => rankTitle(t, 'US History');
    expect(r('2026-2027 Course Expectations').grading).toBeGreaterThan(r('Syllabus').grading);
    expect(r('Syllabus').grading).toBeGreaterThan(r('Unit 1 Syllabus').grading);
    expect(r('Unit 1 Syllabus').work).toBeGreaterThan(r('Course Expectations').work);
    expect(r('Nightly HW calendar').work).toBeGreaterThan(50);
    expect(r('Unit 2 Overview').work).toBeGreaterThan(50);
    expect(r('Grading Policies').grading).toBeGreaterThan(80);
    expect(r('Chapter 3 notes').grading).toBeLessThan(0);
  });
  it('reads what a document is good for from its words', () => {
    expect(signals(fixture('at-nyc-course-expectations.txt')).grading).toBeGreaterThan(20);
    expect(signals(fixture('unit-1-syllabus.txt')).work).toBeGreaterThan(20);
    expect(signals('Welcome to class! Be kind.').work).toBe(0);
  });
});

describe('grading periods, read without AI', () => {
  const shape = (t: string) => localPeriods(t)?.map(n => [n.key, n.weight, n.children?.map(c => [c.key, c.weight]) ?? null]) ?? null;
  it('a semester rule on one line', () => {
    expect(shape('Grading\nTests 50%\nHomework 50%\nSemester grade: Quarter 1 40%, Quarter 2 40%, Semester exam 20%.')).toEqual([
      ['s1', 50, [['q1', 40], ['q2', 40], ['s1x', 20]]], ['s2', 50, [['q3', 40], ['q4', 40], ['s2x', 20]]]]);
  });
  it('a heading with the parts under it, and the year split by semesters', () => {
    expect(shape('How your semester grade is calculated\nQ1 – 45%\nQ2 – 45%\nFinal exam – 10%\n\nYear grade: Semester 1 40%, Semester 2 60%')).toEqual([
      ['s1', 40, [['q1', 45], ['q2', 45], ['s1x', 10]]], ['s2', 60, [['q3', 45], ['q4', 45], ['s2x', 10]]]]);
  });
  it('four quarters and a final make the year', () => {
    expect(shape('Final grade: Q1 20%, Q2 20%, Q3 20%, Q4 20%, Final exam 20%')).toEqual([['q1', 20, null], ['q2', 20, null], ['q3', 20, null], ['q4', 20, null], ['yx', 20, null]]);
  });
  it('percentage first, one rule per semester (World Language)', () => {
    const t = 'Grade Breakdown\nQuarter Grade = 25% Reading Avg / 25% Writing Avg / 25% Listening Avg / 25% Speaking Avg\n' +
      'First Semester Grade = 45% 1st Quarter Avg / 55% 2nd Quarter Avg\nSecond Semester Grade = 50% 3rd Quarter Avg / 50% 4th Quarter Avg\n' +
      'Final Grade = 45% 1st Semester Avg / 55% 2nd Semester Avg';
    expect(shape(t)).toEqual([['s1', 45, [['q1', 45], ['q2', 55]]], ['s2', 55, [['q3', 50], ['q4', 50]]]]);
    expect(shape('Year grade = 50% of Semester 1 / 50% of Semester 2')).toEqual([['s1', 50, null], ['s2', 50, null]]);
    expect(deptSystemOf(null, t + '\nListening, Writing, Speaking and Reading are each scored on the department scale.', 'B-Band AT Spanish Lit')).toBe('language');
  });
  it('work a document says doesn\'t count', () => {
    expect(uncountedKinds('Though homework assignments do not count toward your average, they are an invaluable part of the learning process.')).toEqual(['homework']);
    expect(uncountedKinds('There is no participation component to your grade.')).toEqual(['participation']);
    expect(uncountedKinds('Homework is not graded.')).toEqual(['homework']);
    expect(uncountedKinds('Late homework will not be accepted.\nHomework 20%')).toEqual([]);
  });
  it('leaves category lists and half rules alone', () => {
    expect(localPeriods('Tests 40%\nQuizzes 20%\nHomework 20%\nFinal exam 20%')).toBeNull();
    expect(localPeriods('Quarter 1 counts 40% of the semester.')).toBeNull();
    expect(mentionsPeriodWeights('Quarter 1 counts 40% of the semester.')).toBe(true);
    expect(mentionsPeriodWeights('Tests 50%, Homework 50%')).toBe(false);
  });
});

describe('department standards', () => {
  const sf = normalizeGrading({ isGradingDocument: true, method: 'standards', categories: [{ name: 'Summative assessments', multiplier: 2 }, { name: 'Formative assessments', multiplier: 1 }], items: [] })!;
  const weightedSf = normalizeGrading({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Summative', weight: 80 }, { name: 'Formative', weight: 20 }], items: [] })!;
  const tests = normalizeGrading({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Tests', weight: 60 }, { name: 'Labs', weight: 40 }], items: [] })!;
  it('a biology class described as summative and formative is graded on the Biology department\'s standards', () => {
    expect(deptSystemOf(sf, null, 'AP Biology')).toBe('bio');
    expect(deptSystemOf(weightedSf, null, 'Biology 9')).toBe('bio');
    expect(deptSystemOf(tests, null, 'Biology')).toBeNull();                 // real weights: a weighted class
    expect(deptSystemOf(sf, null, 'Chemistry')).toBeNull();                  // only biology, unless the document names the standards
    expect(deptSystemOf(null, 'We assess Collaboration, Problem Solving, Investigation and Data Analysis on a 1-4 scale.', 'Chemistry')).toBe('bio');
    expect(deptSystemOf(sf, null, 'US History')).toBeNull();
  });
  it('a language class described as summative and formative uses the World Language system', () => {
    expect(deptSystemOf(sf, null, 'Spanish III')).toBe('language');
    expect(deptSystemOf(null, 'Listening, Speaking, Reading and Writing are each scored.', 'AT Spanish Literature')).toBe('language');
  });
  it('fingerprints a department setup by its system', () => {
    expect(gradingSig({ ...sf, system: 'bio' })).toBe('skills:bio');
  });
});

describe('System A: grading', () => {
  it('reads the real AT NYC course expectations without AI', () => {
    const g = localGrading(fixture('at-nyc-course-expectations.txt'))!;
    expect(g.method).toBe('weighted');
    expect(g.categories.map(c => [c.name, c.weight])).toEqual([['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]]);
  });
  it('picks course expectations over a syllabus when both have a complete answer', () => {
    const good = (n: number): Grading => ({ method: 'weighted', categories: [{ name: 'Tests', weight: n, multiplier: null, dropLowest: 0, extraCredit: false, terms: [] }, { name: 'HW', weight: 100 - n, multiplier: null, dropLowest: 0, extraCredit: false, terms: [] }], scale: null, missing: 'unknown', periods: null, notes: [], confidence: 0.9, evidence: [] });
    const half = { ...good(60), confidence: 0.5 };
    const pick = pickGrading([
      { docId: 'syl', title: 'Syllabus', rank: rankTitle('Syllabus').grading, postedAt: '2026-09-10', grading: good(70) },
      { docId: 'exp', title: 'Course Expectations', rank: rankTitle('Course Expectations').grading, postedAt: '2026-09-01', grading: good(60) },
      { docId: 'bad', title: 'Grading policy draft', rank: 200, postedAt: '2026-09-12', grading: half },
    ]);
    expect(pick?.docId).toBe('exp');
  });
  it('an incomplete AI answer gives way to an exact local one, keeping the AI\'s scale', () => {
    const ai = normalizeGrading({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Tests', weight: 50 }, { name: 'Labs', weight: null }], scale: [{ letter: 'A', min: 93 }, { letter: 'B', min: 85 }, { letter: 'C', min: 75 }], items: [] })!;
    expect(ai.confidence).toBeLessThan(0.8);
    const local = localGrading('Tests 50%\nLabs 30%\nHomework 20%')!;
    const g = combineGrading(ai, local)!;
    expect(g.categories.map(c => c.weight)).toEqual([50, 30, 20]);
    expect(g.scale?.[0]).toEqual({ letter: 'A', min: 93 });
  });
  it('turns described grading periods into a period tree', () => {
    const t = normalizePeriods([{ name: 'Quarter 1', weight: 40, partOf: 'Semester' }, { name: 'Quarter 2', weight: 40, partOf: 'Semester' }, { name: 'Final exam', weight: 20, partOf: 'Semester' }])!;
    expect(t.map(n => n.key)).toEqual(['s1', 's2']);
    expect(t[0].children!.map(c => [c.key, c.weight, c.exam ?? false])).toEqual([['q1', 40, false], ['q2', 40, false], ['s1x', 20, true]]);
    expect(t[1].children!.map(c => c.key)).toEqual(['q3', 'q4', 's2x']);
    expect(normalizePeriods([{ name: 'Semester 1', weight: 45, partOf: null }, { name: 'Semester 2', weight: 55, partOf: null }, { name: 'Q1', weight: 45, partOf: 'Semester 1' }, { name: 'Q2', weight: 55, partOf: 'Semester 1' }, { name: 'Q3', weight: 45, partOf: 'Semester 2' }, { name: 'Q4', weight: 55, partOf: 'Semester 2' }])!
      .map(n => [n.key, n.weight, n.children!.map(c => c.weight)])).toEqual([['s1', 45, [45, 55]], ['s2', 55, [45, 55]]]);
    expect(normalizePeriods([{ name: 'Quarter 1', weight: 40, partOf: 'Semester' }])).toBe(null);   // doesn't add up: no guess
  });
});

describe('System B: dated work', () => {
  const today = '2027-01-05';
  it('reads a unit homework table, honouring "due next class", and skips empty nights', () => {
    const w = localWork(fixture('unit-1-syllabus.txt'), today, 2026, unitOfTitle('US History: Unit 1 Syllabus'));
    const by = (t: RegExp) => w.find(x => t.test(x.title));
    expect(by(/Foner ch\. 18/)!.due).toBe('2027-01-13');           // assigned Mon 1/11, due the next class (Wed)
    expect(by(/Riis excerpt/)!.due).toBe('2027-01-15');
    expect(by(/Response journal/)!.due).toBe('2027-01-19');
    expect(w.some(x => /^none$/i.test(x.title))).toBe(false);
    expect(by(/Foner pp\. 663/)!.due).toBe('2027-01-25');
    expect(w.some(x => /Study for Unit 1 Test/.test(x.title))).toBe(false);   // last row "due next class": no next date, no guess
    expect(by(/Unit 1 Test/)).toMatchObject({ due: '2027-01-28', kind: 'assessment' });
    expect(by(/DBQ essay/)).toMatchObject({ due: '2027-02-02', time: '23:59' });
    expect(w.some(x => /Tenement/.test(x.title))).toBe(false);   // a field trip, nothing to do
    expect(by(/^Unit 1 Quiz$/)).toMatchObject({ due: '2027-01-21', kind: 'assessment' });   // given in class that day
    expect(w.some(x => /Review/.test(x.title))).toBe(false);
    expect(by(/Foner ch\. 18/)!.unit).toBe('Unit 1');
  });
  it('reads the AT NYC play-by-play: papers due, field trips left out', () => {
    const w = localWork(fixture('at-nyc-course-expectations.txt'), '2026-09-01', 2026);
    expect(w.map(x => [x.title, x.due])).toEqual(expect.arrayContaining([['Source Paper #1', '2026-10-13'], ['Source Paper #2', '2026-11-04'], ['Source Paper #3', '2026-12-17']]));
    expect(w.some(x => /Tenement|Schomburg|walking tour/i.test(x.title))).toBe(false);
  });
  it('leaves out sources and history that happen to have dates', () => {
    const none = ['Writer, Jane. “Court Ruling Fuels a Fight Over Schools.” Some Journal, Feb. 19, 2002, p. A1. Review the chapter.', "Author, Sam Q. A Natural History of Meals. New York: Press, Mar. 13. Chapter 1.",
      'On June 15, 1917, lawmakers passed the Espionage Act, a response to the war.', 'The paper reported on 6/15/1917 that the test had begun.'];
    for (const t of none) expect(localWork(t, today, 2026), t).toEqual([]);
    const real = localWork('Essay on Jane Writer due Feb. 19\nFeb 22: Writer, Jane. “Court Ruling,” read and annotate\nTHE COMPLETED FORMS ARE ALL DUE 1/11\nYou should turn in one paper by 1/7 (D and F bands)\nHistory paper due March 5, 2027', today, 2026);
    expect(real.map(w => w.title)).toEqual(['Essay on Jane Writer', 'Writer, Jane. “Court Ruling,” read and annotate', 'THE COMPLETED FORMS', 'You should turn in one paper (D and F bands)', 'History paper']);
  });
  it('tidies the AI\'s list, dropping events and keeping units', () => {
    const w = normalizeWork({ items: [{ title: 'Read pp. 1-10', month: 1, day: 12, kind: 'assignment', unit: 'Unit 2: Gilded Age' }, { title: 'Museum trip', month: 1, day: 13, kind: 'event' }] }, today, 2026);
    expect(w).toEqual([{ title: 'Read pp. 1-10', due: '2027-01-12', kind: 'assignment', time: null, note: null, unit: 'Unit 2: Gilded Age' }]);
  });
  it('names a unit from the document title', () => {
    expect(unitOfTitle('Unit 3 Syllabus: Reconstruction')).toBe('Unit 3: Reconstruction');
    expect(unitOfTitle('US History: Unit 1 Syllabus')).toBe('Unit 1');
    expect(unitOfTitle('Course Expectations')).toBe(null);
  });
});

describe('keeping the to-do list in step with a document', () => {
  const F = 'file1', today = '2027-01-10';
  const ex = (o: Partial<ExistingWork>): ExistingWork => ({ id: 'x', sourceId: '', title: '', due: null, time: null, note: null, unit: null, edited: false, removed: false, fromThisDoc: true, ...o });
  it('adds new nightly work, moves a changed date, and leaves the student\'s edits alone', () => {
    const found = [{ title: 'Read pp. 1-10', due: '2027-01-12', kind: 'assignment' as const, time: null, note: null, unit: null },
      { title: 'Read pp. 11-20', due: '2027-01-14', kind: 'assignment' as const, time: null, note: null, unit: null },
      { title: 'Essay draft', due: '2027-01-20', kind: 'assignment' as const, time: null, note: null, unit: null }];
    const p = planWork(F, found, [
      ex({ id: 'a', sourceId: workKey(F, found[0]), title: 'Read pp. 1-10', due: '2027-01-11' }),
      ex({ id: 'b', sourceId: workKey(F, found[2]), title: 'Essay draft', due: '2027-01-18', edited: true }),
    ], [], today, 2);
    expect(p.create.map(c => c.title)).toEqual(['Read pp. 11-20']);
    expect(p.update).toEqual([{ id: 'a', due: '2027-01-12', moved: { from: '2027-01-11', to: '2027-01-12' } }]);   // b was edited: untouched
  });
  it('never duplicates Classroom or another document, and doesn\'t add past work', () => {
    const found = [{ title: 'Unit 1 Test', due: '2027-01-28', kind: 'assessment' as const, time: null, note: null, unit: null },
      { title: 'Journal #1', due: '2027-01-15', kind: 'assignment' as const, time: null, note: null, unit: null },
      { title: 'Read ch. 1', due: '2027-01-02', kind: 'assignment' as const, time: null, note: null, unit: null }];
    const p = planWork(F, found, [ex({ id: 'o', title: 'Journal #1', due: '2027-01-15', fromThisDoc: false })], [{ title: 'Unit 1 Test', due: '2027-01-29' }], today, 0);
    expect(p.create).toEqual([]);
    expect(p.skipped.map(s => s.why).sort()).toEqual(['classroom', 'other-doc', 'past']);
  });
  it('retires upcoming work that left the document, but not after a suspiciously short read', () => {
    const left = [ex({ id: 'g', sourceId: 'file1:gone', title: 'Gone', due: '2027-01-30' })];
    expect(planWork(F, [{ title: 'Other', due: '2027-01-20', kind: 'assignment', time: null, note: null, unit: null }], left, [], today, 2).retire.map(r => r.id)).toEqual(['g']);
    expect(planWork(F, [], left, [], today, 6).retire).toEqual([]);
  });
});

import { periodsWith, quarterStyle } from '../../supabase/functions/_shared/core/coursedocs';

describe('how quarters count, in a document\'s own words', () => {
  it.each([
    ['Semester grades are cumulative.', 'together'],
    ['Your grade is cumulative over the semester; it does not reset at the quarter.', 'together'],
    ['Quarter grades are progress reports only.', 'together'],
    ['Quarter grades are not averaged; all work counts toward the semester grade.', 'together'],
    ['The semester grade is the average of the two quarter grades.', 'separate'],
    ['Q1 and Q2 grades are averaged to determine the semester grade.', 'separate'],
    ['Grades start over at the beginning of each quarter.', 'separate'],
    ['There is a cumulative final exam at the end of the semester worth 20% of your grade.', null],
    ['Your grade is the average of your tests.', null],
    ['We read four novels each semester.', null],
    ['Tests 60%\nHomework 40%', null],
  ])('%s', (text, want) => { expect(quarterStyle(text)).toBe(want); });
  it('makes even semesters that count that way when no weights are written, and lets written weights win', () => {
    const t = periodsWith(null, 'together')!;
    expect(t.map(n => [n.key, n.weight, n.together, n.children!.map(c => c.key)])).toEqual([['s1', 50, true, ['q1', 'q2']], ['s2', 50, true, ['q3', 'q4']]]);
    const written = localPeriods('Semester grade: Quarter 1 40%, Quarter 2 40%, Semester exam 20%.')!;
    expect(periodsWith(written, 'together')).toEqual(written);
    expect(periodsWith(null, null)).toBeNull();
  });
  it('takes the reading service\'s answer', () => {
    const raw = { isGradingDocument: true, method: 'points', categories: [], missing: 'unknown' };
    expect(normalizeGrading({ ...raw, quarters: 'together' })?.periods?.[0].together).toBe(true);
    expect(normalizeGrading({ ...raw, quarters: 'separate' })?.periods?.[0].together).toBe(false);
    expect(normalizeGrading({ ...raw, quarters: 'unknown' })?.periods ?? null).toBeNull();
  });
});

describe('semesters written with roman numerals', () => {
  const rule = 'Semester Weighting: Semester I accounts for 50% of the final course grade, and Semester II accounts for 50%.';
  it('are the year\'s parts, never kinds of work', () => {
    expect(localPeriods(rule)?.map(n => [n.key, n.weight, n.ref])).toEqual([['s1', 50, 'S1'], ['s2', 50, 'S2']]);
    expect(localGrading(rule)).toBeNull();
    expect(localGrading('Tests 90%\nHomework 10%\n' + rule)?.categories.map(c => [c.name, c.weight])).toEqual([['Tests', 90], ['Homework', 10]]);
    expect(normalizePeriods([{ name: 'Semester I', weight: 45 }, { name: 'Semester II', weight: 55 }])?.map(n => n.weight)).toEqual([45, 55]);
  });
  it('leaves the word "I" alone', () => { expect(localPeriods('Each semester I expect 50% effort, and next semester i expect 50%.')).toBeNull(); });
});

describe('the work a document lists under each category', () => {
  const cat = (name: string, weight: number) => ({ name, weight, multiplier: null, dropLowest: 0, extraCredit: false, terms: [] as string[] });
  it('goes into that category\'s words (AT NYC: "Formative Assessments: almost all memos after field trips")', () => {
    const text = readFileSync(new URL('../server/fixtures/at-nyc-course-expectations.txt', import.meta.url), 'utf8');
    const [e, f, s] = withListedWork(text, localGrading(text)!.categories);
    expect(f.terms).toEqual(expect.arrayContaining(['formative', 'memo', 'reflection', 'presentation']));
    expect(e.terms).not.toContain('memo');
    expect(s.terms).not.toContain('memo');
    expect(f.terms).not.toContain('discussion');   // listed under two levels: decides nothing
  });
  it('a kind that is another category, is ruled out, or can\'t be placed changes nothing', () => {
    const cs = [cat('Tests', 60), cat('Quizzes', 40)];
    expect(withListedWork('Tests 60%: like the quizzes, but longer. Essays are not included.\nQuizzes 40%: weekly', cs)).toEqual(cs);
    expect(withListedWork('Nothing about the breakdown: memos', cs)).toEqual(cs);
  });
});
