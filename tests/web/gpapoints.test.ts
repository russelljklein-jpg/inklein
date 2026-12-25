import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_POINTS, LETTERS, pointsFor, pointsInUse, samePoints, TENTHS, THIRDS } from '../../web/src/lib/gpapoints';
import { DEFAULT_SCALE } from '@core/grades';

describe('GPA points', () => {
  it('starts from the points in the default letter scale', () => {
    for (const s of DEFAULT_SCALE) expect(DEFAULT_POINTS[s.letter]).toBe(s.gpa);
  });
  it('matches the free GPA calculator', () => {
    const js = readFileSync(new URL('../../web/public/gpa-calculator.js', import.meta.url), 'utf8');
    const said = Object.fromEntries([.../const POINTS = \{(.*?)\}/.exec(js)![1].matchAll(/'?([A-F][+-]?)'?: ([\d.]+)/g)].map(m => [m[1], Number(m[2])]));
    expect(said).toEqual(DEFAULT_POINTS);
  });
  it('uses the student\'s own points over the class scale\'s', () => {
    expect(pointsFor('A-', pointsInUse(null), 3.7)).toBe(3.67);
    expect(pointsFor('A-', pointsInUse(TENTHS), 3.67)).toBe(3.7);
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
    expect(samePoints(pointsInUse({}), DEFAULT_POINTS)).toBe(true);
    expect(Object.keys(THIRDS)).toEqual(LETTERS);
  });
});
