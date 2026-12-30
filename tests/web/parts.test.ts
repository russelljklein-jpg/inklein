import { describe, expect, it } from 'vitest';
import { evenSizes, goodCount, lightDays, minutesLeft, nextPart, partNumber, partsOf } from '../../web/src/lib/parts';
import type { Assignment, WorkPart } from '../../web/src/data/types';

const p = (day: string, done_on: string | null = null, minutes = 45): WorkPart => ({ day, minutes, done_on });
const a = (work_parts: WorkPart[] | null, status = 'todo') => ({ status, est_minutes: 150, work_parts }) as unknown as Assignment;

describe('splitting long work', () => {
  it('makes even parts that add up', () => {
    expect(evenSizes(100, 3)).toEqual([35, 35, 30]);
    expect(evenSizes(150, 3)).toEqual([50, 50, 50]);
    expect(evenSizes(10, 6).every(m => m >= 5)).toBe(true);
    expect([goodCount(60), goodCount(150), goodCount(600)]).toEqual([2, 3, 6]);
  });
  it('picks the lightest days, each once while there are enough', () => {
    const load: Record<string, number> = { d1: 200, d2: 0, d3: 30, d4: 0 };
    expect(lightDays([45, 45, 45], ['d1', 'd2', 'd3', 'd4'], d => load[d])).toEqual(['d2', 'd3', 'd4']);
    expect(lightDays([45, 45, 45], ['d1', 'd2'], d => load[d])).toEqual(['d1', 'd2', 'd2']);
  });
  it('counts what is left, and numbers parts by day with finished ones first', () => {
    const parts = [p('2026-12-04'), p('2026-12-02'), p('2026-12-09', '2026-12-01')];
    expect(minutesLeft(a(parts))).toBe(90);
    expect(parts.map((_, k) => partNumber(parts, k))).toEqual([3, 2, 1]);
    expect(nextPart(parts)).toBe(1);
  });
  it('is one thing again when finished or when every part is done', () => {
    expect(partsOf(a([p('2026-12-02')], 'done'))).toBeNull();
    expect(partsOf(a([p('2026-12-02', '2026-12-02')]))).toBeNull();
    expect(minutesLeft(a(null))).toBe(150);
  });
});
