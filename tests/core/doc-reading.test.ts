import { describe, expect, it } from 'vitest';
import { normalizeGrading as normalizeSyllabus, rankTitle, redact } from '../../supabase/functions/_shared/core/coursedocs';
const syllabusScore = (t: string, c?: string) => rankTitle(t, c).grading;

describe('normalizeGrading', () => {
  it('accepts a clean weighted policy', () => {
    const p = normalizeSyllabus({ isGradingDocument: true, method: 'weighted', categories: [
      { name: 'Tests', weight: 50, terms: ['Test', 'exam'] }, { name: 'Quizzes', weight: 30 }, { name: 'Labs', weight: '20%' }],
      scale: [{ letter: 'a', min: 93 }, { letter: 'B', min: 83 }, { letter: 'C', min: 73 }, { letter: 'Z', min: 1 }], missing: 'zero', evidence: ['Tests 50%'] })!;
    expect(p.method).toBe('weighted');
    expect(p.categories.map(c => [c.name, c.weight])).toEqual([['Tests', 50], ['Quizzes', 30], ['Labs', 20]]);
    expect(p.categories[0].terms).toEqual(['test', 'exam']);
    expect(p.scale).toEqual([{ letter: 'A', min: 93 }, { letter: 'B', min: 83 }, { letter: 'C', min: 73 }]);
    expect(p.missing).toBe('zero');
    expect(p.confidence).toBeGreaterThan(0.8);
  });
  it('flags weights that do not add to 100', () => {
    const p = normalizeSyllabus({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Tests', weight: 60 }, { name: 'HW', weight: 30 }] })!;
    expect(p.confidence).toBeLessThan(0.7);
    expect(p.notes[0]).toMatch(/90%/);
  });
  it('reads standards-based multipliers', () => {
    const p = normalizeSyllabus({ isGradingDocument: true, method: 'standards', categories: [{ name: 'Summative', multiplier: 2 }, { name: 'Formative', multiplier: 1 }] })!;
    expect(p.categories.map(c => c.multiplier)).toEqual([2, 1]);
  });
  it('rejects documents that are not grading policies, and junk', () => {
    expect(normalizeSyllabus({ isGradingDocument: false, method: 'weighted', categories: [{ name: 'x', weight: 100 }] })).toBeNull();
    expect(normalizeSyllabus({ isGradingDocument: true, method: 'unknown', categories: [] })).toBeNull();
    expect(normalizeSyllabus('nope')).toBeNull();
  });
});

describe('syllabus helpers', () => {
  it('redacts contact details', () => {
    expect(redact('Email ms.okafor@school.org or call (718) 555-0142.')).toBe('Email [email] or call [phone].');
  });
  it('ranks course expectations first for grading, then syllabi', () => {
    const titles = ['Unit 3 worksheet', 'Biology Syllabus 2026-27', 'Course Expectations', 'Lab 4 notes'];
    expect([...titles].sort((a, b) => syllabusScore(b) - syllabusScore(a)).slice(0, 2)).toEqual(['Course Expectations', 'Biology Syllabus 2026-27']);
  });
});

import { localGrading, signals, termsFor } from '../../supabase/functions/_shared/core/coursedocs';
import { backoffMinutes, cooldownFor, rankModels, tryOrder } from '../../supabase/functions/_shared/core/gemini';

describe('localGrading', () => {
  const cats = (t: string) => localGrading(t)?.categories.map(c => [c.name, c.weight]) ?? null;
  it('reads a plain list', () => {
    expect(cats('Grading Policy\nTests 40%\nQuizzes 30%\nHomework 20%\nParticipation 10%\n\nLate work loses 10% per day.'))
      .toEqual([['Tests', 40], ['Quizzes', 30], ['Homework', 20], ['Participation', 10]]);
  });
  it('reads four equal categories with separators and bullets', () => {
    expect(cats('Your grade:\n• Tests – 25%\n• Quizzes: 25%\n• Homework (25%)\n• In-class activities ....... 25%'))
      .toEqual([['Tests', 25], ['Quizzes', 25], ['Homework', 25], ['In-class activities', 25]]);
  });
  it('reads sentences and percent-first lines', () => {
    expect(cats('Tests are worth 50% of the grade.\nLabs count for 30%.\n20% Homework'))
      .toEqual([['Tests', 50], ['Labs', 30], ['Homework', 20]]);
  });
  it('reads one-line lists and split table rows', () => {
    expect(cats('Grades: Tests 40%, Quizzes 30%, Homework 30%')).toEqual([['Tests', 40], ['Quizzes', 30], ['Homework', 30]]);
    expect(cats('Category\tWeight\nMajor Assessments\t60%\nMinor Assessments\t40%')).toEqual([['Major Assessments', 60], ['Minor Assessments', 40]]);
    expect(cats('Homework\n20%\nTests\n80%')).toEqual([['Homework', 20], ['Tests', 80]]);
  });
  it('ignores grade scales, penalties and totals, and answers nothing when weights do not reach 100', () => {
    expect(cats('A 93-100%\nB 83-92%\nC 73-82%')).toBeNull();
    expect(cats('Tests 50%\nQuizzes 30%\nTotal 100%')).toBeNull();
    expect(cats('Students who score 80% or higher may retake.\nHomework 20%')).toBeNull();
    expect(cats('Tests 60%\nHomework 30%')).toBeNull();
    expect(localGrading('No grades here.')).toBeNull();
  });
  it('skips a stray percentage before the real breakdown', () => {
    expect(cats('Attendance must be above 90%.\n\n\n\n\nTests 70%\nHomework 30%')).toEqual([['Tests', 70], ['Homework', 30]]);
  });
  it('gives categories match words', () => {
    expect(localGrading('Tests 50%\nHomework 50%')!.categories[1].terms).toContain('hw');
    expect(termsFor('Unit Tests')).toEqual(expect.arrayContaining(['unit test', 'test', 'exam']));
  });
  it('spots documents that mention grades', () => {
    expect(signals('Grading: tests 50%, quizzes 50%').grading).toBeGreaterThan(signals('Chapter 4 reading questions').grading);
    expect(signals('Chapter 4 reading questions').grading).toBe(0);
  });
});

describe('title rank with the class name', () => {
  it('lifts a class overview named after the class', () => {
    expect(syllabusScore('Dalton Driver Education, Spring 2026.docx', 'Driver Education')).toBeGreaterThan(0);
    expect(syllabusScore('Driver Education Worksheet 3', 'Driver Education')).toBeLessThan(0);
  });
});

describe('Gemini model choice', () => {
  it('ranks free Flash models and skips the rest', () => {
    const m = (name: string, methods = ['generateContent']) => ({ name: 'models/' + name, supportedGenerationMethods: methods });
    expect(rankModels([m('gemini-2.0-flash-lite'), m('gemini-2.5-pro'), m('gemini-3-flash-preview'), m('gemini-2.5-flash'), m('gemini-2.5-flash-image'),
      m('gemini-flash-latest'), m('gemini-2.5-flash-lite'), m('gemini-1.5-flash'), m('text-embedding-004', ['embedContent']), m('gemini-2.0-flash-001')]))
      .toEqual(['gemini-flash-latest', 'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash-lite', 'gemini-3-flash-preview']);
  });
  it('tries the model that last worked first and skips resting ones', () => {
    const ranked = ['a', 'a-lite', 'b', 'b-lite'];
    expect(tryOrder(ranked, [], 0)).toEqual(ranked);
    expect(tryOrder(ranked, [{ model: 'b-lite', coolUntil: 0, lastOk: 50 }, { model: 'a', coolUntil: 200, lastOk: 90 }], 100)).toEqual(['b-lite', 'a-lite', 'b']);
    expect(tryOrder(ranked, [{ model: 'a', coolUntil: 50, lastOk: 90 }], 100)).toEqual(ranked);
  });
  it('rests a model for the right time', () => {
    expect(cooldownFor(503)).toBe(8000);
    expect(cooldownFor(404)).toBe(24 * 3600e3);
    expect(cooldownFor(429, { message: 'Quota exceeded ... limit: 0, model: gemini-2.5-pro' })).toBe(24 * 3600e3);
    expect(cooldownFor(429, { message: 'Quota exceeded for metric generate_content_free_tier_requests', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] })).toBe(3 * 3600e3);
    expect(cooldownFor(429, { message: 'Too many', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' }] })).toBe(37000);
    expect(cooldownFor(400)).toBe(0);
    expect([1, 2, 3, 9].map(backoffMinutes)).toEqual([2, 5, 15, 360]);
  });
});

import { APPLY_AT, combineGrading as chooseProposal } from '../../supabase/functions/_shared/core/coursedocs';

describe('choosing between Gemini and the text', () => {
  const dalton = 'Course Requirements\nAttendance – No more than 2 absences permitted (lecture or driving).\nClass Participation – Active involvement in discussions.\nMidterm Exam – A DMV-based state assessment (must pass to continue).\nFinal Exam – A cumulative DMV-based assessment.\n\nGrading Policy\n\nAttendance – 25%\nClass Participation – 25%\nMidterm Exam – 25%\nFinal Exam – 25%';
  const local = localGrading(dalton)!;
  it('reads the Dalton Driver Education breakdown', () => {
    expect(local.categories.map(c => [c.name, c.weight])).toEqual([['Attendance', 25], ['Class Participation', 25], ['Midterm Exam', 25], ['Final Exam', 25]]);
    expect(local.confidence).toBeGreaterThanOrEqual(APPLY_AT);
  });
  it('uses the full text breakdown when Gemini only returns part of it, keeping its scale and missing rule', () => {
    const partial = normalizeSyllabus({ isGradingDocument: true, method: 'weighted', missing: 'zero', categories: [{ name: 'Attendance', weight: 25 }],
      scale: [{ letter: 'A', min: 90 }, { letter: 'B', min: 80 }, { letter: 'C', min: 70 }] })!;
    expect(partial.confidence).toBeLessThan(APPLY_AT);
    const p = chooseProposal(partial, local)!;
    expect(p.categories).toHaveLength(4);
    expect(p.missing).toBe('zero');
    expect(p.scale).toHaveLength(3);
  });
  it('keeps a complete Gemini answer, and never promotes an incomplete one', () => {
    const full = normalizeSyllabus({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Tests', weight: 70 }, { name: 'HW', weight: 30 }] })!;
    expect(chooseProposal(full, local)).toBe(full);
    const partial = normalizeSyllabus({ isGradingDocument: true, method: 'weighted', categories: [{ name: 'Attendance', weight: 25 }] })!;
    expect(chooseProposal(partial, null)!.confidence).toBeLessThan(APPLY_AT);
    expect(chooseProposal(null, null)).toBeNull();
  });
});

import { readFileSync } from 'node:fs';
import { itemDate, normalizeWork as normalizeItems, policySig, sameItem } from '../../supabase/functions/_shared/core/coursedocs';
const looksLikeSchedule = (t: string) => signals(t).work > 0;

describe('course expectations with long descriptions', () => {
  it('reads "Level 1: Engagement … " then "10%" on the next line', () => {
    const t = readFileSync(new URL('../server/fixtures/at-nyc-course-expectations.txt', import.meta.url), 'utf8');
    expect(localGrading(t)!.categories.map(c => [c.name, c.weight])).toEqual([['Engagement', 10], ['Formative Assessments', 30], ['Source Papers / Final Assessment', 60]]);
    expect(looksLikeSchedule(t)).toBe(true);
  });
  it('reads a label and its percentage separated by a description on the same line', () => {
    expect(localGrading('Level 1: Engagement – present, on time, contributing. 20%\nLevel 2: Formative Assessments: memos and reflections 80%')!.categories.map(c => c.name))
      .toEqual(['Engagement', 'Formative Assessments']);
  });
});

describe('dated work', () => {
  it('puts dates without a year in the right school year', () => {
    expect(itemDate(10, 13, null, '2026-12-01')).toBe('2026-10-13');
    expect(itemDate(1, 12, null, '2026-12-01')).toBe('2027-01-12');
    expect(itemDate(3, 1, null, '2027-02-10')).toBe('2027-03-01');
    expect(itemDate(9, 5, null, '2027-02-10')).toBe('2026-09-05');
    expect(itemDate(1, 12, 2027, '2026-12-01')).toBe('2027-01-12');
    expect(itemDate(1, 12, 1999, '2026-12-01')).toBe('2027-01-12');   // a wrong year is ignored
    expect(itemDate(2, 30, null, '2026-12-01')).toBeNull();
  });
  it('keeps work with dates and drops events', () => {
    expect(normalizeItems({ items: [
      { title: 'Tenement Museum', month: 9, day: 22, kind: 'event' },
      { title: 'Source Paper #3 Due', month: 12, day: 17, kind: 'assignment', hour: 23, minute: 59, description: 'Upload to Classroom. 4-5 pages.' },
      { title: 'Presentations', month: 1, day: 14, kind: 'assessment' },
      { title: 'Presentations', month: 1, day: 14, kind: 'assessment' },
      { title: 'Final paper', month: 13, day: 1, kind: 'assignment' },
    ] }, '2026-12-01')).toEqual([
      { title: 'Source Paper #3', due: '2026-12-17', kind: 'assignment', time: '23:59', note: 'Upload to Classroom. 4-5 pages.', unit: null },
      { title: 'Presentations', due: '2027-01-14', kind: 'assessment', time: null, note: null, unit: null },
    ]);
    expect(normalizeItems(null, '2026-12-01')).toEqual([]);
  });
  it('matches titles without mixing up numbered work', () => {
    expect(sameItem('Source Paper #1', 'Source Paper #2')).toBe(0);
    expect(sameItem('Source Paper #3 Due', 'Source paper #3')).toBe(1);
    expect(sameItem('Film memo', 'Unit 2 test')).toBe(0);
    expect(sameItem('Essay 1 (personal narrative)', 'Essay 1')).toBeGreaterThanOrEqual(0.8);
    expect(sameItem('Essay 2: Literary Analysis of Macbeth', 'Essay 1')).toBe(0);
  });
  it('spots documents with a schedule', () => {
    expect(looksLikeSchedule('Tuesday, 9/22 Tenement Museum\nSource Paper #1 Due October 13th')).toBe(true);
    expect(looksLikeSchedule('Tests 50%, homework 50%')).toBe(false);
  });
  it('fingerprints a grading setup by its weights, not its names', () => {
    expect(policySig('weighted', [{ weight: 60 }, { weight: 40 }])).toBe(policySig('weighted', [{ weight: 40 }, { weight: 60 }]));
    expect(policySig('weighted', [{ weight: 60 }, { weight: 40 }])).not.toBe(policySig('weighted', [{ weight: 50 }, { weight: 50 }]));
  });
});

import { schoolYearOf } from '../../supabase/functions/_shared/core/coursedocs';

describe('the school year a document is for', () => {
  it('reads it from the title or opening', () => {
    expect(schoolYearOf('Dalton Driver Education, Spring 2026.docx', 'DRIVER EDUCATION\nSpring 2026')).toBe(2025);
    expect(schoolYearOf('Course Expectations', 'AT New York City in US History\n2026-2027 Course Expectations')).toBe(2026);
    expect(schoolYearOf('Chem syllabus', 'Fall 2026 semester')).toBe(2026);
    expect(schoolYearOf('Syllabus', 'Call 212-423-5252')).toBeNull();
    expect(schoolYearOf('Syllabus', null)).toBeNull();
  });
  it('puts a past term\'s dates in the past, so they are not added', () => {
    expect(itemDate(4, 11, null, '2026-12-01', 2025)).toBe('2026-04-11');
    expect(normalizeItems({ items: [{ title: 'Midterm Exam', month: 4, day: 11, kind: 'assessment' }] }, '2026-12-01', 2025)).toEqual([{ title: 'Midterm Exam', due: '2026-04-11', kind: 'assessment', time: null, note: null, unit: null }]);
  });
});
