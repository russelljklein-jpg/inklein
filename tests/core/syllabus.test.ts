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
