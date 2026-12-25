import { describe, expect, it } from 'vitest';
import { LETTERS, pointsFor, pointsInUse, samePoints, TENTHS, THIRDS } from '../../web/src/lib/gpapoints';
import { DEFAULT_SCALE } from '@core/grades';

describe('GPA points', () => {
  it('starts from the points in the default letter scale', () => {
    for (const s of DEFAULT_SCALE) expect(TENTHS[s.letter]).toBe(s.gpa);
  });
  it('uses the student\'s own points over the class scale\'s', () => {
    expect(pointsFor('A-', pointsInUse(null), 3.7)).toBe(3.7);
    expect(pointsFor('A-', pointsInUse(THIRDS), 3.7)).toBe(3.67);
    expect(pointsFor('F', pointsInUse(null), null)).toBe(0);
  });
  it('counts an A+, which class scales from documents have no points for', () => {
    expect(pointsFor('A+', pointsInUse(null), null)).toBe(4);
    expect(pointsFor('A+', pointsInUse({ 'A+': 4.3 }), null)).toBe(4.3);
  });
  it('leaves out a class with no letter or an unknown one', () => {
    expect(pointsFor(null, TENTHS, null)).toBe(null);
    expect(pointsFor('Pass', TENTHS, null)).toBe(null);
  });
  it('tells the two usual sets apart', () => {
    expect(samePoints(TENTHS, THIRDS)).toBe(false);
    expect(samePoints(pointsInUse({}), TENTHS)).toBe(true);
    expect(Object.keys(THIRDS)).toEqual(LETTERS);
  });
});
