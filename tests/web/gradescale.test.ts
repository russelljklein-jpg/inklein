import { describe, expect, it } from 'vitest';
import { DEFAULT_SCALE } from '@core/grades';
import { LABEL_GAP, gradeScale } from '../../web/src/lib/gradescale';

const gaps = (t: { y: number }[]) => t.slice(1).map((k, i) => k.y - t[i].y);

describe('grade chart scale', () => {
  const cases: [string, number[]][] = [['normal', [82, 95]], ['one failing class', [0, 3.8, 91, 97]], ['mid', [45, 88]], ['only failing', [0, 3.8]], ['extra credit', [88, 104]], ['flat', [100, 100]]];
  for (const [name, vals] of cases) for (const bottom of [194, 234, 278]) it(`${name} at ${bottom}px: labels never touch and grades stay inside`, () => {
    const s = gradeScale(vals, DEFAULT_SCALE, 12, bottom);
    for (const g of gaps(s.ticks)) expect(g).toBeGreaterThanOrEqual(LABEL_GAP);
    for (const v of vals) { expect(s.y(v)).toBeGreaterThanOrEqual(12); expect(s.y(v)).toBeLessThanOrEqual(bottom); }
  });
  it('keeps every whole letter when a class is at 0', () => {
    const s = gradeScale([0, 3.8, 91, 97], DEFAULT_SCALE, 12, 238);
    expect(s.ticks.map(t => t.letter)).toEqual(expect.arrayContaining(['A', 'B', 'C', 'D']));
    expect(s.bend).not.toBeNull();
  });
  it('leaves an ordinary chart on one even scale', () => {
    const s = gradeScale([82, 95], DEFAULT_SCALE, 12, 234);
    expect(s.bend).toBeNull();
    expect(s.y(85) - s.y(90)).toBeCloseTo(s.y(90) - s.y(95));
  });
  it('keeps higher grades higher across the bend', () => {
    const s = gradeScale([0, 97], DEFAULT_SCALE, 12, 234);
    for (let v = 1; v <= 97; v++) expect(s.y(v)).toBeLessThan(s.y(v - 1));
  });
});
