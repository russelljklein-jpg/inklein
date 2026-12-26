import { describe, expect, it } from 'vitest';
import { nudge, spreadTime } from '../../web/src/lib/spread';

const D = 864e5;
describe('room for the grade lines', () => {
  it('gives busy days more width, in order, and reads back the same moment', () => {
    const ev = [60 * D, 97 * D, 98 * D, 99 * D], s = spreadTime(ev, 0, 100 * D);
    expect(s.to(0)).toBe(0); expect(s.to(100 * D)).toBeCloseTo(1);
    expect(s.to(100 * D) - s.to(97 * D)).toBeGreaterThan(0.3);
    const pos = [0, 30 * D, ...ev, 100 * D].map(s.to); pos.slice(1).forEach((p, i) => expect(p).toBeGreaterThan(pos[i]));
    for (const m of [0, 12 * D, 60 * D, 98.5 * D, 100 * D]) expect(s.from(s.to(m)) / D).toBeCloseTo(m / D);
  });
  it('gives more width where more lines are on the chart', () => {
    const ev = [20 * D, 40 * D, 90 * D], even = spreadTime(ev, 0, 100 * D), full = spreadTime(ev, 0, 100 * D, m => (m >= 90 * D ? 7 : 1));
    expect(1 - full.to(90 * D)).toBeGreaterThan(1 - even.to(90 * D));
  });
  it('shows a grade that changed a minute ago, and works with no changes', () => {
    const s = spreadTime([100 * D - 6e4], 0, 100 * D); expect(1 - s.to(100 * D - 6e4)).toBeGreaterThan(0.2);
    expect(spreadTime([], 0, D).to(D / 2)).toBeCloseTo(0.5);
  });
  it('moves lines on the same grade apart and leaves clear ones alone', () => {
    const d = nudge([[[0, 100, 50]], [[0, 100, 50]], [[0, 100, 50]], [[0, 100, 90]]], []);
    expect(new Set(d.slice(0, 3)).size).toBe(3); expect(d[3]).toBe(0);
  });
  it('moves to the side that keeps the letter', () => { expect(nudge([[[0, 100, 50]], [[0, 100, 50]]], [50])[1]).toBeLessThan(0); });
});
