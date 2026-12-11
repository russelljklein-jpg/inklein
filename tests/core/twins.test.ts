import { describe, expect, it } from 'vitest';
import { SAME_WORK, sameWork, titleMatch } from '../../supabase/functions/_shared/core/work';

describe('the same work, listed by Classroom and by the gradebook', () => {
  const same = (a: string, b: string) => titleMatch(a, b) >= SAME_WORK;
  it('matches a short title to a longer one with more said, standard codes and dates aside', () => {
    expect(same('Microscope Lab', 'Microscope Lab- Classifying Cells [3.4, 4.3]')).toBe(true);
    expect(same('Enzyme Lab 2.3', 'Enzyme Lab [2.3, 4.1]')).toBe(true);
    expect(same('Lab Report: Osmosis', 'Osmosis Lab')).toBe(true);
    expect(same('Examen Unidad 3', 'Unidad 3: examen')).toBe(true);
    expect(same('Unit 2 test', 'Unit 2 Test (ch. 4-5)')).toBe(true);
    expect(same('Enzymes Lab', 'Enzyme lab')).toBe(true);
  });
  it('keeps different work apart', () => {
    expect(same('Essay 1', 'Essay 2')).toBe(false);
    expect(same('Quiz', 'Quiz 3')).toBe(false);
    expect(same('Lab', 'Osmosis Lab')).toBe(false);
    expect(same('Unit Test', 'Unit 2 Test')).toBe(false);
    expect(same('Chapter 3 Notes', 'Chapter 3 Quiz')).toBe(false);
    expect(same('Microscope Lab', 'Microscope Quiz')).toBe(false);
  });
  it('lets dates settle it only when they are far apart', () => {
    expect(sameWork({ title: 'Microscope Lab', date: '2026-11-20' }, { title: 'Microscope Lab- Classifying Cells [3.4, 4.3]', date: '2026-11-05' })).toBeGreaterThanOrEqual(SAME_WORK);
    expect(sameWork({ title: 'Microscope Lab', date: '2026-09-10' }, { title: 'Microscope Lab- Classifying Cells [3.4, 4.3]', date: '2026-12-05' })).toBeLessThan(SAME_WORK);
  });
});
