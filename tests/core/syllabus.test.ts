import { describe, expect, it } from 'vitest';
import { normalizeSyllabus, redact, syllabusScore } from '../../supabase/functions/_shared/core/syllabus';

describe('normalizeSyllabus', () => {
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
  it('ranks syllabus-like titles first', () => {
    const titles = ['Unit 3 worksheet', 'Biology Syllabus 2026-27', 'Course Expectations', 'Lab 4 notes'];
    expect([...titles].sort((a, b) => syllabusScore(b) - syllabusScore(a)).slice(0, 2)).toEqual(['Biology Syllabus 2026-27', 'Course Expectations']);
  });
});

import { localGrading, looksLikeGrading, termsFor } from '../../supabase/functions/_shared/core/syllabus';
import { backoffMinutes, cooldownFor, rankModels } from '../../supabase/functions/_shared/core/gemini';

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
    expect(looksLikeGrading('Grading: tests and quizzes')).toBe(true);
    expect(looksLikeGrading('Chapter 4 reading questions')).toBe(false);
  });
});

describe('syllabusScore with the class name', () => {
  it('lifts a class overview named after the class', () => {
    expect(syllabusScore('Dalton Driver Education, Spring 2026.docx', 'Driver Education')).toBeGreaterThanOrEqual(2);
    expect(syllabusScore('Driver Education Worksheet 3', 'Driver Education')).toBeLessThan(2);
  });
});

describe('Gemini model choice', () => {
  it('ranks free Flash models and skips the rest', () => {
    const m = (name: string, methods = ['generateContent']) => ({ name: 'models/' + name, supportedGenerationMethods: methods });
    expect(rankModels([m('gemini-2.0-flash-lite'), m('gemini-2.5-pro'), m('gemini-3-flash-preview'), m('gemini-2.5-flash'), m('gemini-2.5-flash-image'),
      m('gemini-flash-latest'), m('gemini-2.5-flash-lite'), m('gemini-1.5-flash'), m('text-embedding-004', ['embedContent']), m('gemini-2.0-flash-001')]))
      .toEqual(['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite', 'gemini-2.0-flash-lite']);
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

import { APPLY_AT, chooseProposal } from '../../supabase/functions/_shared/core/syllabus';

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
